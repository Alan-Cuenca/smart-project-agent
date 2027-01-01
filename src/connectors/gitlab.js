import { z } from 'zod';
import { normalizarFecha } from '../core/acciones.js';
import { aDia } from '../core/fechas.js';
import { CERRADA, columnasDeEtiquetas, etiquetasAlMover } from './etiquetas.js';
import { crearLlamada, exigirAplicado, leerPaginas } from './http.js';

/** Dirección de GitLab; otra si el equipo usa una instalación propia. */
export const direccion = () => (process.env.GITLAB_URL || 'https://gitlab.com').replace(/\/+$/, '');

/**
 * Reconoce "grupo/proyecto" (con subgrupos) y sus enlaces en el GitLab configurado.
 * @returns {string|null}
 */
export function interpretarProyecto(valor) {
  let texto = (valor ?? '').trim();
  if (/^https?:/i.test(texto)) {
    // Nunca otro servidor: recibiría el token.
    if (!texto.toLowerCase().startsWith(`${direccion().toLowerCase()}/`)) return null;
    texto = texto.slice(direccion().length + 1).split(/[?#]/)[0].split('/-/')[0];
  }
  texto = texto.replace(/\/+$/, '').replace(/\.git$/, '');
  return /^[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)+$/.test(texto) ? texto : null;
}

export const esquemaConfig = z.object({
  proyecto: z.string().transform((valor, ctx) => {
    const nombre = interpretarProyecto(valor);
    if (nombre) return nombre;
    ctx.addIssue({ code: 'custom', message: 'Usa el enlace del proyecto de GitLab o su ruta: grupo/proyecto' });
    return z.NEVER;
  }),
});

export const credencialesConfiguradas = () => Boolean(process.env.GITLAB_TOKEN);

export const rutaDe = (proyecto) => `/projects/${encodeURIComponent(proyecto)}`;

/** @param {Object} [opciones] - `token`, `cliente` (pruebas) y `anonimo`, que solo lee proyectos públicos. */
export function crearPeticion({ token = process.env.GITLAB_TOKEN, cliente, anonimo = false } = {}) {
  const llamar = crearLlamada({
    nombre: 'GitLab', baseURL: `${direccion()}/api/v4`, cliente,
    cabeceras: anonimo ? {} : { 'private-token': token },
    leerMensaje: (cuerpo) => cuerpo?.message ?? cuerpo?.error,
  });
  return async (...peticion) => {
    if (!anonimo && !token) throw new Error('[GitLab] Falta GITLAB_TOKEN en las variables de entorno.');
    return llamar(...peticion);
  };
}

export async function listarTableros(opciones) {
  const { elementos } = await leerPaginas(crearPeticion(opciones), '/projects',
    { membership: true, archived: false, order_by: 'last_activity_at', simple: true }, 3);
  return elementos.map((p) => ({ id: p.path_with_namespace, nombre: p.path_with_namespace }));
}

/** Conector de tareas para las Issues de un proyecto de GitLab. */
export class ConectorGitLab {
  tipo = 'gitlab';
  capacidades = ['CAMBIAR_FECHA', 'REASIGNAR', 'MOVER', 'COMENTAR'];
  #peticion;
  #zona;

  constructor(config, opciones = {}) {
    this.#zona = opciones.zona;
    this.proyecto = esquemaConfig.parse(config).proyecto;
    this.#peticion = crearPeticion(opciones);
  }

  async obtenerDatos() {
    const ruta = rutaDe(this.proyecto);
    const [proyecto, issues, etiquetas, miembros] = await Promise.all([
      this.#peticion('get', ruta),
      leerPaginas(this.#peticion, `${ruta}/issues`, { scope: 'all' }, 20),
      leerPaginas(this.#peticion, `${ruta}/labels`, {}, 5),
      leerPaginas(this.#peticion, `${ruta}/members/all`, {}, 5),
    ]);
    // Con una parte de las tareas, las métricas serían falsas.
    if (!issues.completo) throw new Error('[GitLab] El proyecto tiene demasiadas Issues para analizarlo (más de 2000).');

    // Una Issue trasladada a otro proyecto queda cerrada aquí sin haberse hecho.
    const tareas = issues.elementos.filter((i) => !i.moved_to_id);
    const { columnas, columnaDe } = columnasDeEtiquetas([
      ...etiquetas.elementos.map((e) => e.name), ...tareas.flatMap((i) => i.labels),
    ]);
    const personas = new Map([...miembros.elementos.filter((m) => m.state === 'active'), ...tareas.flatMap((i) => i.assignees)]
      .map((p) => [String(p.id), { id: String(p.id), nombre: p.name || p.username, usuario: p.username }]));

    return {
      tablero: {
        id: proyecto.path_with_namespace, nombre: proyecto.name, descripcion: proyecto.description ?? '', url: proyecto.web_url,
      },
      columnas,
      personas: [...personas.values()],
      tareas: tareas.map((i) => {
        const cerrada = i.state === 'closed';
        return {
          id: String(i.iid),
          nombre: i.title,
          descripcion: i.description ?? '',
          columnaId: columnaDe(i.labels, cerrada),
          responsablesIds: i.assignees.map((p) => String(p.id)),
          fechaLimite: i.due_date ? normalizarFecha(i.due_date, this.#zona) : null,
          completadaEnOrigen: cerrada,
          etiquetas: i.labels,
          url: i.web_url,
          ultimaActividad: i.updated_at,
          creadaEn: i.created_at,
          completadaEn: i.closed_at,
          // GitLab enlaza la misma Issue como /issues/N o /work_items/N.
          referencias: [`#${i.iid}`, `${proyecto.web_url}/-/issues/${i.iid}`, `${proyecto.web_url}/-/work_items/${i.iid}`],
        };
      }),
    };
  }

  /** Aplica una acción genérica ya aprobada. */
  async aplicarAccion(accion) {
    const ruta = `${rutaDe(this.proyecto)}/issues/${encodeURIComponent(accion.tareaId)}`;
    switch (accion.tipo) {
      case 'CAMBIAR_FECHA':
        return this.#peticion('put', ruta, { data: { due_date: aDia(accion.fechaLimite, this.#zona) } });
      case 'REASIGNAR': {
        const issue = await this.#peticion('put', ruta, { data: { assignee_ids: accion.responsablesIds.map(Number) } });
        exigirAplicado(issue.assignees.map((p) => p.id), accion.responsablesIds,
          '[GitLab] No asignó a todas las personas: el plan gratuito admite un solo responsable por Issue. Revisa cómo quedó.');
        return issue;
      }
      case 'MOVER': {
        // La lista de etiquetas se envía completa: se parte de la actual para no perder las demás.
        const labels = etiquetasAlMover((await this.#peticion('get', ruta)).labels, accion.columnaId);
        return this.#peticion('put', ruta, {
          data: { labels: labels.join(','), ...(accion.columnaId === CERRADA && { state_event: 'close' }) },
        });
      }
      case 'COMENTAR':
        return this.#peticion('post', `${ruta}/notes`, { data: { body: accion.comentario } });
      default:
        throw new Error(`[GitLab] Acción no soportada: ${accion.tipo}`);
    }
  }
}
