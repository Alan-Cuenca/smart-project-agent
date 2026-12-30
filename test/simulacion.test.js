import test from 'node:test';
import assert from 'node:assert/strict';
import { AjustesSchema } from '../src/core/ajustes.js';
import { aprobarAccion } from '../src/core/decisiones.js';
import { simulacionGlobal } from '../src/core/simulacion.js';
import { ConectorDemo, crearTareasDemo } from '../src/connectors/demo.js';
import { auditarProyecto } from '../src/workflows/index.js';
import { nuevosRepos } from './base.js';

console.log = () => {};
const PM = { email: 'pm@example.com', esAdmin: false };
const conEntorno = (t, valores) => {
  const antes = Object.fromEntries(Object.keys(valores).map((v) => [v, process.env[v]]));
  Object.assign(process.env, valores);
  t.after(() => Object.entries(antes).forEach(([v, x]) => { if (x === undefined) delete process.env[v]; else process.env[v] = x; }));
};

/** Auditoría sobre un conector que cuenta sus escrituras; vale por cualquiera, porque todos comparten la interfaz. */
async function preparar(ajustes = {}) {
  const repos = await nuevosRepos();
  const proyecto = await repos.proyectos.crear({
    nombre: 'P', emailGestor: PM.email, fuente: { tipo: 'demo', config: {} }, ajustes: AjustesSchema.parse(ajustes),
  });
  const conector = new ConectorDemo({}, { tareas: crearTareasDemo() });
  let escrituras = 0;
  const aplicar = conector.aplicarAccion.bind(conector);
  conector.aplicarAccion = async (accion) => { escrituras++; await aplicar(accion); };
  const { acciones } = await auditarProyecto(repos, proyecto, { conector });
  const aprobar = async (a, opciones) => {
    await aprobarAccion(repos, a, PM, { conector, ...opciones });
    return repos.acciones.obtener(a.id);
  };
  return { repos, proyecto, conector, aplicar, acciones, aprobar, escrituras: () => escrituras };
}

test('en simulación todas las acciones se comprueban y ninguna se envía', async () => {
  const { repos, conector, acciones, aprobar, escrituras } = await preparar({ simulacion: true });
  const antes = await conector.obtenerDatos();
  assert.deepEqual(acciones.map((a) => a.accion.tipo).sort(), ['CAMBIAR_FECHA', 'COMENTAR', 'REASIGNAR']);
  for (const a of acciones) assert.equal((await aprobar(a)).estado, 'SIMULADA');
  assert.equal(escrituras(), 0);
  assert.deepEqual(await conector.obtenerDatos(), antes);
  assert.deepEqual((await repos.historial.deAccion(acciones[0].id)).map((h) => h.evento), ['PROPUESTA', 'APROBADA', 'SIMULADA']);
  assert.equal(await aprobarAccion(repos, acciones[0], PM, { conector }), false, 'ya está resuelta');
});

test('la simulación detecta los cambios que ya no son válidos', async () => {
  const { aplicar, acciones, aprobar } = await preparar({ simulacion: true });
  const responsable = acciones.find((a) => a.accion.tipo === 'REASIGNAR');
  await aplicar({ tipo: 'REASIGNAR', tareaId: responsable.accion.tareaId, responsablesIds: ['p1'] });
  assert.equal((await aprobar(responsable)).estado, 'OBSOLETA');
});

test('quien aprobó viendo «simulación» no modifica nada aunque se desactive entretanto', async () => {
  const { acciones, aprobar, escrituras } = await preparar();
  assert.equal((await aprobar(acciones[0], { simular: true })).estado, 'SIMULADA');
  assert.equal(escrituras(), 0);
  assert.equal((await aprobar(acciones[1])).estado, 'APLICADA');
  assert.equal(escrituras(), 1);
});

test('la simulación del servidor manda sobre la del proyecto', async (t) => {
  conEntorno(t, { MODO_SIMULACION: 'true' });
  const { acciones, aprobar, escrituras } = await preparar({ simulacion: false });
  assert.equal((await aprobar(acciones[0])).estado, 'SIMULADA');
  assert.equal(escrituras(), 0);
});

test('ante un valor dudoso se simula', (t) => {
  conEntorno(t, { MODO_SIMULACION: '', TRELLO_DRY_RUN: '' });
  const con = (valor) => { process.env.MODO_SIMULACION = valor; return simulacionGlobal(); };
  assert.deepEqual(['', 'false', ' No ', '0'].map(con), [false, false, false, false]);
  assert.deepEqual(['true', 'TRUE', '1', 'sí', 'ture'].map(con), [true, true, true, true, true]);
  con('false');
  process.env.TRELLO_DRY_RUN = 'true';
  assert.equal(simulacionGlobal(), true, 'respeta el nombre anterior');
});
