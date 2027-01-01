import { crearPeticion } from './trello.js';

const ESPERA_CUOTA_MS = 10_000;
const INTENTOS = 3;
const esperarMs = (ms) => new Promise((ok) => { setTimeout(ok, ms); });

/** Sin respuesta o con un fallo de Trello no se sabe si llegó a crearse. */
const esDudoso = (error) => error.trello && (error.status === undefined || error.status >= 500);

const fallo = (mensaje, datos) => Object.assign(new Error(mensaje), datos);

/** Cuenta con la que se crearía el tablero. */
export async function leerCuenta(opciones) {
  const { username, fullName } = await crearPeticion(opciones)('get', '/members/me', { fields: 'username,fullName' });
  return { usuario: username, nombre: fullName || username };
}

/**
 * Crea un tablero o termina uno que quedó a medias. Trello no evita los duplicados, así que
 * cada ID se guarda en cuanto se conoce y, antes de seguir, se lee lo que ya existe: una
 * petición pudo funcionar sin que llegara su respuesta.
 *
 * @param {Object} definicion
 * @param {string} definicion.marca - Texto único que identifica el tablero en su descripción.
 * @param {string} definicion.nombre
 * @param {string} definicion.descripcion
 * @param {{clave: string, nombre: string}[]} definicion.columnas
 * @param {{clave: string, nombre: string, descripcion: string, columna: string, inicio: string, fin: string, responsables: string[]}[]} definicion.tareas
 * @param {Object<string, string>} definicion.usuarios - Usuario de Trello de cada persona, por clave.
 * @param {Object} avance - Lo guardado hasta ahora: { tableroId, url, columnas, personas, tareas }.
 * @param {(avance: Object) => Promise<void>} guardar - Si lanza un error, la creación se detiene.
 * @returns {Promise<{tipo: string, config: Object}>} Fuente para conectar el tablero como proyecto.
 */
export async function crearTablero(definicion, avance, guardar, { esperar = esperarMs, ...opciones } = {}) {
  const llamar = crearPeticion(opciones);
  // Un 429 se rechaza sin ejecutarse: repetirlo no duplica nada.
  const peticion = async (...args) => {
    for (let i = 1; ; i++) {
      try { return await llamar(...args); } catch (error) {
        if (error.status !== 429 || i === INTENTOS) throw error;
        await esperar(ESPERA_CUOTA_MS);
      }
    }
  };
  let estado = { columnas: {}, personas: {}, tareas: {}, ...avance };
  const anotar = async (cambio) => {
    estado = { ...estado, ...cambio };
    await guardar(estado);
  };

  for (let i = 1; ; i++) {
    try {
      await recorrer(definicion, () => estado, anotar, peticion);
      return { tipo: 'trello', config: { tableroId: estado.tableroId } };
    } catch (error) {
      if (!esDudoso(error)) throw error;
      if (i === INTENTOS) {
        console.error(error.message);
        throw fallo('Trello no responde. Inténtalo de nuevo en unos minutos.', { cause: error });
      }
      // Margen para que aparezca lo que Trello estuviera terminando de crear.
      await esperar(5000);
    }
  }
}

async function recorrer({ marca, nombre, descripcion, columnas, tareas, usuarios }, estado, anotar, peticion) {
  // Antes de crear nada: un usuario mal escrito no debe dejar un tablero a medias.
  const miembros = {};
  for (const [clave, usuario] of Object.entries(usuarios)) {
    try {
      miembros[clave] = (await peticion('get', `/members/${encodeURIComponent(usuario)}`, { fields: 'username' })).id;
    } catch (error) {
      if (![400, 404].includes(error.status)) throw error;
      throw fallo(`No existe el usuario de Trello «${usuario}».`);
    }
  }

  if (!estado().tableroId) {
    const propios = await peticion('get', '/members/me/boards', { filter: 'open', fields: 'desc,url' });
    const tablero = propios.find((t) => t.desc?.includes(marca)) ?? await peticion('post', '/boards', {}, {
      name: nombre, desc: [descripcion, marca].filter(Boolean).join('\n\n'),
      defaultLists: false, defaultLabels: false, prefs_permissionLevel: 'private',
    });
    await anotar({ tableroId: tablero.id, url: tablero.url });
  }
  const ruta = `/boards/${estado().tableroId}`;
  let tablero;
  try {
    tablero = await peticion('get', ruta, {
      fields: 'closed,url', lists: 'all', list_fields: 'name', cards: 'all', card_fields: 'name,idList', members: 'all', member_fields: 'username',
    });
  } catch (error) {
    if (error.status !== 404 && error.status !== 401) throw error;
    throw fallo('El tablero que se estaba creando ya no existe, o la cuenta de Trello configurada no tiene acceso a él.', { sinTablero: true });
  }
  if (tablero.closed) throw fallo('El tablero que se estaba creando está cerrado en Trello. Vuelve a abrirlo o crea otro.', { sinTablero: true });

  /** Crea lo que falta. Lo que ya existe sin anotar se reconoce porque nadie más lo ha reclamado. */
  const completar = async (campo, elementos, existentes, esIgual, crear) => {
    const usados = new Set(Object.values(estado()[campo]));
    for (const elemento of elementos) {
      if (estado()[campo][elemento.clave]) continue;
      const { id } = existentes.find((e) => !usados.has(e.id) && esIgual(e, elemento)) ?? await crear(elemento);
      usados.add(id);
      await anotar({ [campo]: { ...estado()[campo], [elemento.clave]: id } });
    }
  };
  await completar('columnas', columnas, tablero.lists, (l, c) => l.name === c.nombre,
    (c) => peticion('post', '/lists', {}, { name: c.nombre, idBoard: estado().tableroId, pos: 'bottom' }));

  const dentro = new Set(tablero.members.map((m) => m.id));
  for (const [clave, id] of Object.entries(miembros)) {
    if (!dentro.has(id)) {
      try { await peticion('put', `${ruta}/members/${id}`, { type: 'normal' }); } catch (error) {
        if (esDudoso(error)) throw error;
        throw fallo(`Trello no permite añadir a «${usuarios[clave]}» al tablero. Quita su usuario o añádelo tú desde Trello y reanuda.`);
      }
      dentro.add(id);
    }
  }
  await anotar({ personas: miembros });

  await completar('tareas', tareas, tablero.cards,
    (c, t) => c.name === t.nombre && c.idList === estado().columnas[t.columna],
    (t) => peticion('post', '/cards', {}, {
      name: t.nombre, desc: t.descripcion, idList: estado().columnas[t.columna], pos: 'bottom', start: t.inicio, due: t.fin,
      idMembers: [...new Set(t.responsables.map((r) => miembros[r]).filter(Boolean))],
    }));
}
