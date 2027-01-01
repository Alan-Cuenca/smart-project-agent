import test from 'node:test';
import assert from 'node:assert/strict';
import { ConectorTrello } from '../src/connectors/trello.js';
import { interpretarPropuesta } from '../src/core/acciones.js';
import { analizarCodigo, conCodigo } from '../src/core/discrepancias.js';
import { importarConfigAnterior } from '../src/core/proyectos.js';
import { snapshotDe } from '../src/core/snapshot.js';
import { nuevosRepos } from './base.js';

/*
 * El caso para el que nació el proyecto: un tablero de Trello cuyas listas son fases, con entrega fija y un
 * revisor que no recibe tareas. Adapta las pruebas de Jorge Sailema de la versión anterior (fase1 y fase2),
 * desde su project.config.json hasta las alertas y validaciones, para que ninguna de sus reglas se pierda.
 */
const AHORA = new Date('2026-11-11T12:00:00Z');
const config = {
  projectName: 'EVENTRA', trelloBoardId: 'b1', projectManagerEmail: 'gestora@example.com',
  deadline: '2026-11-20', timezone: 'America/Guayaquil', repository: { owner: 'org', name: 'repo', branch: 'main' },
  team: [
    { name: 'Dev Uno', trelloUsername: 'dev1', gitEmails: ['dev1@example.com'], role: 'Backend', assignable: true },
    { name: 'Docs', trelloUsername: 'docs', gitEmails: [], role: 'Documentación', assignable: true },
    { name: 'Revisor', trelloUsername: 'rev', gitEmails: [], role: 'Revisor', assignable: false },
  ],
};
const tarjeta = (id, name, idList, due, { start = null, dueComplete = false, idMembers = [] } = {}) =>
  ({ id, name, idList, due, start, dueComplete, idMembers, labels: [] });
const tablero = {
  id: 'b1', name: 'EVENTRA',
  lists: [
    { id: 'L3', name: 'Fase 3: Construcción' },
    { id: 'L4', name: 'Fase 4: Integración, validación y pruebas' },
    { id: 'L5', name: 'Fase 5: Despliegue y cierre' },
  ],
  members: [
    { id: 'M1', username: 'dev1', fullName: 'Dev Uno' }, { id: 'M2', username: 'docs', fullName: 'Docs' },
    { id: 'M3', username: 'rev', fullName: 'Revisor' },
  ],
  cards: [
    tarjeta('c1', '3.1 Auth', 'L3', '2026-10-10T17:00:00Z', { dueComplete: true }),
    tarjeta('c2', '4.1 Integración', 'L4', '2026-11-03T17:00:00Z', { start: '2026-11-02T12:00:00Z', dueComplete: true }),
    tarjeta('c3', '4.5 Flujo completo', 'L4', '2026-11-10T17:00:00Z'),
    tarjeta('c4', '4.6 Corrección', 'L4', '2026-11-12T17:00:00Z', { idMembers: ['M3'] }),
    tarjeta('c5', '5.5 Cierre', 'L5', '2026-11-25T17:00:00Z'),
  ],
};
const commit = (sha, mensaje, fecha) => ({ sha, mensaje, fecha, autor: 'Dev', correo: 'dev1@example.com', rama: 'main', url: null });
const actividad = {
  repositorio: { nombre: 'org/repo', ramaPrincipal: 'main' }, prs: [], issuesAbiertas: [], avisos: [],
  ci: { fallidos: [{ nombre: 'CI' }] },
  commits: [
    commit('a1', 'feat(portal): nueva vista', '2026-11-10T10:00:00Z'), commit('a2', 'fix: bug', '2026-11-09T10:00:00Z'),
    commit('a3', 'feat: vieja', '2026-10-29T10:00:00Z'),
  ],
};

process.env.PROJECT_CONFIG_JSON = JSON.stringify(config);
const proyecto = await importarConfigAnterior(await nuevosRepos(), 'no-existe.json');
delete process.env.PROJECT_CONFIG_JSON;

const leer = async (ahora = AHORA, cards = tablero.cards) => {
  const conector = new ConectorTrello(proyecto.fuente.config, {
    apiKey: 'k', token: 't', cliente: { request: async () => ({ data: { ...tablero, cards } }) },
  });
  return { conector, snapshot: snapshotDe(proyecto, await conector.obtenerDatos(), ahora) };
};
const { conector, snapshot } = await leer();
const probar = (extra) => interpretarPropuesta({ taskId: 'c3', ...extra }, snapshot, conector.capacidades, AHORA);

