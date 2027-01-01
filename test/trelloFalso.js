import { crearTablero } from '../src/connectors/trelloTablero.js';

const ID = (n) => n.toString(16).padStart(24, '0');

/** Trello en memoria. `cortar(n, peticion)` puede devolver 'antes', 'despues' (crea sin responder) o un código HTTP. */
export function trelloFalso(cortar = () => null) {
  let siguiente = 1;
  let peticiones = 0;
  const t = { tableros: [], listas: [], tarjetas: [], cambios: [], miembros: [{ id: 'yo', username: 'gestor' }, { id: 'm2', username: 'ana_t' }] };
  const responder = (method, url, params, data) => {
    const error = (status) => { throw Object.assign(new Error('x'), { response: { status, data: 'no' } }); };
    const partes = url.split('/').slice(1);
    if (method === 'post') {
      const nuevo = { id: ID(siguiente++), ...data };
      ({ boards: t.tableros, lists: t.listas, cards: t.tarjetas })[partes[0]].push(nuevo);
      if (partes[0] === 'boards') Object.assign(nuevo, { url: `https://trello.com/b/${nuevo.id}`, miembros: ['yo'], closed: false });
      return nuevo;
    }
    if (url === '/members/me/boards') return t.tableros.filter((b) => !b.closed);
    if (partes[0] === 'members') return t.miembros.find((m) => m.username === partes[1]) ?? error(404);
    if (method === 'put' && partes[0] === 'cards') return Object.assign(t.tarjetas.find((c) => c.id === partes[1]) ?? error(404), params);
    if (partes[2] === 'actions') return t.cambios;
    const tablero = t.tableros.find((b) => b.id === partes[1]) ?? error(404);
    if (method === 'put') { tablero.miembros.push(partes[3]); return {}; }
    return {
      ...tablero, lists: t.listas.filter((l) => l.idBoard === tablero.id),
      cards: t.tarjetas.filter((c) => t.listas.find((l) => l.id === c.idList).idBoard === tablero.id),
      members: t.miembros.filter((m) => tablero.miembros.includes(m.id)).map((m) => ({ ...m, fullName: m.username })),
    };
  };
  const cliente = {
    request: async ({ method, url, params, data }) => {
      const corte = cortar(++peticiones, { method, url, data });
      if (corte === 'antes') throw new Error('sin red');
      if (typeof corte === 'number') throw Object.assign(new Error('x'), { response: { status: corte, data: 'no' } });
      const r = structuredClone(responder(method, url, params, data));
      if (corte === 'despues') throw new Error('tiempo agotado');
      return { data: r };
    },
  };
  return { t, cliente, crear: (_, ...args) => crearTablero(...args, { apiKey: 'k', token: 's', cliente, esperar: async () => {} }), total: () => peticiones };
}
