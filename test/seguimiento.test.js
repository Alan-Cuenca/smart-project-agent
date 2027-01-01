import test from 'node:test';
import assert from 'node:assert/strict';
import { crearApp } from '../src/app.js';
import { ConectorTrello } from '../src/connectors/trello.js';
import { calcularCronograma } from '../src/core/cronograma.js';
import { PlanSchema } from '../src/core/plan.js';
import { planDesdePlantilla } from '../src/core/plantillas.js';
import { calcularSeguimiento, describirSeguimiento } from '../src/core/seguimiento.js';
import { iniciarTablero } from '../src/workflows/crearTablero.js';
import { iniciarReplan, prepararSeguimiento } from '../src/workflows/seguimiento.js';
import { guardarUsuario } from '../usuario.js';
import { nuevosRepos } from './base.js';
import { trelloFalso } from './trelloFalso.js';

console.log = () => {};
console.error = () => {};
const usuario = { email: 'pm@example.com' };
const esperar = async () => {};
// 2027-01-04 es lunes.
const el = (dia) => new Date(`${dia}T15:00:00Z`);

const tarea = (clave, dias, extra = {}) => ({ clave, nombre: clave.toUpperCase(), fase: 'f', dias, responsables: [], dependeDe: [], ...extra });
const planCon = (tareas, extra = {}) => PlanSchema.parse({
  nombre: 'P', inicio: '2027-01-04', fases: [{ clave: 'f', nombre: 'F' }],
  equipo: [{ clave: 'ana', nombre: 'Ana' }, { clave: 'luis', nombre: 'Luis', dedicacion: 50 }], tareas, ...extra,
});
/** Tablero recién creado a partir del plan. `cambios`: por clave; null quita la tarjeta. */
const tableroDe = (plan, cambios = {}, { entrega = plan.entrega } = {}) => {
  const fechas = new Map(calcularCronograma(plan).tareas.map((t) => [t.clave, t]));
  return {
    zona: 'UTC', entrega: entrega && { dia: entrega },
    tareas: plan.tareas.filter((t) => cambios[t.clave] !== null).map((t) => ({
      id: `id-${t.clave}`, nombre: t.nombre, estado: 'pendiente', url: null, completadaEn: null, responsables: [],
      fechaInicio: `${fechas.get(t.clave).inicio}T09:00:00Z`, fechaLimite: `${fechas.get(t.clave).fin}T23:59:00Z`, ...cambios[t.clave],
    })),
  };
};
const registroDe = (plan, usuarios = {}) => ({ plan, creacion: { usuarios, tareas: Object.fromEntries(plan.tareas.map((t) => [t.clave, `id-${t.clave}`])) } });
const seguir = (plan, hoy, cambios, { dias, usuarios, ...extra } = {}) => calcularSeguimiento({
  registro: registroDe(plan, usuarios), snapshot: tableroDe(plan, cambios, extra), dias, ahora: el(hoy),
});
const movidas = (s) => Object.fromEntries(s.tareas.filter((t) => t.propuesta).map((t) => [t.clave, [t.propuesta.inicio, t.propuesta.fin]]));
const hecha = (dia) => ({ estado: 'hecho', completadaEn: `${dia}T12:00:00Z` });

test('si todo va según el plan no propone nada', () => {
  const plan = planCon([tarea('a', 3), tarea('b', 2, { dependeDe: ['a'] })], { entrega: '2027-01-15' });
  for (const [hoy, cambios] of [['2026-12-28', {}], ['2027-01-04', {}], ['2027-01-06', {}], ['2027-01-07', { a: hecha('2027-01-06') }]]) {
    const s = seguir(plan, hoy, cambios);
    assert.deepEqual([movidas(s), s.resumen.desvio, s.resumen.fin], [{}, 0, '2027-01-08'], hoy);
  }
});

test('un retraso arrastra solo lo que depende de él y salta los días libres', () => {
  const plan = planCon([tarea('a', 4), tarea('b', 2, { dependeDe: ['a'] }), tarea('c', 1)], { festivos: ['2027-01-12'] });
  // «a» debía terminar el jueves 7. El viernes sigue abierta: se supone que falta la mitad, dos días.
  const s = seguir(plan, '2027-01-08', { c: hecha('2027-01-04') });
  assert.deepEqual(movidas(s), { a: ['2027-01-04', '2027-01-11'], b: ['2027-01-13', '2027-01-14'] });
  const a = s.tareas.find((t) => t.clave === 'a');
  assert.deepEqual([a.estado, a.faltan, a.supuesto, a.desvio], ['atrasada', 2, true, 4]);
  assert.deepEqual([s.resumen.hechas, s.resumen.total, s.resumen.previstas], [1, 3, 2]);
  const corto = seguir(plan, '2027-01-08', { c: hecha('2027-01-04') }, { dias: { a: 1, b: 9 } });
  assert.deepEqual(movidas(corto), { a: ['2027-01-04', '2027-01-08'], b: ['2027-01-11', '2027-01-13'] }, 'b espera a otra: no se puede fijar lo que le falta');
});

