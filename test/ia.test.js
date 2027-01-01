import test from 'node:test';
import assert from 'node:assert/strict';
import { HumanMessage } from '@langchain/core/messages';
import { z } from 'zod';
import { DictamenSchema } from '../src/agents/aprobador.js';
import { consultar, estadoIA, olvidarCuotas } from '../src/agents/modelo.js';
import { RevisionSchema } from '../src/agents/revisor.js';

const VARIABLES = ['IA_PROVEEDOR', 'GEMINI_API_KEY', 'GEMINI_MODEL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_MODEL',
  'OPENAI_API_KEY', 'OPENAI_MODEL', 'OPENAI_BASE_URL', 'IA_RESPALDOS', 'GEMINI_FALLBACK_MODELS', 'IA_TIMEOUT_MS'];
const configurar = (t, valores) => {
  const antes = Object.fromEntries(VARIABLES.map((v) => [v, process.env[v]]));
  const poner = (todas) => VARIABLES.forEach((v) => { if (todas[v] === undefined) delete process.env[v]; else process.env[v] = todas[v]; });
  poner(valores);
  olvidarCuotas();
  t.after(() => poner(antes));
};

/** Sustituye la red: guarda cada petición y responde lo que respondería el proveedor. */
const simularRed = (t, cuerpo, status = 200) => {
  const peticiones = [];
  t.mock.method(globalThis, 'fetch', async (entrada, opciones) => {
    const texto = opciones?.body ?? await entrada.text();
    peticiones.push({ url: String(entrada.url ?? entrada), cuerpo: JSON.parse(texto) });
    return new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } });
  });
  return peticiones;
};

const Esquema = z.object({ respuesta: z.string(), nota: z.string().optional() });
const preguntar = (esquema) => consultar('Prueba', [new HumanMessage('hola')], { temperature: 0.1, esquema, nombre: 'Salida' });
const deClaude = (texto) => ({
  id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: 'end_turn', stop_sequence: null,
  content: texto ? [{ type: 'text', text: texto }] : [], usage: { input_tokens: 1, output_tokens: 1 },
});

test('elige la IA según lo configurado', (t) => {
  configurar(t, {});
  assert.match(estadoIA().motivo, /GEMINI_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY/);
  process.env.ANTHROPIC_API_KEY = 'k';
  assert.deepEqual(estadoIA(), { disponible: true, nombre: 'Claude', modelo: 'claude-opus-5-6', respaldos: [], avisos: [] });
  process.env.IA_PROVEEDOR = 'openai';
  assert.match(estadoIA().motivo, /Falta OPENAI_API_KEY/);
  process.env.OPENAI_BASE_URL = 'http://localhost:11434/v1';
  assert.match(estadoIA().motivo, /OPENAI_MODEL/);
  process.env.OPENAI_MODEL = 'local';
  assert.equal(estadoIA().modelo, 'local');
  process.env.IA_PROVEEDOR = 'otra';
  assert.match(estadoIA().motivo, /Opciones: gemini, claude, openai/);
});

test('Claude: pide el formato sin temperatura ni herramientas forzadas', async (t) => {
  configurar(t, { ANTHROPIC_API_KEY: 'k' });
  const peticiones = simularRed(t, deClaude('{"respuesta":"ok"}'));
  assert.deepEqual(await preguntar(Esquema), { respuesta: 'ok' });
  for (const esquema of [DictamenSchema, RevisionSchema]) await preguntar(esquema).catch(() => {});
  for (const { cuerpo } of peticiones) {
    assert.deepEqual([cuerpo.temperature, cuerpo.tool_choice, cuerpo.output_config.format.type], [undefined, undefined, 'json_schema']);
    assert.notEqual(cuerpo.thinking?.type, 'disabled');
  }
  assert.equal(peticiones.length, 3);
});

