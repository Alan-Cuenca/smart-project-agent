import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularCronograma } from '../src/core/cronograma.js';
import { PlanSchema } from '../src/core/plan.js';
import { listarPlantillas, planDesdePlantilla } from '../src/core/plantillas.js';
import { nuevosRepos } from './base.js';

// 2027-01-04 es lunes.
const base = { nombre: 'Tienda', inicio: '2027-01-04', fases: [{ clave: 'f', nombre: 'Fase' }] };
const tarea = (clave, dias, extra = {}) => ({ clave, nombre: clave.toUpperCase(), fase: 'f', dias, ...extra });
const calcular = (extra) => {
  const c = calcularCronograma(PlanSchema.parse({ ...base, ...extra }));
  return { ...c, de: Object.fromEntries(c.tareas.map((t) => [t.clave, t])) };
};
const fechas = ({ inicio, fin }) => [inicio, fin];
const errores = (extra) => PlanSchema.safeParse({ ...base, ...extra }).error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`) ?? [];
const ana = { clave: 'ana', nombre: 'Ana' };
const luis = { clave: 'luis', nombre: 'Luis' };

test('las tareas esperan a las que necesitan y saltan fines de semana y festivos', () => {
  const { de, inicio, fin, diasLaborables } = calcular({
    festivos: ['2027-01-12'],
    tareas: [tarea('b', 3, { dependeDe: ['a'] }), tarea('a', 4), tarea('c', 1, { noAntesDe: '2027-01-09' })],
  });
  assert.deepEqual(fechas(de.a), ['2027-01-04', '2027-01-07']);
  // Viernes, lunes y, tras el festivo del martes, miércoles.
  assert.deepEqual(fechas(de.b), ['2027-01-08', '2027-01-13']);
  assert.deepEqual(fechas(de.c), ['2027-01-11', '2027-01-11'], 'el sábado pasa al lunes');
  assert.deepEqual([inicio, fin, diasLaborables], ['2027-01-04', '2027-01-13', 7]);
});

test('si el proyecto empieza en un día no laborable, se trabaja desde el siguiente', () => {
  assert.equal(calcular({ inicio: '2027-01-02', tareas: [tarea('a', 1)] }).inicio, '2027-01-04');
  assert.equal(calcular({ inicio: '2027-01-02', diasLaborables: [6], tareas: [tarea('a', 2)] }).fin, '2027-01-09');
});

test('una fase espera a las anteriores, aunque haya una vacía en medio', () => {
  const { de, fases } = calcular({
    fases: [{ clave: 'x', nombre: 'X' }, { clave: 'vacia', nombre: 'V', dependeDe: ['x'] },
      { clave: 'y', nombre: 'Y', dependeDe: ['vacia'] }, { clave: 'libre', nombre: 'L' }],
    tareas: [tarea('a', 2, { fase: 'x' }), tarea('b', 1, { fase: 'y' }), tarea('c', 1, { fase: 'libre' })],
  });
  assert.equal(de.b.inicio, '2027-01-06');
  assert.equal(de.c.inicio, '2027-01-04', 'sin dependencias se solapa');
  assert.deepEqual(fases[1], { clave: 'vacia', inicio: null, fin: null });
});

test('nadie hace dos tareas a la vez y la jornada parcial alarga las suyas', () => {
  const { de, equipo } = calcular({
    equipo: [ana, { ...luis, dedicacion: 50 }],
    tareas: [tarea('a', 2, { responsables: ['ana'] }), tarea('b', 2, { responsables: ['ana'] }), tarea('c', 2, { responsables: ['luis'] }),
      tarea('juntos', 1, { responsables: ['ana', 'luis'] })],
  });
  const dias = ['a', 'b', 'juntos'].map((c) => fechas(de[c])).sort();
  for (let i = 1; i < dias.length; i++) assert.ok(dias[i][0] > dias[i - 1][1], JSON.stringify(dias));
  assert.equal(de.c.diasLaborables, 4);
  assert.equal(de.juntos.diasLaborables, 2, 'manda quien menos tiempo tiene');
  assert.deepEqual(equipo.map((p) => [p.tareas, p.diasLaborables]), [[3, 6], [2, 6]]);
});

test('ante dos tareas para la misma persona va primero la que retrasa a otras', () => {
  const { de, fin } = calcular({
    equipo: [ana, luis],
    tareas: [tarea('suelta', 2, { responsables: ['ana'] }), tarea('clave', 2, { responsables: ['ana'] }),
      tarea('larga', 5, { responsables: ['luis'], dependeDe: ['clave'] })],
  });
  assert.equal(de.clave.inicio, '2027-01-04');
  assert.equal(fin, '2027-01-12');
  assert.deepEqual([de.clave.critica, de.larga.critica, de.suelta.critica], [true, true, false]);
  assert.equal(de.suelta.holgura, 3);
});

test('si no cabe en el plazo lo dice, sin recortar nada', () => {
  const tareas = [tarea('a', 4), tarea('b', 3, { dependeDe: ['a'] })];
  const corto = calcular({ entrega: '2027-01-08', tareas });
  assert.deepEqual([corto.cabe, corto.diasDeExceso, corto.margen, corto.fin], [false, 2, 0, '2027-01-12']);
  assert.deepEqual([corto.de.a.fueraDePlazo, corto.de.b.fueraDePlazo], [false, true]);
  const justo = calcular({ entrega: '2027-01-12', tareas });
  assert.deepEqual([justo.cabe, justo.margen], [true, 0]);
  // El domingo no añade tiempo respecto al viernes.
  assert.equal(calcular({ entrega: '2027-01-17', tareas }).margen, 3);
  assert.equal(calcular({ tareas }).margen, null);
});

test('un plan sin tareas no falla', () => {
  const vacio = calcular({ entrega: '2027-01-08' });
  assert.deepEqual([vacio.inicio, vacio.fin, vacio.diasLaborables, vacio.cabe, vacio.margen], [null, null, 0, true, 5]);
});

test('rechaza lo que no se puede planificar y explica dónde', () => {
  assert.deepEqual(errores({ entrega: '2027-01-01' }), ['entrega: es anterior al inicio']);
  assert.deepEqual(errores({ tareas: [tarea('a', 1), tarea('a', 1)] }), ['tareas.1.clave: «a» está repetida']);
  assert.deepEqual(errores({ tareas: [tarea('a', 1, { fase: 'z', dependeDe: ['n'], responsables: ['x'] })] }), [
    'tareas.0.fase: no existe la fase «z»', 'tareas.0.dependeDe: no existe la tarea «n»', 'tareas.0.responsables: no existe la persona «x»',
  ]);
  assert.match(errores({ equipo: [{ ...ana, asignable: false }], tareas: [tarea('a', 1, { responsables: ['ana'] })] })[0], /Ana no recibe tareas/);
  assert.equal(errores({ tareas: [tarea('a', 0)] }).length, 1);
  assert.equal(errores({ fases: [] }).length, 1);
});

test('detecta las dependencias circulares, también entre fases', () => {
  assert.deepEqual(errores({ tareas: [tarea('a', 1, { dependeDe: ['c'] }), tarea('b', 1, { dependeDe: ['a'] }), tarea('c', 1, { dependeDe: ['b'] })] }),
    ['tareas: se esperan unas a otras: A → B → C → A']);
  assert.match(errores({ tareas: [tarea('a', 1, { dependeDe: ['a'] })] })[0], /A → A/);
  const fases = [{ clave: 'x', nombre: 'Diseño' }, { clave: 'y', nombre: 'Pruebas', dependeDe: ['x'] }];
  assert.match(errores({ fases: [{ ...fases[0], dependeDe: ['y'] }, fases[1]] })[0], /^fases: se esperan/);
  // Una tarea de Diseño que necesita otra de Pruebas, cuando Pruebas espera a Diseño.
  assert.match(errores({ fases, tareas: [tarea('a', 1, { fase: 'x', dependeDe: ['b'] }), tarea('b', 1, { fase: 'y' })] })[0], /se esperan/);
});

test('las plantillas dan planes válidos y calculables', () => {
  assert.deepEqual(listarPlantillas().map((p) => p.id), ['software', 'prototipo', 'vacia']);
  for (const { id } of listarPlantillas()) {
    const c = calcularCronograma(planDesdePlantilla(id, { nombre: 'X', inicio: '2027-01-04' }));
    for (let i = 1; i < c.fases.length; i++) assert.ok(c.fases[i].inicio > c.fases[i - 1].fin, `${id}: ${JSON.stringify(c.fases)}`);
  }
  assert.throws(() => planDesdePlantilla('constructor', base), /No existe la plantilla/);
});

test('el plan más grande admitido se calcula enseguida', () => {
  const tareas = Array.from({ length: 200 }, (_, i) => tarea(`t${i}`, 60, { responsables: ['ana'], dependeDe: i ? [`t${i - 1}`] : [] }));
  const t = performance.now();
  assert.equal(calcular({ equipo: [{ ...ana, dedicacion: 10 }], tareas }).diasLaborables, 120_000);
  assert.ok(performance.now() - t < 5000, `tardó ${performance.now() - t} ms`);
});

test('guarda el plan y no pisa los cambios de otra persona', async () => {
  const { planes } = await nuevosRepos();
  const plan = planDesdePlantilla('software', { nombre: 'Tienda', inicio: '2027-01-04', equipo: [ana] });
  const creado = await planes.crear({ plan, emailGestor: 'g@example.com' });
  assert.deepEqual([creado.version, creado.proyectoId, creado.plan], [1, null, plan]);

  const editado = await planes.guardar(creado.id, { plan: { ...plan, nombre: 'Tienda 2' }, version: 1 });
  assert.deepEqual([editado.version, editado.plan.nombre], [2, 'Tienda 2']);
  assert.equal(await planes.guardar(creado.id, { plan, version: 1 }), null);
  await assert.rejects(async () => planes.guardar(creado.id, { plan: { ...plan, fases: [] }, version: 2 }));
  assert.equal((await planes.listar())[0].plan.nombre, 'Tienda 2');
  await planes.borrar(creado.id);
  assert.equal(await planes.obtener(creado.id), null);
});