test('adelantarse no adelanta fechas, y un cambio hecho a mano se respeta', () => {
  const plan = planCon([tarea('a', 5), tarea('b', 2, { dependeDe: ['a'] })]);
  assert.deepEqual(movidas(seguir(plan, '2027-01-06', { a: hecha('2027-01-05') })), {});
  const s = seguir(plan, '2027-01-06', { b: { fechaInicio: '2027-01-20T09:00:00Z', fechaLimite: '2027-01-22T20:00:00Z' } });
  assert.deepEqual([movidas(s), s.resumen.fin, s.resumen.desvio], [{}, '2027-01-22', 10]);
});

test('una tarjeta quitada no cuenta, pero no rompe la cadena de espera', () => {
  const plan = planCon([tarea('a', 2), tarea('b', 2, { dependeDe: ['a'] }), tarea('c', 1, { dependeDe: ['b'] })]);
  const s = seguir(plan, '2027-01-08', { b: null }, { dias: { a: 3 } });
  assert.deepEqual(movidas(s), { a: ['2027-01-04', '2027-01-12'], c: ['2027-01-13', '2027-01-13'] });
  assert.deepEqual([s.resumen.total, s.resumen.quitadas], [2, 1]);
});

test('las personas son las del tablero; quien no tiene cuenta sigue con lo del plan', () => {
  const plan = planCon([tarea('a', 2, { responsables: ['ana'] }), tarea('b', 2, { responsables: ['luis'] })]);
  const ana = { id: 'm1', nombre: 'Ana T.', usuario: 'Ana_T' };
  const nuevo = { id: 'm9', nombre: 'Nuevo', usuario: 'nuevo' };
  const s = seguir(plan, '2027-01-11', { a: { responsables: [ana] }, b: { responsables: [ana, nuevo] } }, { usuarios: { ana: 'ana_t' }, dias: { a: 2, b: 3 } });
  assert.deepEqual(s.tareas.map((t) => t.responsables), [['Ana'], ['Luis', 'Ana', 'Nuevo']]);
  const fines = s.tareas.map((t) => t.propuesta.fin).sort();
  assert.deepEqual(fines.at(-1), '2027-01-15', 'Ana no hace las dos a la vez: dos días más tres');
});

test('avisa si no cabe en la entrega, y lo resume en una frase', () => {
  const plan = planCon([tarea('a', 5)], { entrega: '2027-01-08' });
  const { resumen } = seguir(plan, '2027-01-11', {}, { dias: { a: 2 } });
  assert.deepEqual([resumen.fin, resumen.diasFueraDePlazo], ['2027-01-12', 4]);
  assert.match(describirSeguimiento(resumen), /terminaría el 12 ene 2027, 4 días después de lo previsto.*una tarea/);
  const final = seguir(plan, '2027-01-11', { a: hecha('2027-01-07') }).resumen;
  assert.deepEqual([final.fin, final.desvio, final.hechas], ['2027-01-07', -1, 1]);
  assert.equal(describirSeguimiento(seguir(plan, '2027-01-11', { a: null }).resumen), null);
});

test('tras aplicar la propuesta no queda nada que mover, en planes y retrasos cualesquiera', () => {
  let semilla = 7;
  const azar = (n) => { semilla = (semilla * 48271) % 2147483647; return semilla % n; };
  let conCambios = 0;
  for (let caso = 0; caso < 400; caso++) {
    const claves = Array.from({ length: 2 + azar(7) }, (_, i) => `t${i}`);
    const plan = planCon(claves.map((c, i) => tarea(c, 1 + azar(6), {
      fase: azar(2) ? 'f' : 'g', responsables: [[], ['ana'], ['luis'], ['ana', 'luis']][azar(4)],
      dependeDe: [],
      ...(azar(5) === 0 && { noAntesDe: `2027-01-${10 + azar(15)}` }),
      ...(i > 0 && azar(2) && { dependeDe: [`t${azar(i)}`] }),
    })), { fases: [{ clave: 'f', nombre: 'F' }, { clave: 'g', nombre: 'G' }], festivos: ['2027-01-06'] });
    const cambios = Object.fromEntries(claves.filter(() => azar(3) === 0).map((c) => [c, hecha('2027-01-05')]));
    const hoy = `2027-01-${String(4 + azar(25)).padStart(2, '0')}`;
    const snapshot = tableroDe(plan, cambios);
    const calcular = () => calcularSeguimiento({ registro: registroDe(plan), snapshot, ahora: el(hoy) });
    const s = calcular();
    for (const t of s.tareas.filter((x) => x.propuesta)) {
      assert.ok(t.propuesta.fin >= hoy && t.propuesta.inicio <= t.propuesta.fin);
      assert.ok(!t.actual.fin || t.propuesta.fin > t.actual.fin);
      Object.assign(snapshot.tareas.find((x) => x.id === `id-${t.clave}`), { fechaInicio: `${t.propuesta.inicio}T09:00:00Z`, fechaLimite: `${t.propuesta.fin}T23:59:00Z` });
      conCambios++;
    }
    const despues = calcular();
    assert.deepEqual(movidas(despues), {}, `caso ${caso}, ${hoy}: ${JSON.stringify(plan.tareas.map(({ clave, dias, dependeDe, responsables, fase }) => ({ clave, dias, dependeDe, responsables, fase })))}`);
    assert.equal(despues.resumen.fin, s.resumen.fin);
  }
  assert.ok(conCambios > 300);
});