test('OpenAI y compatibles: usa la dirección indicada y admite campos opcionales', async (t) => {
  configurar(t, { OPENAI_BASE_URL: 'http://localhost:11434/v1', OPENAI_MODEL: 'local' });
  const llamada = { id: 'c', type: 'function', function: { name: 'Salida', arguments: '{"respuesta":"ok"}' } };
  const peticiones = simularRed(t, {
    id: 'r', object: 'chat.completion', created: 1, model: 'local',
    choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [llamada] } }],
  });
  assert.deepEqual(await preguntar(Esquema), { respuesta: 'ok' });
  assert.equal(peticiones[0].url, 'http://localhost:11434/v1/chat/completions');
  assert.equal(peticiones[0].cuerpo.temperature, undefined);
  for (const esquema of [DictamenSchema, RevisionSchema]) await preguntar(esquema).catch(() => {});
  assert.equal(peticiones.length, 3);
});

test('Gemini sigue funcionando igual', async (t) => {
  configurar(t, { GEMINI_API_KEY: 'k', GEMINI_MODEL: 'gemini-2.5-flash' });
  const peticiones = simularRed(t, { candidates: [{ index: 0, finishReason: 'STOP', content: { role: 'model', parts: [{ text: 'hola' }] } }] });
  assert.equal(await preguntar(), 'hola');
  assert.match(peticiones[0].url, /gemini-flash-lite-latest/);
  assert.equal(peticiones[0].cuerpo.generationConfig.temperature, 0.1);
});

test('explica los fallos de la IA', async (t) => {
  configurar(t, { ANTHROPIC_API_KEY: 'k' });
  const red = (cuerpo, estado) => { t.mock.restoreAll(); simularRed(t, cuerpo, estado); };
  red({ type: 'error', error: { type: 'authentication_error', message: 'x' } }, 401);
  await assert.rejects(preguntar(), /\[Prueba\] ANTHROPIC_API_KEY no es válida/);
  red({ type: 'error', error: { type: 'not_found_error', message: 'x' } }, 404);
  await assert.rejects(preguntar(), /ANTHROPIC_MODEL/);
  red({ type: 'error', error: { type: 'overloaded_error', message: 'x' } }, 529);
  await assert.rejects(preguntar(), /saturado/);
  red(deClaude(''));
  await assert.rejects(preguntar(), /no devolvió ninguna respuesta/);
  red(deClaude('esto no es json'));
  await assert.rejects(preguntar(Esquema), /formato esperado/);
});

const deGemini = (texto) => ({ candidates: [{ index: 0, finishReason: 'STOP', content: { role: 'model', parts: [{ text: texto }] } }] });

/** Red en la que cada modelo responde lo suyo: { modelo: [estado, cuerpo] | 'nunca' }. Devuelve los modelos consultados. */
const redPorModelo = (t, respuestas) => {
  t.mock.method(console, 'warn', () => {});
  const consultados = [];
  t.mock.method(globalThis, 'fetch', async (entrada, opciones) => {
    const url = String(entrada.url ?? entrada);
    const modelo = /models\/([^:]+):/.exec(url)?.[1] ?? JSON.parse(opciones?.body ?? await entrada.text()).model;
    consultados.push(modelo);
    if (respuestas[modelo] === 'nunca') return new Promise(() => {});
    const [status, cuerpo] = respuestas[modelo] ?? [404, { error: { message: 'no existe' } }];
    return new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } });
  });
  return consultados;
};
const SATURADO = [503, { error: { message: 'saturado' } }];
const SIN_CUOTA = [429, { error: { message: 'RESOURCE_EXHAUSTED' } }];

