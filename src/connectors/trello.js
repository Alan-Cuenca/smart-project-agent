import axios from 'axios';
import { z } from 'zod';

const TRELLO_API_BASE_URL = 'https://api.trello.com/1';

/** Configuración que guarda cada proyecto. Las credenciales nunca van aquí. */
export const esquemaConfig = z.object({
  tableroId: z.string().trim()
    // Admite el enlace completo: https://trello.com/b/AbC123/nombre
    .transform((valor) => /^https:\/\/trello\.com\/b\/([A-Za-z0-9]+)/.exec(valor)?.[1] ?? valor)
    // Se interpola en la URL, así que solo se admiten IDs alfanuméricos.
    .pipe(z.string().regex(/^[A-Za-z0-9]+$/, 'Usa el ID o el enlace del tablero de Trello')),
});

export const credencialesConfiguradas = () => Boolean(process.env.TRELLO_API_KEY && process.env.TRELLO_TOKEN);

/** Función que llama a Trello con credenciales y traduce sus errores. */
export function crearPeticion(opciones = {}) {
  const apiKey = opciones.apiKey ?? process.env.TRELLO_API_KEY;
  const token = opciones.token ?? process.env.TRELLO_TOKEN;
  const cliente = opciones.cliente ?? axios.create({ baseURL: TRELLO_API_BASE_URL, timeout: 10000 });

  return async (method, url, params, cuerpo) => {
    if (!apiKey || !token) {
      throw new Error('[Trello] Faltan TRELLO_API_KEY y TRELLO_TOKEN en las variables de entorno.');
    }
    try {
      const { data } = await cliente.request({ method, url, params: { ...params, key: apiKey, token }, ...(cuerpo && { data: cuerpo }) });
      return data;
    } catch (error) {
      // No se propaga el error original: su configuración incluye las credenciales.
      const detalle = error.response?.data ?? error.message;
      const fallo = new Error(
        `[Trello] ${method.toUpperCase()} ${url} falló (${error.response?.status ?? 'red'}): ` +
        (typeof detalle === 'string' ? detalle : JSON.stringify(detalle))
      );
      fallo.status = error.response?.status;
      fallo.trello = true;
      throw fallo;
    }
  };
}

/** Tableros abiertos a los que dan acceso las credenciales, para elegir uno al conectar. */
export async function listarTableros(opciones) {
  const tableros = await crearPeticion(opciones)('get', '/members/me/boards', { filter: 'open', fields: 'name' });
  return tableros.map((t) => ({ id: t.id, nombre: t.name })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

/** Los primeros 8 dígitos de un ID de Trello son la fecha de creación. */
const fechaDeId = (id) => (/^[0-9a-f]{24}$/i.test(id) ? new Date(parseInt(id.slice(0, 8), 16) * 1000).toISOString() : null);

const MAX_PAGINAS_CAMBIOS = 5;

/** Conector de tareas para Trello. */
export class ConectorTrello {
  tipo = 'trello';
  capacidades = ['CAMBIAR_FECHA', 'REASIGNAR', 'MOVER', 'COMENTAR'];
  #peticion;

  /**
   * @param {{tableroId: string}} config
   * @param {Object} [opciones] - Credenciales o cliente HTTP alternativos (pruebas).
   */
  constructor(config, opciones = {}) {
    this.tableroId = esquemaConfig.parse(config).tableroId;
    this.#peticion = crearPeticion(opciones);
  }

  async obtenerDatos() {
    const tablero = await this.#peticion('get', `/boards/${this.tableroId}`, {
      fields: 'name,desc,url',
      lists: 'open',
      list_fields: 'name,pos',
      // "visible" excluye las tarjetas abiertas que están en listas archivadas.
      cards: 'visible',
      card_fields: 'name,desc,start,due,dueComplete,idList,idMembers,labels,shortUrl,dateLastActivity',
      card_attachments: 'true',
      card_attachment_fields: 'url',
      members: 'all',
      member_fields: 'fullName,username',
    });

    return {
      tablero: {
        id: tablero.id,
        nombre: tablero.name,
        descripcion: tablero.desc || '',
        url: tablero.url ?? null,
      },
      columnas: (tablero.lists ?? []).map((l) => ({ id: l.id, nombre: l.name })),
      personas: (tablero.members ?? []).map((m) => ({
        id: m.id,
        nombre: m.fullName || m.username,
        usuario: m.username ?? null,
      })),
      tareas: (tablero.cards ?? []).map((c) => ({
        id: c.id,
        nombre: c.name,
        descripcion: c.desc || '',
        columnaId: c.idList,
        responsablesIds: c.idMembers ?? [],
        fechaInicio: c.start ?? null,
        fechaLimite: c.due ?? null,
        completadaEnOrigen: Boolean(c.dueComplete),
        etiquetas: (c.labels ?? []).map((l) => l.name || l.color || 'sin nombre'),
        url: c.shortUrl ?? null,
        ultimaActividad: c.dateLastActivity ?? null,
        creadaEn: fechaDeId(c.id),
        referencias: c.shortUrl ? [c.shortUrl] : [],
        enlaces: (c.attachments ?? []).map((a) => a.url).filter(Boolean),
      })),
    };
  }

  /** Cuándo se movió o se marcó cada tarjeta: Trello no guarda la fecha de cierre en ella. */
  async obtenerCambios() {
    const cambios = [];
    let before;
    for (let i = 0; i < MAX_PAGINAS_CAMBIOS; i++) {
      const pagina = await this.#peticion('get', `/boards/${this.tableroId}/actions`, {
        filter: 'updateCard:dueComplete,updateCard:idList', limit: 1000, fields: 'data,date', memberCreator: 'false', before,
      });
      cambios.push(...pagina);
      if (pagina.length < 1000) break;
      before = pagina.at(-1).id;
    }
    return cambios.map(({ date, data }) => ({
      tareaId: data.card.id,
      fecha: date,
      ...('dueComplete' in (data.old ?? {}) && { completada: Boolean(data.card.dueComplete) }),
      ...(data.listAfter && { columnaId: data.listAfter.id }),
    }));
  }

  /** Mueve las fechas de una tarjeta. Sin `inicio`, lo deja como está. */
  reprogramar(tareaId, { inicio, limite }) {
    return this.#peticion('put', `/cards/${encodeURIComponent(tareaId)}`, { ...(inicio && { start: inicio }), due: limite });
  }

  /** Aplica una acción genérica ya aprobada. Envía solo el campo que cambia. */
  async aplicarAccion(accion) {
    const ruta = `/cards/${encodeURIComponent(accion.tareaId)}`;
    switch (accion.tipo) {
      case 'CAMBIAR_FECHA':
        return this.#peticion('put', ruta, { due: accion.fechaLimite });
      case 'REASIGNAR':
        return this.#peticion('put', ruta, { idMembers: accion.responsablesIds.join(',') });
      case 'MOVER':
        return this.#peticion('put', ruta, { idList: accion.columnaId });
      case 'COMENTAR':
        return this.#peticion('post', `${ruta}/actions/comments`, { text: accion.comentario });
      default:
        throw new Error(`[Trello] Acción no soportada: ${accion.tipo}`);
    }
  }
}
