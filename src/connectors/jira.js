import { z } from 'zod';
import { normalizarFecha } from '../core/acciones.js';
import { aDia } from '../core/fechas.js';
import { sugerirEstado } from '../core/snapshot.js';
import { crearLlamada } from './http.js';

const API = '/rest/api/2'; // La versión 3 exige un formato propio para los textos; esta admite texto simple.
const POR_PAGINA = 100;
const MAX_TAREAS = 2000;
const CAMPOS = ['summary', 'description', 'status', 'assignee', 'duedate', 'labels', 'created', 'updated',
  'resolutiondate', 'resolution', 'issuetype', 'statuscategorychangedate'];

/** Lo que se cerró sin hacer no es trabajo completado. Jira permite cambiar estos nombres; son los habituales. */
const SIN_HACER = /won.?t (do|fix)|duplicate|declined|rejected|cannot reproduce|no se (har[aá]|corregir[aá])|duplicad[oa]|rechazad[oa]/i;

const direccion = () => (process.env.JIRA_URL ?? '').trim().replace(/\/+$/, '');

export const esquemaConfig = z.object({
  proyecto: z.string().trim()
    // Admite enlaces: .../browse/ABC-12, .../projects/ABC/boards/1
    .transform((valor) => (/^https?:/i.test(valor)
      ? /\/(?:browse|projects)\/([A-Za-z][A-Za-z0-9_]+)/.exec(valor)?.[1] ?? '' : valor).toUpperCase())
    // Se usa dentro de una consulta JQL, así que solo se admite el formato de una clave.
    .pipe(z.string().regex(/^[A-Z][A-Z0-9_]+$/, 'Usa la clave del proyecto de Jira (por ejemplo, ABC) o su enlace')),
});

export const credencialesConfiguradas = () =>
  Boolean(direccion() && process.env.JIRA_EMAIL && process.env.JIRA_API_TOKEN);

