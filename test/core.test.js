import test from 'node:test';
import assert from 'node:assert/strict';
import { construirSnapshot, sugerirEstado } from '../src/core/snapshot.js';
import { filtrarPropuestas, interpretarPropuesta } from '../src/core/acciones.js';
import { TIPOS_ACCION } from '../src/core/modelo.js';

const AHORA = new Date('2026-06-15T12:00:00Z');
const datos = {
  tablero: { id: 'b', nombre: 'Tablero' },
  columnas: [{ id: 'c1', nombre: 'Por hacer' }, { id: 'c2', nombre: 'Hecho' }, { id: 'c3', nombre: 'Zona X' }],
  personas: [{ id: 'p1', nombre: 'Ana' }],
  tareas: [
    { id: 't1', nombre: 'Vencida', columnaId: 'c1', fechaLimite: '2026-06-01T00:00:00Z', responsablesIds: ['p1'] },
    { id: 't2', nombre: 'Vencida pero en Hecho', columnaId: 'c2', fechaLimite: '2026-06-01T00:00:00Z' },
    { id: 't3', nombre: 'Marcada en origen', columnaId: 'c1', completadaEnOrigen: true },
    { id: 't4', nombre: 'Sin clasificar', columnaId: 'c3' },
  ],
};

test('sugiere estados con nombres habituales y reconoce cuando no sabe', () => {
  const casos = {
    'Por hacer': 'pendiente', 'Sin terminar': 'pendiente', 'To Do': 'pendiente', 'Product Backlog': 'pendiente',
    'En Progreso 🚀': 'en_curso', Doing: 'en_curso', 'En revisión': 'en_revision', QA: 'en_revision',
    Hecho: 'hecho', 'Tareas completadas': 'hecho', Done: 'hecho', 'Sprint 3': null,
    'Fase 4: Integración, validación y pruebas': null,
  };
  for (const [nombre, esperado] of Object.entries(casos)) assert.equal(sugerirEstado(nombre), esperado, nombre);
});

test('una tarea en una columna terminada no cuenta como retrasada', () => {
  const { metricas, tareas } = construirSnapshot(datos, {}, AHORA);
  assert.equal(tareas.find((t) => t.id === 't2').estado, 'hecho');
  assert.deepEqual(
    [metricas.total, metricas.completadas, metricas.abiertas, metricas.retrasadas, metricas.sinResponsable],
    [4, 2, 2, 1, 1]
  );
  assert.equal(metricas.porcentajeAvance, 50);
  assert.equal(metricas.cargaPorPersona[0].abiertas, 1);
});

test('el estado elegido por el equipo manda sobre el sugerido', () => {
  const { columnas, metricas } = construirSnapshot(datos, { c3: 'hecho', c2: 'en_revision' }, AHORA);
  assert.deepEqual(columnas.map((c) => c.origenEstado), ['sugerido', 'configurado', 'configurado']);
  assert.equal(metricas.retrasadas, 2);
  assert.equal(construirSnapshot(datos, {}, AHORA).columnas[2].origenEstado, 'sin_clasificar');
});

test('un tablero vacío no rompe las métricas', () => {
  const s = construirSnapshot({ ...datos, columnas: [], personas: [], tareas: [] });
  assert.equal(s.metricas.porcentajeAvance, 0);
});

test('solo acepta propuestas ejecutables sobre datos reales', () => {
  const snapshot = construirSnapshot(datos, {}, AHORA);
  const probar = (p, capacidades = TIPOS_ACCION) =>
    interpretarPropuesta({ taskId: 't1', ...p }, snapshot, capacidades, AHORA);

  assert.deepEqual(probar({ actionType: 'CAMBIAR_FECHA', dueDate: '2026-07-01', assigneeIds: [] }).accion,
    // Sin hora significa el final de ese día en la zona local, no la medianoche UTC.
    { tipo: 'CAMBIAR_FECHA', tareaId: 't1', fechaLimite: new Date(2026, 6, 1, 23, 59).toISOString() });
  assert.ok(probar({ taskId: 't4', actionType: 'REASIGNAR', assigneeIds: ['p1'] }).accion);
  assert.ok(probar({ actionType: 'MOVER', columnId: 'c2' }).accion);

  const invalidas = {
    'fecha vacía': { actionType: 'CAMBIAR_FECHA', dueDate: '' },
    'fecha pasada': { actionType: 'CAMBIAR_FECHA', dueDate: '2026-01-01' },
    'sin responsables': { actionType: 'REASIGNAR', assigneeIds: [] },
    'persona inventada': { actionType: 'REASIGNAR', assigneeIds: ['p1', 'x'] },
    'columna inventada': { actionType: 'MOVER', columnId: 'x' },
    'tarea inventada': { taskId: 'x', actionType: 'COMENTAR', comment: 'hola' },
    'mismo responsable': { actionType: 'REASIGNAR', assigneeIds: ['p1'] },
    'tarea completada': { taskId: 't2', actionType: 'COMENTAR', comment: 'hola' },
    'comentario vacío': { actionType: 'COMENTAR', comment: '  ' },
  };
  for (const [caso, propuesta] of Object.entries(invalidas)) assert.ok(probar(propuesta).motivo, caso);
  assert.ok(probar({ actionType: 'MOVER', columnId: 'c2' }, ['COMENTAR']).motivo, 'acción no permitida');
});

test('respeta los rechazos del Revisor y descarta repetidas', () => {
  const snapshot = construirSnapshot(datos, {}, AHORA);
  const item = (itemCode, taskId, actionType, extra) => ({ itemCode, taskId, actionType, ...extra });
  const dictamen = { actionItems: [
    item('A', 't1', 'CAMBIAR_FECHA', { dueDate: '2026-07-01' }),
    item('B', 't1', 'CAMBIAR_FECHA', { dueDate: '2026-07-05' }),
    item('C', 't4', 'REASIGNAR', { assigneeIds: ['p1'] }),
  ] };
  const revision = { qualityVerdict: 'REQUIERE_AJUSTES_MENORES', verifiedActions: [
    { taskId: 't4', actionType: 'REASIGNAR', validationStatus: 'RECHAZADO' },
  ] };
  const r = filtrarPropuestas(dictamen, revision, snapshot, TIPOS_ACCION, AHORA);
  assert.deepEqual(r.validas.map((v) => v.codigo), ['A']);
  assert.deepEqual(r.descartadas.map((d) => d.codigo), ['B', 'C']);
  assert.equal(r.validas[0].valorPrevio, '2026-06-01T00:00:00.000Z');

  const todo = filtrarPropuestas(dictamen, { qualityVerdict: 'RECHAZADO' }, snapshot, TIPOS_ACCION, AHORA);
  assert.equal(todo.validas.length, 0);
});