test('avance, fase actual y días hasta la entrega', () => {
  const { metricas: m, entrega } = snapshot;
  assert.equal(m.porcentajeAvance, 40);
  assert.equal(m.faseActual.nombre, 'Fase 4: Integración, validación y pruebas');
  // Son días de calendario: del 11 al 20.
  assert.equal(entrega.diasRestantes, 9);
  const fase = m.porColumna.find((c) => c.id === 'L4');
  assert.deepEqual([fase.completadas, fase.total], [1, 3]);
});

test('el tablero y el código dan todas las alertas, de más a menos grave', () => {
  const { alertas, codigo } = conCodigo(snapshot, analizarCodigo(snapshot, actividad, proyecto.ajustes, AHORA));
  assert.deepEqual(alertas.map((a) => `${a.severidad} ${a.codigo}`).sort(), [
    'ALTA CI_FALLIDO', 'ALTA FUERA_DE_PLAZO', 'ALTA TAREAS_VENCIDAS',
    'MEDIA FUNCIONALIDADES_EN_FASE_DE_PRUEBAS', 'MEDIA REVISOR_ASIGNADO', 'MEDIA SIN_RESPONSABLE', 'MEDIA VENCEN_PRONTO',
  ]);
  const orden = alertas.map((a) => ['CRITICA', 'ALTA', 'MEDIA', 'INFO'].indexOf(a.severidad));
  assert.deepEqual(orden, orden.toSorted());
  assert.deepEqual(alertas.find((a) => a.codigo === 'TAREAS_VENCIDAS').tareasIds, ['c3']);
  // Solo cuentan las funciones que entraron desde que empezó la fase.
  const { mensaje } = alertas.find((a) => a.codigo === 'FUNCIONALIDADES_EN_FASE_DE_PRUEBAS');
  assert.match(mensaje, /nueva vista/);
  assert.doesNotMatch(mensaje, /vieja/);
  assert.deepEqual(codigo.personas.map((p) => [p.nombre, p.commits]), [['Dev Uno', 3]]);
});

test('una entrega pasada solo es crítica si queda trabajo', async () => {
  const despues = new Date('2026-11-23T12:00:00Z');
  const codigos = (s) => s.alertas.map((a) => a.codigo);
  assert.ok(codigos((await leer(despues)).snapshot).includes('ENTREGA_VENCIDA'));
  const terminado = (await leer(despues, tablero.cards.map((c) => ({ ...c, dueComplete: true })))).snapshot;
  assert.equal(terminado.metricas.porcentajeAvance, 100);
  assert.deepEqual(codigos(terminado), []);
});

test('se descarta lo que no existe, lo pasado, lo posterior a la entrega y lo que no cambia nada', () => {
  const motivos = {
    'tarea inventada': [{ taskId: 'x', actionType: 'COMENTAR', comment: 'hola' }, /no existe/],
    'columna inventada': [{ actionType: 'MOVER', columnId: 'x' }, /no existe/],
    'persona inventada': [{ actionType: 'REASIGNAR', assigneeIds: ['x'] }, /no pertenece/],
    'al revisor': [{ actionType: 'REASIGNAR', assigneeIds: ['M3'] }, /Revisor no recibe tareas/],
    'fecha pasada': [{ actionType: 'CAMBIAR_FECHA', dueDate: '2026-11-01T00:00:00Z' }, /ya pasó/],
    'fecha ilegible': [{ actionType: 'CAMBIAR_FECHA', dueDate: 'mañana' }, /inválidos/],
    'fecha tras la entrega': [{ actionType: 'CAMBIAR_FECHA', dueDate: '2026-11-22T12:00:00Z' }, /posterior a la entrega/],
    'mismo día': [{ taskId: 'c4', actionType: 'CAMBIAR_FECHA', dueDate: '2026-11-12T23:59:59Z' }, /ya tiene ese valor/],
    'comentario vacío': [{ actionType: 'COMENTAR', comment: '   ' }, /inválidos/],
  };
  for (const [caso, [propuesta, motivo]] of Object.entries(motivos)) assert.match(probar(propuesta).motivo ?? 'aceptada', motivo, caso);
});

test('se acepta reasignar a quien sí recibe tareas y comentar', () => {
  assert.deepEqual(probar({ actionType: 'REASIGNAR', assigneeIds: ['M1', 'M2'] }).accion.responsablesIds, ['M1', 'M2']);
  assert.equal(probar({ taskId: 'c4', actionType: 'COMENTAR', comment: '  Revisar CI antes de cerrar  ' }).accion.comentario, 'Revisar CI antes de cerrar');
});