/** Proyecto creado de verdad en el Trello de mentira, con la primera tarea sin terminar a tiempo. */
async function proyectoReal(cortar) {
  const repos = await nuevosRepos();
  const falso = trelloFalso(cortar);
  const plan = planDesdePlantilla('software', {
    nombre: 'Tienda', descripcion: 'Vender', inicio: '2027-01-04', entrega: '2027-03-31', equipo: [{ clave: 'ana', nombre: 'Ana' }],
  });
  plan.tareas.forEach((t) => { t.responsables = ['ana']; });
  const { id } = await repos.planes.crear({ plan, emailGestor: usuario.email });
  const registro = await repos.planes.aprobar(id, { version: 1, usuario });
  await (await iniciarTablero(repos, registro, { tipo: 'trello', usuarios: { ana: 'ana_t' }, zona: 'America/Guayaquil', programar: false }, falso.crear)).fin;
  const proyecto = await repos.proyectos.obtener((await repos.planes.obtener(id)).proyectoId);
  const conector = new ConectorTrello(proyecto.fuente.config, { apiKey: 'k', token: 's', cliente: falso.cliente });
  return { repos, falso, proyecto, conector, recargar: () => repos.proyectos.obtener(proyecto.id) };
}

test('aplica las fechas revisadas en Trello; si se corta, al repetir se termina lo que falta', async () => {
  let roto = false;
  const { repos, falso, proyecto, conector } = await proyectoReal((n, { method, url }) => (roto && method === 'put' && url.startsWith('/cards') ? 'antes' : null));
  const o = { conector, ahora: el('2027-01-20'), esperar, usuario };
  const s = await prepararSeguimiento(repos, proyecto, o);
  assert.ok(s.cambios.length > 10 && s.resumen.desvio > 0);
  await assert.rejects(iniciarReplan(repos, proyecto, { ...o, revision: 'otra' }), /cambió mientras/);

  const intactas = structuredClone(falso.t.tarjetas);
  roto = true;
  await (await iniciarReplan(repos, proyecto, { ...o, revision: s.revision })).fin;
  let [ultimo] = await repos.replanes.listar(proyecto.id);
  assert.deepEqual([ultimo.estado, ultimo.hechos], ['INCOMPLETO', 0]);
  assert.match(ultimo.error, /y otras/);
  assert.deepEqual(falso.t.tarjetas, intactas);

  roto = false;
  const dos = await Promise.allSettled([1, 2].map(() => iniciarReplan(repos, proyecto, { ...o, revision: s.revision })));
  assert.equal(dos.filter((r) => r.status === 'fulfilled').length, 1, 'dos clics, un solo cambio');
  await dos.find((r) => r.status === 'fulfilled').value.fin;
  [ultimo] = await repos.replanes.listar(proyecto.id);
  assert.deepEqual([ultimo.estado, ultimo.hechos, ultimo.usuario], ['COMPLETADO', s.cambios.length, usuario.email]);
  const primera = falso.t.tarjetas.find((c) => c.id === s.cambios[0].tareaId);
  assert.equal(primera.due, new Date(Date.parse(`${s.cambios[0].despues.fin}T23:59:00-05:00`)).toISOString());
  assert.deepEqual((await prepararSeguimiento(repos, proyecto, o)).cambios, []);
  assert.equal(falso.t.tarjetas.length, 17);
});

