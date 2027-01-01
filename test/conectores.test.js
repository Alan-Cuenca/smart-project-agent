import test from 'node:test';
import assert from 'node:assert/strict';
import { crearConector, listarConectores } from '../src/connectors/index.js';
import { ConectorTrello, listarTableros } from '../src/connectors/trello.js';
import { construirSnapshot } from '../src/core/snapshot.js';
import { TIPOS_ACCION } from '../src/core/modelo.js';

const trelloFalso = (responder) => {
  const llamadas = [];
  const cliente = { request: async (peticion) => { llamadas.push(peticion); return { data: await responder(peticion) }; } };
  return { llamadas, conector: new ConectorTrello({ tableroId: 'abc123' }, { apiKey: 'k', token: 'secreto', cliente }) };
};

test('Trello se traduce al modelo común', async () => {
  const { conector } = trelloFalso(() => ({
    id: 'b1', name: 'Tablero', desc: '', url: 'https://trello.com/b/x',
    lists: [{ id: 'l1', name: 'Doing' }],
    members: [{ id: 'm1', fullName: 'Ana', username: 'ana' }],
    cards: [
      { id: 'c1', name: 'A', idList: 'l1', idMembers: ['m1'], due: '2020-01-01T00:00:00Z', dueComplete: false, labels: [{ name: '', color: 'red' }] },
      { id: 'c2', name: 'B', idList: 'l1', idMembers: [], due: null, dueComplete: true, labels: [] },
    ],
  }));
  const { tareas } = construirSnapshot(await conector.obtenerDatos());
  assert.deepEqual(tareas.map((t) => [t.estado, t.retrasada]), [['en_curso', true], ['hecho', false]]);
  assert.equal(tareas[0].responsables[0].nombre, 'Ana');
  assert.deepEqual(tareas[0].etiquetas, ['red']);
});

test('cada acción modifica en Trello solo el campo que le corresponde', async () => {
  const { conector, llamadas } = trelloFalso(() => ({}));
  await conector.aplicarAccion({ tipo: 'CAMBIAR_FECHA', tareaId: 'c1', fechaLimite: '2027-01-01' });
  await conector.aplicarAccion({ tipo: 'REASIGNAR', tareaId: 'c1', responsablesIds: ['m1', 'm2'] });
  await conector.aplicarAccion({ tipo: 'MOVER', tareaId: 'c1', columnaId: 'l2' });
  await conector.aplicarAccion({ tipo: 'COMENTAR', tareaId: 'c1', comentario: 'hola' });
  assert.deepEqual(llamadas.map(({ method, url, params: { key, token, ...resto } }) => [method, url, resto]), [
    ['put', '/cards/c1', { due: '2027-01-01' }],
    ['put', '/cards/c1', { idMembers: 'm1,m2' }],
    ['put', '/cards/c1', { idList: 'l2' }],
    ['post', '/cards/c1/actions/comments', { text: 'hola' }],
  ]);
});

test('los errores de Trello no filtran las credenciales', async () => {
  const { conector } = trelloFalso(() => {
    throw Object.assign(new Error('falló'), { response: { status: 401, data: 'invalid token' }, config: { params: { token: 'secreto' } } });
  });
  await assert.rejects(conector.obtenerDatos(), (e) => {
    assert.equal(e.status, 401);
    assert.doesNotMatch(JSON.stringify(e) + e.stack, /secreto/);
    return true;
  });
});

test('el registro rechaza tipos y configuraciones inválidas', () => {
  assert.throws(() => crearConector({ tipo: 'constructor', config: {} }), /desconocido/);
  assert.throws(() => crearConector({ tipo: 'trello', config: { tableroId: '../members/me' } }));
});

test('todos los conectores registrados cumplen el contrato', () => {
  const configs = { trello: { tableroId: 'abc' }, github: { repositorio: 'a/b' }, gitlab: { proyecto: 'a/b' }, jira: { proyecto: 'ABC' }, demo: {} };
  for (const { tipo } of listarConectores()) {
    const conector = crearConector({ tipo, config: configs[tipo] });
    assert.equal(conector.tipo, tipo);
    assert.ok(conector.capacidades.every((c) => TIPOS_ACCION.includes(c)));
    assert.equal(typeof conector.obtenerDatos, 'function');
    assert.equal(typeof conector.aplicarAccion, 'function');
  }
});

test('Trello acepta el enlace del tablero y lista los disponibles', async () => {
  assert.equal(new ConectorTrello({ tableroId: ' https://trello.com/b/AbC123/mi-tablero ' }).tableroId, 'AbC123');
  assert.throws(() => new ConectorTrello({ tableroId: 'https://malo.com/b/AbC123' }));
  const cliente = { request: async () => ({ data: [{ id: '2', name: 'Zeta' }, { id: '1', name: 'Árbol' }] }) };
  assert.deepEqual((await listarTableros({ apiKey: 'k', token: 't', cliente })).map((t) => t.nombre), ['Árbol', 'Zeta']);
});
