import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { abrirBaseDatos, crearRepositorios } from '../src/db/index.js';
import { aprobarAccion, puedeGestionar } from '../src/core/decisiones.js';
import { ConectorDemo, crearTareasDemo } from '../src/connectors/demo.js';
import { auditarProyecto } from '../src/workflows/index.js';

console.log = () => {};
const PM = { email: 'pm@example.com', esAdmin: false };

/** Proyecto auditado sobre un tablero en memoria que se puede manipular. */
async function preparar() {
  const db = abrirBaseDatos(':memory:');
  const repos = crearRepositorios(db);
  const proyecto = repos.proyectos.crear({ nombre: 'P', emailGestor: PM.email, fuente: { tipo: 'demo', config: {} } });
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
  assert.equal(repos.acciones.obtener(responsable.id).estado, 'APLICADA');
  assert.deepEqual(repos.historial.deAccion(responsable.id).map((h) => [h.evento, h.usuario]),
    [['PROPUESTA', null], ['APROBADA', PM.email], ['APLICADA', null]]);
  assert.equal(repos.historial.deProyecto(proyecto.id)[0].tarea, 'Documentar despliegue');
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
  const { estado, detalle } = repos.acciones.obtener(responsable.id);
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
  let p = repos.acciones.obtener(responsable.id);
  assert.equal(p.estado, 'FALLIDA');
  assert.match(p.detalle, /No se sabe si el cambio llegó/);
  await aprobar(p);
  p = repos.acciones.obtener(responsable.id);
  assert.deepEqual([p.estado, llamadas], ['APLICADA', 1]);

  conector.aplicarAccion = async () => { throw Object.assign(new Error('sin permiso'), { status: 401 }); };
  await aprobar(fecha);
  assert.equal(repos.acciones.obtener(fecha.id).detalle, 'sin permiso');
});

test('un cambio interrumpido por un reinicio queda por revisar', async () => {
  const { repos, fecha } = await preparar();
  repos.acciones.transicion(fecha.id, { desde: ['PENDIENTE'], a: 'EJECUTANDO', evento: 'APROBADA', usuario: PM });
  assert.equal(repos.acciones.recuperarInterrumpidas(), 1);
  assert.equal(repos.acciones.obtener(fecha.id).estado, 'FALLIDA');
});

test('el historial no se puede modificar ni borrar', async () => {
  const { db } = await preparar();
  assert.throws(() => db.exec("UPDATE historial SET evento = 'X'"), /no se puede modificar/);
  assert.throws(() => db.exec('DELETE FROM historial'), /no se puede borrar/);
});

test('solo decide el gestor del proyecto o un administrador', () => {
  assert.equal(puedeGestionar(PM, 'PM@Example.com'), true);
  assert.equal(puedeGestionar(PM, 'otra@example.com'), false);
  assert.equal(puedeGestionar({ email: 'x@example.com', esAdmin: true }, 'otra@example.com'), true);
});

test('una base de la fase 1 se actualiza sin perder datos', (t) => {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'agente-'));
  t.after(() => fs.rmSync(carpeta, { recursive: true }));
  const ruta = path.join(carpeta, 'v1.db');
  const v1 = new DatabaseSync(ruta);
  v1.exec(`
    CREATE TABLE proyectos (id TEXT PRIMARY KEY, nombre TEXT NOT NULL, email_gestor TEXT NOT NULL, repositorio_url TEXT,
      fuente_tipo TEXT NOT NULL, fuente_config TEXT NOT NULL, mapa_estados TEXT NOT NULL DEFAULT '{}', creado_en TEXT NOT NULL) STRICT;
    CREATE TABLE auditorias (id TEXT PRIMARY KEY, proyecto_id TEXT NOT NULL REFERENCES proyectos(id), estado TEXT NOT NULL,
      inicio TEXT NOT NULL, fin TEXT, snapshot TEXT, dictamen TEXT, error TEXT) STRICT;
    CREATE TABLE acciones (id TEXT PRIMARY KEY, proyecto_id TEXT NOT NULL REFERENCES proyectos(id),
      auditoria_id TEXT NOT NULL REFERENCES auditorias(id), codigo TEXT NOT NULL, tarea_nombre TEXT NOT NULL, accion TEXT NOT NULL,
      cambio TEXT NOT NULL, problema TEXT NOT NULL, recomendacion TEXT NOT NULL, justificacion TEXT NOT NULL, impacto TEXT NOT NULL,
      estado TEXT NOT NULL DEFAULT 'PENDIENTE', creado_en TEXT NOT NULL, resuelto_en TEXT) STRICT;
    INSERT INTO proyectos VALUES ('p', 'Viejo', 'a@example.com', NULL, 'demo', '{}', '{}', '2026-01-01');
    INSERT INTO auditorias VALUES ('a', 'p', 'COMPLETADA', '2026-01-01', NULL, NULL, NULL, NULL);
    INSERT INTO acciones VALUES ('x', 'p', 'a', 'S1', 'T', '{}', 'c', 'pr', 'r', 'j', 'BAJO', 'APROBADA', '2026-01-01', '2026-01-02');
    INSERT INTO acciones VALUES ('y', 'p', 'a', 'S2', 'T', '{}', 'c', 'pr', 'r', 'j', 'BAJO', 'RECHAZADA', '2026-01-01', '2026-01-02');
    PRAGMA user_version = 1;`);
  v1.close();
  const db = abrirBaseDatos(ruta);
  const repos = crearRepositorios(db);
  assert.equal(repos.proyectos.listar()[0].nombre, 'Viejo');
  assert.deepEqual([repos.acciones.obtener('x').estado, repos.acciones.obtener('y').estado], ['OBSOLETA', 'RECHAZADA']);
  assert.equal(repos.acciones.obtener('x').problema, 'pr');
  db.close();
});
