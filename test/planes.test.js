import test from 'node:test';
import assert from 'node:assert/strict';
import { crearApp } from '../src/app.js';
import { aplicarCambios } from '../src/core/cambiosPlan.js';
import { guardarUsuario } from '../usuario.js';
import { nuevosRepos } from './base.js';

console.log = () => {};
const CLAVE = 'clave de prueba';
const repos = await nuevosRepos();
const recibidos = [];
const planificador = {
  generar: async (base) => { recibidos.push(base); return { plan: { ...base, descripcion: 'Del agente' }, comentario: 'Supuestos', avisos: [] }; },
  ajustar: async (plan, peticion) => {
    recibidos.push(peticion);
    return { plan: aplicarCambios(plan, { tareasEliminadas: ['casos'] }), comentario: 'Quitada', avisos: [] };
  },
};
Object.assign(planificador, {
  cuenta: async () => ({ usuario: 'gestor', nombre: 'Gestor' }),
  crearTablero: async (tipo, definicion, avance, guardar) => {
    await guardar({ ...avance, tableroId: 'abc', url: 'https://trello.com/b/abc', columnas: { analisis: 'c1' }, tareas: { casos: 't1' } });
    return { tipo, config: { tableroId: 'abc' } };
  },
});
const galletas = {};
let servidor;
let base;
const pedir = async (ruta, { method = 'GET', cuerpo, como = 'ana' } = {}) => {
  const r = await fetch(`${base}/api${ruta}`, {
    method, headers: { cookie: galletas[como] ?? '', 'content-type': 'application/json' }, body: cuerpo && JSON.stringify(cuerpo),
  });
  return { estado: r.status, json: await r.json().catch(() => null), galleta: r.headers.get('set-cookie') };
};
const datos = { nombre: 'Tienda', descripcion: 'Vender en línea', inicio: '2027-01-04', plantilla: 'software' };
const crear = async (extra) => (await pedir('/planes', { method: 'POST', cuerpo: { ...datos, ...extra } })).json;

