import test from 'node:test';
import assert from 'node:assert/strict';
import { crearRepositorios } from '../src/db/index.js';
import { aprobarAccion, puedeGestionar } from '../src/core/decisiones.js';
import { ConectorDemo, crearTareasDemo } from '../src/connectors/demo.js';
import { auditarProyecto } from '../src/workflows/index.js';
import { nuevaBase } from './base.js';

console.log = () => {};
const PM = { email: 'pm@example.com', esAdmin: false };

/** Proyecto auditado sobre un tablero en memoria que se puede manipular. */
async function preparar() {
  const db = await nuevaBase();
  const repos = crearRepositorios(db);
  const proyecto = await repos.proyectos.crear({ nombre: 'P', emailGestor: PM.email, fuente: { tipo: 'demo', config: {} } });
  const conector = new ConectorDemo({}, { tareas: crearTareasDemo() });
  const escrituras = [];
  const aplicar = conector.aplicarAccion.bind(conector);
  conector.aplicarAccion = async (accion) => { escrituras.push(accion); await aplicar(accion); };
  const { acciones: [fecha, responsable] } = await auditarProyecto(repos, proyecto, { conector });
  const aprobar = (propuesta) => aprobarAccion(repos, propuesta, PM, { conector });
  const tarea = async (id) => (await conector.obtenerDatos()).tareas.find((t) => t.id === id);
  return { db, repos, proyecto, conector, aplicar, escrituras, fecha, responsable, aprobar, tarea };
}

test('aprobar modifica el tablero y deja constancia de quién y qué', async () => {
  const { repos, proyecto, escrituras, responsable, aprobar, tarea } = await preparar();
  assert.equal(await aprobar(responsable), true);
  assert.deepEqual((await tarea('t5')).responsablesIds, ['p3']);
  assert.equal(escrituras.length, 1);
  assert.equal((await repos.acciones.obtener(responsable.id)).estado, 'APLICADA');
  assert.deepEqual((await repos.historial.deAccion(responsable.id)).map((h) => [h.evento, h.usuario]),
    [['PROPUESTA', null], ['APROBADA', PM.email], ['APLICADA', null]]);
  assert.equal((await repos.historial.deProyecto(proyecto.id))[0].tarea, 'Documentar despliegue');
});

test('un comentario se publica indicando que viene del agente', async () => {
  const { repos, escrituras, aprobar } = await preparar();
  const comentario = (await repos.acciones.listarPendientes()).find((p) => p.accion.tipo === 'COMENTAR');
  await aprobar(comentario);
  assert.equal((await repos.acciones.obtener(comentario.id)).estado, 'APLICADA');
  assert.ok(escrituras[0].comentario.startsWith(comentario.accion.comentario));
  assert.match(escrituras[0].comentario, /Smart Project Agent/);
});

test('dos aprobaciones simultáneas aplican el cambio una sola vez', async () => {
  const { escrituras, fecha, aprobar } = await preparar();
  assert.deepEqual((await Promise.all([aprobar(fecha), aprobar(fecha)])).sort(), [false, true]);
  assert.equal(await aprobar(fecha), false);
  assert.equal(escrituras.length, 1);
});

test('no pisa lo que alguien cambió después de la auditoría', async () => {
  const { repos, aplicar, escrituras, responsable, aprobar, tarea } = await preparar();
  await aplicar({ tipo: 'REASIGNAR', tareaId: 't5', responsablesIds: ['p1'] });
  await aprobar(responsable);
  assert.equal(escrituras.length, 0);
  assert.deepEqual((await tarea('t5')).responsablesIds, ['p1']);
  const { estado, detalle } = await repos.acciones.obtener(responsable.id);
  assert.equal(estado, 'OBSOLETA');
  assert.match(detalle, /alguien cambió la tarea/);
});

test('si falla, se puede reintentar sin repetir un cambio que sí llegó', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { repos, conector, aplicar, responsable, fecha, aprobar } = await preparar();

  let llamadas = 0;
  conector.aplicarAccion = async (accion) => {
    llamadas++;
    await aplicar(accion);
    throw new Error('se cortó la conexión');
  };
  await aprobar(responsable);
  let p = await repos.acciones.obtener(responsable.id);
  assert.equal(p.estado, 'FALLIDA');
  assert.match(p.detalle, /No se sabe si el cambio llegó/);
  await aprobar(p);
  p = await repos.acciones.obtener(responsable.id);
  assert.deepEqual([p.estado, llamadas], ['APLICADA', 1]);

  conector.aplicarAccion = async () => { throw Object.assign(new Error('sin permiso'), { status: 401 }); };
  await aprobar(fecha);
  assert.equal((await repos.acciones.obtener(fecha.id)).detalle, 'sin permiso');
});

test('un cambio interrumpido por un reinicio queda por revisar', async () => {
  const { repos, fecha } = await preparar();
  await repos.acciones.transicion(fecha.id, { desde: ['PENDIENTE'], a: 'EJECUTANDO', evento: 'APROBADA', usuario: PM });
  assert.equal(await repos.acciones.recuperarInterrumpidas(), 0, 'aún puede estar aplicándose');
  assert.equal(await repos.acciones.recuperarInterrumpidas(0), 1);
  assert.equal((await repos.acciones.obtener(fecha.id)).estado, 'FALLIDA');
});

test('el historial no se puede modificar ni borrar', async () => {
  const { db } = await preparar();
  for (const sql of ["UPDATE historial SET evento = 'X'", 'DELETE FROM historial', 'TRUNCATE historial']) {
    await assert.rejects(db.consultar(sql), /no se puede modificar ni borrar/, sql);
  }
});

test('solo decide el gestor del proyecto o un administrador', () => {
  assert.equal(puedeGestionar(PM, 'PM@Example.com'), true);
  assert.equal(puedeGestionar(PM, 'otra@example.com'), false);
  assert.equal(puedeGestionar({ email: 'x@example.com', esAdmin: true }, 'otra@example.com'), true);
});