test('si no cabe, hay que aceptar mover la entrega, y se guarda con lo demás de los ajustes', async () => {
  const { repos, proyecto, conector, recargar } = await proyectoReal();
  const o = { conector, ahora: el('2027-03-30'), esperar, usuario };
  const s = await prepararSeguimiento(repos, proyecto, o);
  assert.ok(s.resumen.diasFueraDePlazo > 0);
  await assert.rejects(iniciarReplan(repos, proyecto, { ...o, revision: s.revision }), /después de la entrega/);
  await (await iniciarReplan(repos, proyecto, { ...o, revision: s.revision, moverEntrega: true })).fin;
  const { ajustes } = await recargar();
  assert.deepEqual(ajustes, { ...proyecto.ajustes, entrega: s.resumen.fin });
  const [r] = await repos.replanes.listar(proyecto.id);
  assert.deepEqual([r.entregaAntes, r.entrega], ['2027-03-31', s.resumen.fin]);
});

test('todos ven el seguimiento, pero solo el gestor mueve fechas y nunca en simulación', async (t) => {
  const antes = process.env.MODO_SIMULACION;
  delete process.env.MODO_SIMULACION;
  t.after(() => { if (antes === undefined) delete process.env.MODO_SIMULACION; else process.env.MODO_SIMULACION = antes; });
  const { repos, falso, proyecto, conector } = await proyectoReal();
  // La fecha real es anterior al plan: se atrasa a mano una tarjeta para que haya algo que mover.
  Object.assign(falso.t.tarjetas[0], { start: '2026-01-05T14:00:00.000Z', due: '2026-01-08T04:59:00.000Z' });
  const ajeno = await repos.proyectos.crear({ nombre: 'Sin plan', emailGestor: usuario.email, fuente: { tipo: 'demo', config: {} } });
  const servidor = await new Promise((ok) => { const s = crearApp(repos, { conectorDelPlan: () => conector }).listen(0, '127.0.0.1', () => ok(s)); });
  t.after(() => servidor.close());
  const galletas = {};
  const pedir = async (ruta, { method = 'GET', cuerpo, como = 'pm' } = {}) => {
    const r = await fetch(`http://127.0.0.1:${servidor.address().port}/api${ruta}`, { method, headers: { cookie: galletas[como] ?? '', 'content-type': 'application/json' }, body: cuerpo && JSON.stringify(cuerpo) });
    return { estado: r.status, json: await r.json().catch(() => null), galleta: r.headers.get('set-cookie') };
  };
  for (const quien of ['admin', 'pm', 'otra']) {
    await guardarUsuario(repos, { email: `${quien}@example.com`, clave: 'clave de prueba' });
    galletas[quien] = (await pedir('/sesion', { method: 'POST', cuerpo: { email: `${quien}@example.com`, clave: 'clave de prueba' } })).galleta.split(';')[0];
  }
  const ruta = `/proyectos/${proyecto.id}/seguimiento`;
  assert.equal((await pedir(`/proyectos/${ajeno.id}/seguimiento`)).estado, 404);
  assert.deepEqual([(await pedir(`/proyectos/${ajeno.id}`)).json.tienePlan, (await pedir(`/proyectos/${proyecto.id}`)).json.tienePlan], [false, true]);
  assert.equal((await pedir(ruta, { como: 'otra' })).estado, 200);
  const [{ clave }] = (await pedir(ruta)).json.tareas.filter((x) => x.estado === 'atrasada');
  const post = (extra, cuerpo, como) => pedir(ruta + extra, { method: 'POST', cuerpo, como });
  assert.equal((await post('', { dias: {} }, 'otra')).estado, 403);
  assert.equal((await post('', { dias: { [clave]: 0 } })).estado, 400);
  const { json } = await post('', { dias: { [clave]: 3 } });
  assert.equal(json.tareas.find((x) => x.clave === clave).faltan, 3);
  const cuerpo = { dias: { [clave]: 3 }, revision: json.revision };
  assert.equal((await post('/aplicacion', cuerpo, 'otra')).estado, 403);
  process.env.MODO_SIMULACION = 'si';
  assert.match((await post('/aplicacion', cuerpo)).json.error, /simulación/);
  delete process.env.MODO_SIMULACION;
  assert.equal((await post('/aplicacion', { ...cuerpo, dias: {} })).estado, 409, 'otros días son otra propuesta');
  assert.equal((await post('/aplicacion', cuerpo)).estado, 202);
  let visto;
  for (let i = 0; i < 200 && visto?.replanes[0]?.estado !== 'COMPLETADO'; i++) visto = (await pedir(ruta)).json;
  assert.deepEqual([visto.cambios, visto.replanes[0].usuario], [[], usuario.email]);
  assert.equal((await pedir(ruta, { como: 'otra' })).json.replanes[0].usuario, null);
});
