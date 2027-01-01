import { z } from 'zod';
import { normalizarFecha } from '../core/acciones.js';
import { CERRADA, columnasDeEtiquetas, etiquetasAlMover } from './etiquetas.js';
import { crearLlamada, exigirAplicado, leerPaginas } from './http.js';

const GITHUB_API_BASE_URL = 'https://api.github.com';
const SIN_PERMISO = '[GitHub] No aplicó el cambio: el token necesita permiso de escritura en el repositorio.';

/**
 * Reconoce "usuario/repo" y sus enlaces de GitHub.
 * @returns {string|null} "usuario/repo", o null si no es un repositorio de GitHub.
 */
export function interpretarRepositorio(valor) {
  const nombre = (valor ?? '').trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
    // De un enlace a una página interior (/issues, /tree/main) solo interesan las dos primeras partes.
    .replace(/^([^/]+\/[^/?#]+).*$/, '$1')
    .replace(/\.git$/, '');
  // Se interpola en la URL, así que solo se admiten los caracteres que GitHub permite.
  return /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.{1,2}$)[A-Za-z0-9._-]+$/.test(nombre) ? nombre : null;
}

export const esquemaConfig = z.object({
  repositorio: z.string().transform((valor, ctx) => {
    const nombre = interpretarRepositorio(valor);
    if (nombre) return nombre;
    ctx.addIssue({ code: 'custom', message: 'Usa el enlace del repositorio o su nombre: usuario/repositorio' });
    return z.NEVER;
  }),
});

export const credencialesConfiguradas = () => Boolean(process.env.GITHUB_TOKEN);

/**
 * Función que llama a GitHub.
 * @param {Object} [opciones]
 * @param {string} [opciones.token]
 * @param {Object} [opciones.cliente] - Cliente HTTP alternativo (pruebas).
 * @param {boolean} [opciones.anonimo] - Llama sin token. Solo sirve para leer repositorios públicos.
 */
export function crearPeticion({ token = process.env.GITHUB_TOKEN, cliente, anonimo = false } = {}) {
  const llamar = crearLlamada({
    nombre: 'GitHub', baseURL: GITHUB_API_BASE_URL, cliente,
    cabeceras: {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      ...(!anonimo && { authorization: `Bearer ${token}` }),
    },
  });
  return async (...peticion) => {
    if (!anonimo && !token) throw new Error('[GitHub] Falta GITHUB_TOKEN en las variables de entorno.');
    return llamar(...peticion);
  };
}

/** Repositorios a los que da acceso el token, para elegir uno al conectar. */
export async function listarTableros(opciones) {
  const { elementos } = await leerPaginas(crearPeticion(opciones), '/user/repos', { sort: 'pushed' }, 3);
  return elementos.filter((r) => r.has_issues && !r.archived).map((r) => ({ id: r.full_name, nombre: r.full_name }));
}

const nombres = (etiquetas) => (etiquetas ?? []).map((e) => (typeof e === 'string' ? e : e.name));

/**
 * Conector de tareas para las Issues de un repositorio.
 * La fecha límite sale del hito, que es compartido: por eso no se puede cambiar desde una tarea.
 */
export class ConectorGitHub {
  tipo = 'github';
  capacidades = ['REASIGNAR', 'MOVER', 'COMENTAR'];
  #peticion;
  #zona;

  constructor(config, opciones = {}) {
    this.#zona = opciones.zona;
    this.repositorio = esquemaConfig.parse(config).repositorio;
    this.#peticion = crearPeticion(opciones);
  }

  async obtenerDatos() {
    const ruta = `/repos/${this.repositorio}`;
    const [repo, issues, etiquetas, asignables] = await Promise.all([
      this.#peticion('get', ruta),
      leerPaginas(this.#peticion, `${ruta}/issues`, { state: 'all' }, 20),
      leerPaginas(this.#peticion, `${ruta}/labels`, {}, 5),
      leerPaginas(this.#peticion, `${ruta}/assignees`, {}, 5),
    ]);
    // Con una parte de las tareas, las métricas serían falsas.
    if (!issues.completo) throw new Error('[GitHub] El repositorio tiene demasiadas Issues para analizarlo (más de 2000).');

    const tareas = issues.elementos.filter((i) => !i.pull_request
      // Lo que se cerró sin hacer no es trabajo completado.
      && !['not_planned', 'duplicate'].includes(i.state_reason));

    const { columnas, columnaDe } = columnasDeEtiquetas(nombres([...etiquetas.elementos, ...tareas.flatMap((i) => i.labels)]));
    const personas = new Set([...asignables.elementos, ...tareas.flatMap((i) => i.assignees)].map((p) => p.login));

    return {
      tablero: {
        id: repo.full_name, nombre: repo.name, descripcion: repo.description ?? '', url: repo.html_url,
      },
      columnas,
      personas: [...personas].map((login) => ({ id: login, nombre: login, usuario: login })),
      tareas: tareas.map((i) => {
        const etiquetasTarea = nombres(i.labels);
        const cerrada = i.state === 'closed';
        return {
          id: String(i.number),
          nombre: i.title,
          descripcion: i.body ?? '',
          columnaId: columnaDe(etiquetasTarea, cerrada),
          responsablesIds: i.assignees.map((p) => p.login),
          // GitHub guarda solo el día; como UTC caería el día anterior.
          fechaLimite: i.milestone?.due_on ? normalizarFecha(i.milestone.due_on.slice(0, 10), this.#zona) : null,
          completadaEnOrigen: cerrada,
          etiquetas: etiquetasTarea,
          url: i.html_url,
          ultimaActividad: i.updated_at,
          creadaEn: i.created_at,
          completadaEn: i.closed_at,
          referencias: [`#${i.number}`, i.html_url],
        };
      }),
    };
  }

  /** Aplica una acción genérica ya aprobada. */
  async aplicarAccion(accion) {
    const ruta = `/repos/${this.repositorio}/issues/${encodeURIComponent(accion.tareaId)}`;
    switch (accion.tipo) {
      // Sin permiso de escritura, GitHub responde bien pero ignora etiquetas y responsables.
      case 'REASIGNAR': {
        const issue = await this.#peticion('patch', ruta, { data: { assignees: accion.responsablesIds } });
        exigirAplicado(issue.assignees.map((p) => p.login), accion.responsablesIds, SIN_PERMISO);
        return issue;
      }
      case 'MOVER': {
        // La lista de etiquetas se envía completa: se parte de la actual para no perder las demás.
        const labels = etiquetasAlMover(nombres((await this.#peticion('get', ruta)).labels), accion.columnaId);
        const cerrar = accion.columnaId === CERRADA;
        const issue = await this.#peticion('patch', ruta, {
          data: { labels, ...(cerrar && { state: 'closed', state_reason: 'completed' }) },
        });
        exigirAplicado(nombres(issue.labels), labels, SIN_PERMISO);
        return issue;
      }
      case 'COMENTAR':
        return this.#peticion('post', `${ruta}/comments`, { data: { body: accion.comentario } });
      default:
        throw new Error(`[GitHub] Acción no soportada: ${accion.tipo}`);
    }
  }
}