test.before(async () => {
  await new Promise((ok) => { servidor = crearApp(repos, { planificador }).listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${servidor.address().port}`;
  for (const quien of ['admin', 'ana', 'luis']) {
    await guardarUsuario(repos, { email: `${quien}@example.com`, clave: CLAVE });
    galletas[quien] = (await pedir('/sesion', { method: 'POST', cuerpo: { email: `${quien}@example.com`, clave: CLAVE } })).galleta.split(';')[0];
  }
});
test.after(() => servidor.close());

test('crea un plan con la plantilla o con el agente', async () => {
  const simple = await crear();
  assert.deepEqual([simple.plan.tareas.length, simple.version, simple.aprobadoEn, recibidos.length], [17, 1, null, 0]);
  const conAgente = await crear({ conAgente: true });
  assert.deepEqual([conAgente.plan.descripcion, conAgente.comentario], ['Del agente', 'Supuestos']);
});

test('los datos mal escritos no llegan al agente', async () => {
  const antes = recibidos.length;
  for (const mal of [{ descripcion: ' ' }, { entrega: '2026-01-01' }, { plantilla: 'otra' }, { nombre: '' }]) {
    const { estado } = await pedir('/planes', { method: 'POST', cuerpo: { ...datos, conAgente: true, ...mal } });
    assert.equal(estado, 400, JSON.stringify(mal));
  }
  assert.equal(recibidos.length, antes);
});

test('solo quien lo gestiona y los administradores ven un plan', async () => {
  const { id, plan, version } = await crear();
  const rutas = [[''], ['', { method: 'PUT', cuerpo: { plan, version } }], ['', { method: 'DELETE' }],
    ['/ajustes', { method: 'POST', cuerpo: { plan, peticion: 'x' } }], ['/aprobacion', { method: 'POST', cuerpo: { version } }]];
  for (const [ruta, opciones] of rutas) {
    assert.equal((await pedir(`/planes/${id}${ruta}`, { ...opciones, como: 'luis' })).estado, 404);
    assert.equal((await pedir(`/planes/${id}${ruta}`, { ...opciones, como: 'nadie' })).estado, 401);
  }
  const ids = async (como) => (await pedir('/planes', { como })).json.planes.map((p) => p.id);
  assert.deepEqual([(await ids('ana')).includes(id), (await ids('admin')).includes(id), (await ids('luis')).includes(id)], [true, true, false]);
});

test('guardar no pisa los cambios de otra persona y retira la aprobación', async () => {
  const { id, plan } = await crear();
  const guardar = (nombre, version) => pedir(`/planes/${id}`, { method: 'PUT', cuerpo: { plan: { ...plan, nombre }, version } });
  const aprobar = (version) => pedir(`/planes/${id}/aprobacion`, { method: 'POST', cuerpo: { version } });

  assert.equal((await guardar('Uno', 1)).json.version, 2);
  const tarde = await guardar('Dos', 1);
  assert.deepEqual([tarde.estado, tarde.json.actual.plan.nombre], [409, 'Uno']);
  assert.equal((await aprobar(1)).estado, 409);

  const aprobado = (await aprobar(2)).json;
  assert.equal(aprobado.aprobadoPor, 'ana@example.com');
  assert.equal((await aprobar(2)).json.aprobadoEn, aprobado.aprobadoEn);
  assert.equal((await guardar('Tres', 2)).json.aprobadoEn, null);
});

test('no se aprueba un plan sin tareas', async () => {
  const { id } = await crear({ plantilla: 'vacia' });
  assert.equal((await pedir(`/planes/${id}/aprobacion`, { method: 'POST', cuerpo: { version: 1 } })).estado, 400);
});

test('un ajuste se propone sobre lo que hay en pantalla y no se guarda', async () => {
  const { id, plan } = await crear();
  const { json } = await pedir(`/planes/${id}/ajustes`, { method: 'POST', cuerpo: { plan: { ...plan, nombre: 'Sin guardar' }, peticion: 'Quita los casos' } });
  assert.equal(json.plan.nombre, 'Sin guardar');
  assert.deepEqual(json.cambios.map((c) => [c.tipo, c.clave]), [['ELIMINADO', 'casos'], ['CAMBIADO', 'ejecutar-pruebas']]);
  assert.equal((await pedir(`/planes/${id}`)).json.plan.nombre, 'Tienda');
});

test('un plan grande se puede guardar', async () => {
  const { id, plan } = await crear();
  const tareas = Array.from({ length: 200 }, (_, i) => ({ ...plan.tareas[0], clave: `t-${i}`, descripcion: 'x'.repeat(2000), dependeDe: [] }));
  assert.equal((await pedir(`/planes/${id}`, { method: 'PUT', cuerpo: { plan: { ...plan, tareas }, version: 1 } })).estado, 200);
});

test('solo un administrador crea el tablero, de un plan aprobado y fuera de la simulación', async (t) => {
  const antes = { ...process.env };
  t.after(() => { process.env = antes; });
  Object.assign(process.env, { TRELLO_API_KEY: 'k', TRELLO_TOKEN: 't' });
  delete process.env.MODO_SIMULACION;
  delete process.env.TRELLO_DRY_RUN;
  const { id, plan } = await crear();
  const ruta = `/planes/${id}/tablero`;
  const lanzar = (como = 'admin', extra = {}) => pedir(ruta, { method: 'POST', como, cuerpo: { tipo: 'trello', version: 1, zona: 'UTC', ...extra } });
  assert.equal((await lanzar('ana')).estado, 403);
  assert.equal((await pedir(ruta)).estado, 403);
  assert.match((await lanzar()).json.error, /Aprueba el plan/);
  await pedir(`/planes/${id}/aprobacion`, { method: 'POST', cuerpo: { version: 1 } });
  assert.equal((await pedir(ruta, { como: 'admin' })).json.cuenta.usuario, 'gestor');
  for (const mal of [{ tipo: 'jira' }, { zona: 'Marte' }, { usuarios: { ana: 'a/b' } }]) assert.equal((await lanzar('admin', mal)).estado, 400);
  process.env.MODO_SIMULACION = 'si';
  assert.match((await lanzar()).json.error, /simulación/);
  delete process.env.MODO_SIMULACION;
  assert.equal((await lanzar('admin', { desdeCero: true })).estado, 409);

  assert.equal((await lanzar()).estado, 202);
  let visto;
  for (let i = 0; i < 100 && visto?.tablero?.estado !== 'CREADO'; i++) visto = (await pedir(`/planes/${id}`)).json;
  assert.deepEqual([visto.tablero.url, visto.editable, visto.creacion], ['https://trello.com/b/abc', false, undefined]);
  assert.ok(visto.proyectoId);
  const guardar = await pedir(`/planes/${id}`, { method: 'PUT', cuerpo: { plan, version: 1 } });
  assert.deepEqual([guardar.estado, guardar.json.actual], [409, undefined]);
  assert.equal((await lanzar()).estado, 409);
});
