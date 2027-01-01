import test from 'node:test';
import assert from 'node:assert/strict';
import { planPara } from '../src/agents/planificador.js';
import { aClave, aplicarCambios, compararPlanes } from '../src/core/cambiosPlan.js';
import { PlanSchema } from '../src/core/plan.js';
import { proponerAjuste, proponerPlan } from '../src/workflows/planificacion.js';

const equipo = [
  { clave: 'ana', nombre: 'Ana', rol: 'Desarrollo', correo: 'ana@example.com' },
  { clave: 'eva', nombre: 'Eva', rol: 'Cliente', correo: 'eva@example.com', asignable: false },
];
const datos = { nombre: 'Tienda', descripcion: 'Una tienda en línea', inicio: '2027-01-04', entrega: '2027-01-29', equipo };
const tarea = (clave, fase, dias, extra = {}) => ({ clave, nombre: `Hacer ${clave}`, fase, dias, responsables: [], dependeDe: [], ...extra });
const plan = PlanSchema.parse({
  ...datos,
  fases: [{ clave: 'diseno', nombre: 'Diseño' }, { clave: 'desarrollo', nombre: 'Desarrollo', dependeDe: ['diseno'] },
    { clave: 'pruebas', nombre: 'Pruebas', dependeDe: ['desarrollo'] }],
  tareas: [tarea('bd', 'diseno', 2, { descripcion: 'Modelo', noAntesDe: '2027-01-05' }), tarea('api', 'desarrollo', 5, { responsables: ['ana'] }),
    tarea('web', 'desarrollo', 3, { dependeDe: ['api'] }), tarea('probar', 'pruebas', 2)],
});

/** Gemini responde, en orden, cada uno de los textos. Devuelve lo que se le envió. */
const conGemini = (t, ...respuestas) => {
  const antes = { ...process.env };
  for (const v of ['IA_PROVEEDOR', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'GEMINI_MODEL', 'GEMINI_FALLBACK_MODELS']) delete process.env[v];
  Object.assign(process.env, { GEMINI_API_KEY: 'k', IA_RESPALDOS: 'ninguno' });
  t.after(() => { process.env = antes; });
  t.mock.method(console, 'warn', () => {});
  const enviados = [];
  t.mock.method(globalThis, 'fetch', async (entrada, opciones) => {
    enviados.push(JSON.stringify(JSON.parse(opciones?.body ?? await entrada.text())));
    const args = respuestas[Math.min(enviados.length, respuestas.length) - 1];
    const cuerpo = JSON.parse(enviados.at(-1));
    const nombre = cuerpo.tools?.[0]?.functionDeclarations?.[0]?.name;
    const parte = nombre ? { functionCall: { name: nombre, args } } : { text: JSON.stringify(args) };
    return new Response(JSON.stringify({ candidates: [{ index: 0, finishReason: 'STOP', content: { role: 'model', parts: [parte] } }] }),
      { headers: { 'content-type': 'application/json' } });
  });
  return enviados;
};
const generado = (extra = {}) => ({
  comentario: ' Supongo pagos con tarjeta. ',
  fases: [{ clave: 'Diseño_UX', nombre: 'Diseño', dependeDe: [] }, { clave: 'desarrollo', nombre: 'Desarrollo', dependeDe: ['Diseño_UX'] }],
  tareas: [tarea('Pantallas', 'Diseño_UX', 2.5), tarea('api', 'desarrollo', 30, { responsables: ['ana'], ...extra })],
});

