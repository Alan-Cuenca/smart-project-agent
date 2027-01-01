import test from 'node:test';
import assert from 'node:assert/strict';
import { HumanMessage } from '@langchain/core/messages';
import { z } from 'zod';
import { crearApp } from '../src/app.js';
import { costeDe, registrarConsumo } from '../src/agents/consumo.js';
import { consultar, olvidarCuotas } from '../src/agents/modelo.js';
import { guardarUsuario } from '../usuario.js';
import { nuevosRepos } from './base.js';

console.warn = () => {};
console.error = () => {};
const preguntar = (esquema) => consultar('Prueba', [new HumanMessage('hola')], { temperature: 0, esquema, nombre: 'Salida' });
const deGemini = (text) => ({
  candidates: [{ index: 0, finishReason: 'STOP', content: { role: 'model', parts: [{ text }] } }],
  usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 30, totalTokenCount: 150 },
});

/** La IA por turnos: cada respuesta es [cuerpo, estado]. */
function conRed(t, ...respuestas) {
  const antes = { ...process.env };
  for (const v of Object.keys(process.env)) if (/^(IA_|GEMINI_|ANTHROPIC_|OPENAI_)/.test(v)) delete process.env[v];
  Object.assign(process.env, { GEMINI_API_KEY: 'k', GEMINI_MODEL: 'uno', IA_RESPALDOS: 'dos' });
  olvidarCuotas();
  t.after(() => { process.env = antes; });
  t.mock.method(globalThis, 'fetch', async () => {
    const [cuerpo, status = 200] = respuestas.shift();
    return new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } });
  });
}

test('cuenta cada intento, también el que falla y lo que el modelo razona', async (t) => {
  conRed(t, [{ error: { message: 'RESOURCE_EXHAUSTED' } }, 429], [deGemini('hola')]);
  const guardados = [];
  const repos = { consumo: { guardar: async (c) => guardados.push(c) } };
  assert.equal(await registrarConsumo(repos, { operacion: 'pregunta', proyectoId: 'p' }, () => preguntar()), 'hola');
  const [{ operacion, proyectoId, consultas }] = guardados;
  assert.deepEqual([operacion, proyectoId], ['pregunta', 'p']);
  assert.deepEqual(consultas.map(({ ms, ...c }) => c), [
    { agente: 'Prueba', proveedor: 'Gemini', modelo: 'uno', entrada: null, salida: null, ok: false },
    { agente: 'Prueba', proveedor: 'Gemini', modelo: 'dos', entrada: 100, salida: 50, ok: true },
  ]);
  assert.ok(consultas.every((c) => Number.isInteger(c.ms)));
});

test('una respuesta con mal formato también se paga, y el fallo no se oculta', async (t) => {
  conRed(t, [deGemini('esto no es JSON')], [deGemini('tampoco')]);
  const guardados = [];
  const repos = { consumo: { guardar: async (c) => { guardados.push(c); throw new Error('sin base'); } } };
  await assert.rejects(registrarConsumo(repos, { operacion: 'plan' }, () => preguntar(z.object({ a: z.string() }))), /formato esperado/);
  assert.deepEqual(guardados[0].consultas.map((c) => [c.ok, c.entrada, c.salida]), [[false, 100, 50], [false, 100, 50]]);
});

test('el coste solo se calcula con un precio conocido', () => {
  const precios = new Map([['m', { entrada: 2, salida: 10 }]]);
  assert.equal(costeDe({ modelo: 'm', entrada: 1e6, salida: 1e5 }, precios), 3);
  assert.equal(costeDe({ modelo: 'otro', entrada: 1, salida: 1 }, precios), null);
  process.env.IA_PRECIOS = 'llama3:8b=0/0 , claude-opus-5-6 = 4/20, mal';
  assert.equal(costeDe({ modelo: 'llama3:8b', entrada: 5, salida: 5 }), 0);
  assert.equal(costeDe({ modelo: 'claude-opus-5-6', entrada: 1e6, salida: 0 }), 4);
  delete process.env.IA_PRECIOS;
});

test('el resumen agrupa por uso y modelo, y solo lo ven los administradores', async (t) => {
  const repos = await nuevosRepos();
  const c = (modelo, ok, entrada, ms) => ({ agente: 'A', proveedor: 'Gemini', modelo, entrada, salida: ok ? 10 : null, ms, ok });
  await repos.consumo.guardar({ operacion: 'auditoria', proyectoId: null, consultas: [c('m', true, 100, 1000), c('m', true, 50, 3000), c('m', false, null, 9000)] });
  await repos.consumo.guardar({ operacion: 'plan', proyectoId: null, consultas: [c('n', false, null, 5)] });
  const servidor = await new Promise((ok) => { const s = crearApp(repos).listen(0, '127.0.0.1', () => ok(s)); });
  t.after(() => servidor.close());
  const base = `http://127.0.0.1:${servidor.address().port}/api`;
  const ver = async (quien) => {
    await guardarUsuario(repos, { email: `${quien}@example.com`, clave: 'clave de prueba' });
    const r = await fetch(`${base}/sesion`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: `${quien}@example.com`, clave: 'clave de prueba' }) });
    return fetch(`${base}/consumo`, { headers: { cookie: r.headers.get('set-cookie').split(';')[0] } });
  };
  const { filas } = await (await ver('admin')).json();
  assert.deepEqual(filas, [
    { operacion: 'auditoria', proveedor: 'Gemini', modelo: 'm', consultas: 3, fallidas: 1, entrada: 150, salida: 20, ms: 2000, coste: null },
    { operacion: 'plan', proveedor: 'Gemini', modelo: 'n', consultas: 1, fallidas: 1, entrada: 0, salida: 0, ms: null, coste: null },
  ]);
  assert.equal((await ver('otra')).status, 403);
});