test('los respaldos se leen de la configuración, sin repetir ni cambiar de proveedor por su cuenta', (t) => {
  configurar(t, { GEMINI_API_KEY: 'k', ANTHROPIC_API_KEY: 'k' });
  assert.ok(estadoIA().respaldos.length > 2);
  assert.ok(estadoIA().respaldos.every((r) => r.startsWith('Gemini')), 'Claude tiene clave, pero nadie lo pidió');

  process.env.IA_RESPALDOS = 'gemini-flash-lite-latest, b, b, gemini-2.5-pro, claude, CLAUDE:claude-haiku-5-5, openai, llama3:8b';
  const { respaldos, avisos } = estadoIA();
  assert.deepEqual(respaldos, ['Gemini (b)', 'Claude (claude-opus-5-6)', 'Claude (claude-haiku-5-5)', 'Gemini (llama3:8b)']);
  assert.deepEqual(avisos, ['El respaldo «openai» no se usará: falta OPENAI_API_KEY.']);

  process.env.IA_RESPALDOS = 'ninguno';
  assert.deepEqual(estadoIA().respaldos, []);
  delete process.env.IA_RESPALDOS;
  process.env.GEMINI_FALLBACK_MODELS = 'x';
  assert.deepEqual(estadoIA().respaldos, ['Gemini (x)']);
  process.env.IA_PROVEEDOR = 'claude';
  assert.deepEqual(estadoIA().respaldos, []);
});

test('si un modelo falla responde el siguiente, también de otro proveedor', async (t) => {
  configurar(t, { GEMINI_API_KEY: 'k', GEMINI_MODEL: 'a', ANTHROPIC_API_KEY: 'k', IA_RESPALDOS: 'b, claude:c' });
  const consultados = redPorModelo(t, { a: SATURADO, c: [200, deClaude('{"respuesta":"ok"}')] });
  assert.deepEqual(await preguntar(Esquema), { respuesta: 'ok' });
  assert.deepEqual(consultados, ['a', 'b', 'c']);
});

test('un modelo sin cuota pasa al final hasta que se recupere', async (t) => {
  configurar(t, { GEMINI_API_KEY: 'k', GEMINI_MODEL: 'a', IA_RESPALDOS: 'b' });
  const consultados = redPorModelo(t, { a: SIN_CUOTA, b: [200, deGemini('hola')] });
  await preguntar();
  await preguntar();
  assert.deepEqual(consultados, ['a', 'b', 'b']);
});

test('una clave rechazada no se prueba con más modelos del mismo proveedor', async (t) => {
  configurar(t, { ANTHROPIC_API_KEY: 'k', ANTHROPIC_MODEL: 'a', GEMINI_API_KEY: 'k', IA_PROVEEDOR: 'claude', IA_RESPALDOS: 'b, gemini:g' });
  const consultados = redPorModelo(t, { a: [401, { type: 'error', error: { type: 'authentication_error', message: 'x' } }], g: [200, deGemini('hola')] });
  assert.equal(await preguntar(), 'hola');
  assert.deepEqual(consultados, ['a', 'g']);
});

test('un modelo que no responde cede el turno, y el error final explica cada intento', async (t) => {
  configurar(t, { GEMINI_API_KEY: 'k', GEMINI_MODEL: 'a', IA_RESPALDOS: 'b', IA_TIMEOUT_MS: '1000' });
  redPorModelo(t, { a: 'nunca', b: [200, deGemini('hola')] });
  assert.equal(await preguntar(), 'hola');

  t.mock.restoreAll();
  process.env.IA_RESPALDOS = 'b, c';
  const consultados = redPorModelo(t, { a: 'nunca', b: 'nunca', c: 'nunca' });
  await assert.rejects(preguntar(), /\[Prueba\] Ningún modelo de IA respondió\. Gemini \(a\): La IA tardó.*Gemini \(b\): La IA tardó/);
  assert.deepEqual(consultados, ['a', 'b'], 'el tiempo total también tiene un tope');
});

test('las variables vacías, como llegan de GitHub Actions, equivalen a no definirlas', (t) => {
  configurar(t, { GEMINI_API_KEY: 'k', GEMINI_MODEL: '', IA_PROVEEDOR: '', IA_RESPALDOS: '', GEMINI_FALLBACK_MODELS: '', IA_TIMEOUT_MS: '' });
  const { modelo, respaldos } = estadoIA();
  assert.ok(modelo);
  assert.ok(respaldos.length > 0);
  assert.ok(!respaldos.includes(modelo));
});