function crearPeticion({ url = direccion(), email = process.env.JIRA_EMAIL, token = process.env.JIRA_API_TOKEN, cliente } = {}) {
  const llamar = crearLlamada({
    nombre: 'Jira', baseURL: `${url}${API}`, cliente,
    cabeceras: { authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}` },
    leerMensaje: (cuerpo) => [...(cuerpo?.errorMessages ?? []), ...Object.values(cuerpo?.errors ?? {})].join(' ') || undefined,
  });
  return async (...peticion) => {
    if (!url || !email || !token) throw new Error('[Jira] Faltan JIRA_URL, JIRA_EMAIL o JIRA_API_TOKEN en las variables de entorno.');
    // Sin https, el token viajaría sin cifrar.
    if (!url.startsWith('https://')) throw new Error('[Jira] JIRA_URL debe empezar por https://');
    return llamar(...peticion);
  };
}

/**
 * Con un token incorrecto o caducado, Jira no responde con un error: muestra solo lo público.
 * Sin esta comprobación, el tablero parecería vacío o incompleto.
 */
async function comprobarCuenta(peticion) {
  try {
    await peticion('get', '/myself');
  } catch (error) {
    if (error.status !== 401) throw error;
    throw Object.assign(new Error('[Jira] Rechazó las credenciales: revisa JIRA_EMAIL y JIRA_API_TOKEN.'), { status: 401 });
  }
}

export async function listarTableros(opciones) {
  const peticion = crearPeticion(opciones);
  await comprobarCuenta(peticion);
  const proyectos = [];
  for (let i = 0; i < 6; i++) {
    const { values, isLast } = await peticion('get', '/project/search', { params: { startAt: proyectos.length, maxResults: 50, orderBy: 'name' } });
    proyectos.push(...values);
    if (isLast || values.length === 0) break;
  }
  return proyectos.map((p) => ({ id: p.key, nombre: `${p.name} (${p.key})` }));
}

/** Jira escribe la zona como "-0800", que no es ISO estricto. */
const aIso = (fecha) => (fecha ? new Date(fecha).toISOString() : null);

/** Jira clasifica cada estado; el nombre solo distingue la revisión del resto del trabajo en curso. */
const estadoDe = ({ name, statusCategory }) => {
  if (statusCategory?.key === 'new') return 'pendiente';
  if (statusCategory?.key === 'done') return 'hecho';
  return sugerirEstado(name) === 'en_revision' ? 'en_revision' : 'en_curso';
};

/** Conector de tareas para Jira Cloud. */
export class ConectorJira {
  tipo = 'jira';
  capacidades = ['CAMBIAR_FECHA', 'REASIGNAR', 'MOVER', 'COMENTAR'];
  #peticion;
  #zona;
  #url;

  constructor(config, opciones = {}) {
    this.#zona = opciones.zona;
    this.proyecto = esquemaConfig.parse(config).proyecto;
    this.#url = opciones.url ?? direccion();
    this.#peticion = crearPeticion(opciones);
  }

  async obtenerDatos() {
    await comprobarCuenta(this.#peticion);
    const [proyecto, tipos, issues, asignables] = await Promise.all([
      this.#peticion('get', `/project/${this.proyecto}`),
      this.#peticion('get', `/project/${this.proyecto}/statuses`),
      this.#leerTareas(),
      this.#peticion('get', '/user/assignable/search', { params: { project: this.proyecto, maxResults: 1000 } }),
    ]);

    // Una épica agrupa tareas: contarla también duplicaría el trabajo.
    const tareas = issues.filter(({ fields: f }) => !(f.issuetype.hierarchyLevel > 0) && !SIN_HACER.test(f.resolution?.name ?? ''));

    // Cada tipo de tarea puede tener su flujo; los estados se comparten por ID.
    const estados = new Map([...tipos.flatMap((t) => t.statuses), ...tareas.map((i) => i.fields.status)].map((e) => [e.id, e]));
    const orden = ['new', 'indeterminate', 'done'];
    const personas = new Map([
      ...asignables.filter((p) => p.active !== false && (p.accountType ?? 'atlassian') === 'atlassian'),
      ...tareas.map((i) => i.fields.assignee).filter(Boolean),
    ].map((p) => [p.accountId, { id: p.accountId, nombre: p.displayName }]));

    return {
      tablero: {
        id: proyecto.key, nombre: proyecto.name, descripcion: proyecto.description ?? '', url: `${this.#url}/browse/${proyecto.key}`,
      },
      columnas: [...estados.values()]
        .sort((a, b) => orden.indexOf(a.statusCategory?.key) - orden.indexOf(b.statusCategory?.key))
        .map((e) => ({ id: e.id, nombre: e.name, estadoSugerido: estadoDe(e) })),
      personas: [...personas.values()],
      maxResponsables: 1,
      tareas: tareas.map(({ key, fields: f }) => {
        const hecha = f.status.statusCategory?.key === 'done';
        const url = `${this.#url}/browse/${key}`;
        return {
          id: key,
          nombre: f.summary,
          descripcion: f.description ?? '',
          columnaId: f.status.id,
          responsablesIds: f.assignee ? [f.assignee.accountId] : [],
          fechaLimite: f.duedate ? normalizarFecha(f.duedate, this.#zona) : null,
          etiquetas: f.labels ?? [],
          url,
          ultimaActividad: aIso(f.updated),
          creadaEn: aIso(f.created),
          // No todos los flujos registran la resolución; el cambio de categoría, sí.
          completadaEn: hecha ? aIso(f.resolutiondate ?? f.statuscategorychangedate) : null,
          referencias: [key, url],
        };
      }),
    };
  }

  async #leerTareas() {
    const issues = [];
    let nextPageToken;
    do {
      const pagina = await this.#peticion('post', '/search/jql', {
        data: { jql: `project = "${this.proyecto}" ORDER BY created ASC`, fields: CAMPOS, maxResults: POR_PAGINA, nextPageToken },
      });
      issues.push(...pagina.issues);
      nextPageToken = pagina.nextPageToken;
      // Con una parte de las tareas, las métricas serían falsas.
      if (nextPageToken && issues.length >= MAX_TAREAS) {
        throw new Error('[Jira] El proyecto tiene demasiadas tareas para analizarlo (más de 2000).');
      }
    } while (nextPageToken);
    return issues;
  }

  /** Aplica una acción genérica ya aprobada. */
  async aplicarAccion(accion) {
    const ruta = `/issue/${encodeURIComponent(accion.tareaId)}`;
    switch (accion.tipo) {
      case 'CAMBIAR_FECHA':
        return this.#peticion('put', ruta, { data: { fields: { duedate: aDia(accion.fechaLimite, this.#zona) } } });
      case 'REASIGNAR':
        // `maxResponsables` garantiza que solo hay uno.
        return this.#peticion('put', `${ruta}/assignee`, { data: { accountId: accion.responsablesIds[0] } });
      case 'MOVER': {
        // En Jira no se escribe el estado: se ejecuta una transición que el flujo permita desde el actual.
        const { transitions } = await this.#peticion('get', `${ruta}/transitions`);
        const transicion = transitions.find((t) => t.to.id === accion.columnaId);
        if (!transicion) {
          const posibles = transitions.map((t) => t.to.name).join(', ') || 'ninguno';
          throw Object.assign(new Error(`[Jira] El flujo no permite ese cambio de estado. Permitidos ahora: ${posibles}.`), { status: 400 });
        }
        return this.#peticion('post', `${ruta}/transitions`, { data: { transition: { id: transicion.id } } });
      }
      case 'COMENTAR':
        return this.#peticion('post', `${ruta}/comment`, { data: { body: accion.comentario } });
      default:
        throw new Error(`[Jira] Acción no soportada: ${accion.tipo}`);
    }
  }
}