test('genera un plan con fechas calculadas y avisa si no cabe', async (t) => {
  const enviados = conGemini(t, generado());
  const { plan: nuevo, comentario, cronograma } = await proponerPlan(datos);
  assert.equal(comentario, 'Supongo pagos con tarjeta.');
  assert.deepEqual(nuevo.tareas.map((x) => [x.clave, x.fase, x.dias]), [['pantallas', 'diseno-ux', 3], ['api', 'desarrollo', 30]]);
  assert.deepEqual([nuevo.nombre, nuevo.entrega, nuevo.equipo[0].correo], ['Tienda', '2027-01-29', 'ana@example.com']);
  assert.deepEqual([cronograma.cabe, cronograma.diasDeExceso], [false, 13]);
  assert.equal(enviados.length, 1);
  assert.match(enviados[0], /diasLaborablesDisponibles\\":20/);
});

test('los correos del equipo nunca llegan a la IA', async (t) => {
  const enviados = conGemini(t, generado(), { comentario: 'Nada que cambiar.', cambiaElPlan: false });
  await proponerPlan(datos);
  assert.deepEqual((await proponerAjuste(plan, 'nada')).cambios, []);
  assert.equal(enviados.length, 2);
  for (const texto of enviados) assert.doesNotMatch(texto, /@example\.com/);
  assert.doesNotMatch(JSON.stringify(planPara(plan).tareas), /null/, 'la IA copiaría los nulos en su respuesta');
});

test('si el plan no es válido, explica el fallo a la IA y usa la corrección', async (t) => {
  const enviados = conGemini(t, generado({ responsables: ['eva'] }), generado());
  assert.equal((await proponerPlan(datos)).plan.tareas.length, 2);
  assert.equal(enviados.length, 2);
  assert.match(enviados[1], /Eva no recibe tareas/);
});

test('si tampoco lo corrige, falla con un mensaje claro', async (t) => {
  const enviados = conGemini(t, generado({ dependeDe: ['inventada'] }));
  await assert.rejects(proponerPlan(datos), /no consiguió un plan válido/);
  assert.equal(enviados.length, 3);
});

test('sin descripción no se llama a la IA', async () => {
  await assert.rejects(proponerPlan({ ...datos, descripcion: ' ' }, () => assert.fail()), /Describe el proyecto/);
});

test('un ajuste cambia solo lo pedido y detalla la diferencia', async (t) => {
  conGemini(t, {
    comentario: 'Añadida.',
    cambiaElPlan: true,
    fasesGuardadas: [{ clave: 'seguridad', nombre: 'Seguridad', dependeDe: ['desarrollo'] }],
    tareasGuardadas: [tarea('auditar', 'seguridad', 2), { ...planPara(plan).tareas[1], dias: 6 }],
  });
  const r = await proponerAjuste(plan, 'Añade una fase de seguridad');
  assert.deepEqual(r.plan.fases.map((f) => f.clave), ['diseno', 'desarrollo', 'seguridad', 'pruebas']);
  assert.deepEqual(r.cambios.map((c) => [c.tipo, c.elemento, c.clave]), [
    ['NUEVO', 'fase', 'seguridad'], ['CAMBIADO', 'tarea', 'api'], ['NUEVO', 'tarea', 'auditar'],
  ]);
  assert.deepEqual(r.cambios[1].campos, [{ campo: 'dias', antes: 5, despues: 6 }]);
  assert.deepEqual([r.finAnterior, r.cronograma.fin], ['2027-01-20', '2027-01-21']);
});

test('no acepta una fase nueva sin tareas', async (t) => {
  const fase = { clave: 'seguridad', nombre: 'Seguridad', dependeDe: [] };
  const enviados = conGemini(t, { comentario: 'x', cambiaElPlan: true, fasesGuardadas: [fase] },
    { comentario: 'x', cambiaElPlan: true, fasesGuardadas: [fase], tareasGuardadas: [tarea('auditar', 'seguridad', 2)] });
  assert.equal((await proponerAjuste(plan, 'Añade seguridad')).cambios.length, 2);
  assert.match(enviados[1], /«Seguridad» no tiene tareas/);
  // Una que ya estaba vacía no impide ajustar lo demás.
  const conVacia = PlanSchema.parse({ ...plan, fases: [...plan.fases, fase] });
  assert.equal((await proponerAjuste(conVacia, 'x')).plan.tareas.length, 5);
});

test('no da por hechos los cambios que la IA cuenta pero no incluye', async (t) => {
  const enviados = conGemini(t, { comentario: 'Quité el manual.', cambiaElPlan: true });
  await assert.rejects(proponerAjuste(plan, 'Termina antes'), /no consiguió un plan válido/);
  assert.match(enviados[1], /no incluyes ningún cambio/);
});

test('si se pide terminar antes, sigue hasta lograrlo o avisa de que no pudo', async (t) => {
  const conApi = (dias) => ({
    comentario: 'Reducida.', cambiaElPlan: true, finPedido: '2027-01-15', tareasGuardadas: [{ ...planPara(plan).tareas[1], dias }],
  });
  const enviados = conGemini(t, conApi(4), conApi(2));
  const logrado = await proponerAjuste(plan, 'Termina el 15 de enero');
  assert.deepEqual([logrado.cronograma.fin, logrado.avisos], ['2027-01-15', []]);
  assert.match(enviados[1], /termina el 2027-01-19/);

  t.mock.restoreAll();
  conGemini(t, conApi(4));
  const corto = await proponerAjuste(plan, 'Termina el 15 de enero');
  assert.deepEqual([corto.cambios.length, corto.comentario], [1, '']);
  assert.match(corto.avisos[0], /No se consiguió terminar el 15 ene 2027.*19 ene 2027/);
});

test('lo que la IA no menciona no se pierde', () => {
  assert.deepEqual(aplicarCambios(plan, {}), plan);
  const { descripcion, noAntesDe, ...sinOpcionales } = plan.tareas[0];
  assert.deepEqual(aplicarCambios(plan, { tareasGuardadas: [sinOpcionales] }), plan);
  assert.equal(aplicarCambios(plan, { tareasGuardadas: [{ ...sinOpcionales, noAntesDe: '' }] }).tareas[0].noAntesDe, null);
});

test('al eliminar, lo que esperaba pasa a esperar a lo anterior', () => {
  const sinApi = aplicarCambios(PlanSchema.parse({ ...plan, tareas: [...plan.tareas, tarea('movil', 'desarrollo', 1, { dependeDe: ['web'] })] }),
    { tareasEliminadas: ['web'] });
  assert.deepEqual(sinApi.tareas.find((x) => x.clave === 'movil').dependeDe, ['api']);

  const sinFase = aplicarCambios(plan, { fasesEliminadas: ['desarrollo'], tareasGuardadas: [{ ...plan.tareas[2], fase: 'pruebas' }] });
  assert.deepEqual(sinFase.fases.map((f) => [f.clave, f.dependeDe]), [['diseno', []], ['pruebas', ['diseno']]]);
  assert.deepEqual(sinFase.tareas.map((x) => [x.clave, x.dependeDe]), [['bd', []], ['web', []], ['probar', []]], 'la movida se conserva');
});

test('cambia fechas y festivos del proyecto', () => {
  const r = aplicarCambios(plan, { entrega: '2027-02-05', festivosNuevos: ['2027-01-06', '2027-01-06'] });
  assert.deepEqual([r.inicio, r.entrega, r.festivos], ['2027-01-04', '2027-02-05', ['2027-01-06']]);
  assert.equal(aplicarCambios(plan, { entrega: '' }).entrega, null);
  assert.throws(() => aplicarCambios(plan, { entrega: '2026-01-01' }), /anterior al inicio/);
  assert.deepEqual(compararPlanes(plan, r).map((c) => c.campos.map((x) => x.campo)), [['entrega', 'festivos']]);
});

test('normaliza las claves sin confundir el orden con un cambio', () => {
  assert.deepEqual(['Diseño_BD', '  API: pedidos ', 'ya-valida'].map(aClave), ['diseno-bd', 'api-pedidos', 'ya-valida']);
  const dos = { ...plan, tareas: plan.tareas.map((x) => (x.clave === 'probar' ? { ...x, dependeDe: ['api', 'web'] } : x)) };
  const alReves = { ...plan, tareas: plan.tareas.map((x) => (x.clave === 'probar' ? { ...x, dependeDe: ['web', 'api'] } : x)) };
  assert.deepEqual(compararPlanes(dos, alReves), []);
});
