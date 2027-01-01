import { BaseCallbackHandler } from '@langchain/core/callbacks/base';
import { ChatAnthropic } from '@langchain/anthropic';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { ChatOpenAI } from '@langchain/openai';
import { anotarConsulta } from './consumo.js';

const MAX_REINTENTOS = 2;
/** Cuánto se deja para el final un modelo que agotó su cuota. */
const PAUSA_POR_CUOTA_MS = 60 * 60 * 1000;
const env = (nombre) => process.env[nombre]?.trim() || undefined;

/**
 * IA que puede usar el agente. Para añadir otra, basta una entrada aquí.
 *   - configurada(): si están sus datos en el entorno
 *   - crear({ model, temperature, maxRetries }): modelo de LangChain
 *   - respaldos: modelos que se prueban si falla el elegido y IA_RESPALDOS está vacío
 *   - traducirModelo: sustituye los nombres de modelos retirados
 *   - estructura: cómo pedirle una respuesta con un formato fijo
 */
const PROVEEDORES = {
  gemini: {
    nombre: 'Gemini',
    clave: 'GEMINI_API_KEY',
    variableModelo: 'GEMINI_MODEL',
    // Alias rápido: los modelos mayores pueden tardar minutos cuando están saturados.
    modelo: 'gemini-flash-lite-latest',
    // El plan gratuito limita las peticiones diarias de cada modelo: con varios se puede seguir trabajando.
    respaldos: ['gemini-flash-latest', 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite'],
    // Las familias 1.5 y 2.5 ya no están disponibles: se sustituyen por la actual.
    traducirModelo: (model) => (/1\.5|2\.5/.test(model) ? 'gemini-flash-lite-latest' : model),
    configurada: () => Boolean(env('GEMINI_API_KEY')),
    crear: ({ model, temperature, maxRetries }) => new ChatGoogleGenerativeAI({
      apiKey: env('GEMINI_API_KEY'), model, temperature, maxRetries,
    }),
  },
  claude: {
    nombre: 'Claude',
    clave: 'ANTHROPIC_API_KEY',
    variableModelo: 'ANTHROPIC_MODEL',
    modelo: 'claude-opus-5-6',
    configurada: () => Boolean(env('ANTHROPIC_API_KEY')),
    // Sin `temperature`: los modelos actuales la rechazan. El límite incluye lo que el modelo razona.
    crear: ({ model, maxRetries }) => new ChatAnthropic({
      apiKey: env('ANTHROPIC_API_KEY'), model, maxTokens: 16_000, maxRetries,
    }),
    // Tampoco aceptan que se les obligue a usar una herramienta, que es lo que LangChain hace por defecto.
    estructura: { method: 'jsonSchema' },
  },
  openai: {
    nombre: 'OpenAI o compatible',
    clave: 'OPENAI_API_KEY',
    variableModelo: 'OPENAI_MODEL',
    // Con otra dirección sirve cualquier servicio compatible, como Ollama, que no pide clave.
    configurada: () => Boolean(env('OPENAI_API_KEY') || env('OPENAI_BASE_URL')),
    // Sin `temperature`: los modelos que razonan la rechazan.
    crear: ({ model, maxRetries }) => new ChatOpenAI({
      apiKey: env('OPENAI_API_KEY') ?? 'sin-clave',
      model,
      maxRetries,
      configuration: { baseURL: env('OPENAI_BASE_URL') },
    }),
    // El modo estricto de OpenAI no admite campos opcionales.
    estructura: { method: 'functionCalling', strict: false },
  },
};

const SIN_IA = 'No hay ninguna IA configurada. Añade al archivo .env la clave de una: ' +
  `${Object.values(PROVEEDORES).map((p) => p.clave).join(', ')}.`;

/** El proveedor de IA_PROVEEDOR o, si no se indica, el primero que tenga su clave. */
function elegirProveedor() {
  const pedido = env('IA_PROVEEDOR')?.toLowerCase();
  if (!pedido) {
    const proveedor = Object.values(PROVEEDORES).find((p) => p.configurada());
    if (!proveedor) throw new Error(SIN_IA);
    return proveedor;
  }
  if (!Object.hasOwn(PROVEEDORES, pedido)) {
    throw new Error(`IA_PROVEEDOR no reconoce "${pedido}". Opciones: ${Object.keys(PROVEEDORES).join(', ')}.`);
  }
  const proveedor = PROVEEDORES[pedido];
  if (!proveedor.configurada()) throw new Error(`Falta ${proveedor.clave} en el archivo .env.`);
  return proveedor;
}

function modeloDe(proveedor, pedido = env(proveedor.variableModelo) ?? proveedor.modelo) {
  if (!pedido) throw new Error(`Indica en ${proveedor.variableModelo} qué modelo usar.`);
  return proveedor.traducirModelo?.(pedido) ?? pedido;
}

/**
 * Un elemento de IA_RESPALDOS: "modelo", "proveedor" o "proveedor:modelo". Solo cuenta como proveedor
 * si el nombre se conoce, porque algunos modelos también llevan dos puntos ("llama3:8b").
 */
function leerRespaldo(texto, principal) {
  const [, prefijo, model] = /^([^:]+)(?::(.+))?$/.exec(texto) ?? [];
  const otro = Object.hasOwn(PROVEEDORES, prefijo?.toLowerCase() ?? '') ? PROVEEDORES[prefijo.toLowerCase()] : null;
  if (!otro) return { proveedor: principal, model: modeloDe(principal, texto) };
  if (!otro.configurada()) throw new Error(`falta ${otro.clave}`);
  return { proveedor: otro, model: modeloDe(otro, model) };
}

/**
 * Modelos que se probarán, en orden: el elegido y sus respaldos. Nunca se pasa a otro proveedor
 * por iniciativa propia, porque recibiría los datos del proyecto: hay que nombrarlo en IA_RESPALDOS.
 * Un respaldo mal configurado se omite con un aviso; el principal, en cambio, es un error.
 */
function elegirModelos() {
  const principal = elegirProveedor();
  const candidatos = [{ proveedor: principal, model: modeloDe(principal) }];
  const avisos = [];
  // GEMINI_FALLBACK_MODELS es el nombre que tenía antes.
  const pedidos = env('IA_RESPALDOS') ?? (principal === PROVEEDORES.gemini ? env('GEMINI_FALLBACK_MODELS') : undefined);
  const lista = pedidos?.toLowerCase() === 'ninguno' ? []
    : pedidos?.split(',').map((m) => m.trim()).filter(Boolean) ?? principal.respaldos ?? [];
  for (const texto of lista) {
    try {
      const nuevo = leerRespaldo(texto, principal);
      if (!candidatos.some((c) => c.proveedor === nuevo.proveedor && c.model === nuevo.model)) candidatos.push(nuevo);
    } catch (error) {
      avisos.push(`El respaldo «${texto}» no se usará: ${error.message}.`);
    }
  }
  return { candidatos, avisos };
}

const etiqueta = ({ proveedor, model }) => `${proveedor.nombre} (${model})`;

/** Qué IA se usará, para mostrarlo en la interfaz. No la llama. */
export function estadoIA() {
  try {
    const { candidatos: [principal, ...respaldos], avisos } = elegirModelos();
    return {
      disponible: true, nombre: principal.proveedor.nombre, modelo: principal.model, respaldos: respaldos.map(etiqueta), avisos,
    };
  } catch (error) {
    return { disponible: false, motivo: error.message };
  }
}

const tiempoMaximo = () => Number(env('IA_TIMEOUT_MS') ?? env('GEMINI_TIMEOUT_MS')) || 120_000;

/**
 * Espera a un agente un tiempo máximo: sin él, un modelo saturado deja la auditoría colgada.
 * Se hace aquí porque la opción `timeout` de LangChain no interrumpe todas las llamadas.
 *
 * @param {(signal: AbortSignal) => Promise} llamar - Recibe la señal que cancela la petición al agotarse el tiempo.
 */
export async function conLimite(llamar, ms = tiempoMaximo()) {
  const control = new AbortController();
  let temporizador;
  const limite = new Promise((_, rechazar) => {
    temporizador = setTimeout(() => {
      // Primero se rechaza: así el error que se ve es este y no el de la cancelación.
      rechazar(new Error('La IA tardó demasiado en responder. Prueba un modelo más rápido o aumenta IA_TIMEOUT_MS.'));
      control.abort();
    }, ms);
  });
  try {
    return await Promise.race([llamar(control.signal), limite]);
  } finally {
    clearTimeout(temporizador);
  }
}

/** Modelos sin cuota -> hasta cuándo se dejan para el final. */
const sinCuota = new Map();
export const olvidarCuotas = () => sinCuota.clear();
const enPausa = (candidato) => (sinCuota.get(etiqueta(candidato)) ?? 0) > Date.now();

/**
 * Consulta a la IA configurada en nombre de un agente. Si el modelo falla, prueba con los respaldos.
 *
 * @param {string} agente - Nombre que aparece en los errores.
 * @param {Object[]} mensajes
 * @param {Object} opciones
 * @param {number} opciones.temperature - Se ignora en los proveedores que no la admiten.
 * @param {Object} [opciones.esquema] - Esquema Zod de la respuesta; sin él se devuelve texto.
 * @param {string} [opciones.nombre] - Nombre del esquema.
 */
export async function consultar(agente, mensajes, opciones) {
  let candidatos;
  try {
    ({ candidatos } = elegirModelos());
  } catch (error) {
    throw new Error(`[${agente}] ${error.message}`, { cause: error });
  }
  // Los que están sin cuota van al final en vez de omitirse: si fallan todos, aún vale la pena intentarlo.
  let pendientes = [...candidatos.filter((c) => !enPausa(c)), ...candidatos.filter(enPausa)];
  const porModelo = tiempoMaximo();
  // Tope para todos los intentos: una auditoría hace tres consultas y a los 10 minutos se da por interrumpida.
  const fin = Date.now() + porModelo * 1.5;
  const fallos = [];
  let ultimoError;

  while (pendientes.length > 0 && Date.now() < fin) {
    const candidato = pendientes.shift();
    const uso = { entrada: null, salida: null };
    const inicio = performance.now();
    const anotar = (ok) => anotarConsulta({
      agente, proveedor: candidato.proveedor.nombre, modelo: candidato.model, ...uso, ms: Math.round(performance.now() - inicio), ok,
    });
    try {
      const respuesta = await preguntar(candidato, mensajes, opciones, {
        // Con otro modelo esperando no compensa insistir en este.
        maxRetries: pendientes.length > 0 ? 0 : MAX_REINTENTOS,
        ms: Math.min(porModelo, fin - Date.now()),
        uso,
      });
      anotar(true);
      sinCuota.delete(etiqueta(candidato));
      if (fallos.length > 0) console.warn(`[${agente}] Respondió el respaldo ${etiqueta(candidato)}.`);
      return respuesta;
    } catch (error) {
      anotar(false);
      const { tipo, mensaje } = explicarError(error, candidato.proveedor);
      ultimoError = error;
      fallos.push({ candidato, mensaje });
      if (candidatos.length > 1) console.warn(`[${agente}] ${etiqueta(candidato)}: ${mensaje}`);
      if (tipo === 'cuota') sinCuota.set(etiqueta(candidato), Date.now() + PAUSA_POR_CUOTA_MS);
      // La clave es la misma para todos los modelos del proveedor.
      if (tipo === 'clave') pendientes = pendientes.filter((c) => c.proveedor !== candidato.proveedor);
    }
  }

  const detalle = fallos.length === 1 ? fallos[0].mensaje
    : `Ningún modelo de IA respondió. ${fallos.map((f) => `${etiqueta(f.candidato)}: ${f.mensaje}`).join(' ')}`;
  throw new Error(`[${agente}] ${detalle}`, { cause: ultimoError });
}

/** Anota en `uso` los tokens de cada respuesta, aunque después no tenga el formato pedido. */
function contarTokens(uso) {
  const contador = BaseCallbackHandler.fromMethods({
    handleLLMEnd({ generations }) {
      const datos = generations[0]?.[0]?.message?.usage_metadata;
      if (!datos) return;
      uso.entrada += datos.input_tokens;
      // Algunos proveedores solo cuentan en el total lo que el modelo razona, que también se paga.
      uso.salida += Math.max(datos.output_tokens, datos.total_tokens - datos.input_tokens);
    },
  });
  // Por defecto LangChain no espera a que termine, y la cuenta llegaría tarde.
  contador.awaitHandlers = true;
  return contador;
}

async function preguntar({ proveedor, model }, mensajes, { temperature, esquema, nombre }, { maxRetries, ms, uso }) {
  const callbacks = [contarTokens(uso)];
  const modelo = proveedor.crear({ model, temperature, maxRetries });
  if (esquema) {
    const conFormato = modelo.withStructuredOutput(esquema, { name: nombre, ...proveedor.estructura });
    return conLimite((signal) => conFormato.invoke(mensajes, { signal, callbacks }), ms);
  }
  const { text } = await conLimite((signal) => modelo.invoke(mensajes, { signal, callbacks }), ms);
  // Ocurre si el modelo se niega a responder o agota su límite razonando.
  if (!text.trim()) throw new Error('La IA no devolvió ninguna respuesta. Vuelve a intentarlo o prueba otro modelo.');
  return text;
}

/** Traduce los fallos habituales a un mensaje que indique qué revisar. */
function explicarError(error, proveedor) {
  const texto = error.message ?? String(error);
  if (error.status === 401 || /API_KEY_INVALID|\b401\b/.test(texto)) return { tipo: 'clave', mensaje: `${proveedor.clave} no es válida.` };
  if (error.status === 429 || /RESOURCE_EXHAUSTED|\b429\b/.test(texto)) return { tipo: 'cuota', mensaje: `Se superó la cuota de ${proveedor.nombre}.` };
  if ([500, 502, 503, 529].includes(error.status) || /\[50[023] |overloaded/i.test(texto)) {
    return { mensaje: `${proveedor.nombre} está saturado o con problemas. Suele ser pasajero: vuelve a intentarlo en unos minutos.` };
  }
  if (error.status === 404) return { mensaje: `${proveedor.nombre} no encuentra el modelo. Revisa ${proveedor.variableModelo} e IA_RESPALDOS.` };
  if (error.lc_error_code === 'OUTPUT_PARSING_FAILURE' || error.name === 'OutputParserException') {
    return { mensaje: 'La IA no respondió con el formato esperado. Vuelve a intentarlo o prueba otro modelo.' };
  }
  return { mensaje: texto };
}
