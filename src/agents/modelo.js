import { ChatGoogleGenerativeAI } from '@langchain/google-genai';

// Alias rápido: los modelos mayores pueden tardar minutos cuando están saturados.
const MODELO_POR_DEFECTO = 'gemini-flash-lite-latest';

/**
 * Espera a un agente un tiempo máximo: sin él, un modelo saturado deja la auditoría colgada.
 * Se hace aquí porque la opción `timeout` de LangChain no interrumpe todas las llamadas a Gemini.
 */
export async function conLimite(llamada, ms = Number(process.env.GEMINI_TIMEOUT_MS) || 120_000) {
  let temporizador;
  const limite = new Promise((_, rechazar) => {
    temporizador = setTimeout(
      () => rechazar(new Error('Gemini tardó demasiado en responder. Prueba otro modelo en GEMINI_MODEL.')), ms
    );
  });
  try {
    return await Promise.race([llamada, limite]);
  } finally {
    clearTimeout(temporizador);
  }
}

/** Crea el modelo Gemini compartido por los agentes. */
export function crearModelo({ temperature }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY no está configurada en las variables de entorno.');

  // Las familias 1.5 y 2.5 ya no están disponibles: se sustituyen por la actual.
  const configurado = process.env.GEMINI_MODEL || MODELO_POR_DEFECTO;
  const model = /1\.5|2\.5/.test(configurado) ? MODELO_POR_DEFECTO : configurado;

  return new ChatGoogleGenerativeAI({ apiKey, model, temperature, maxRetries: 2 });
}

/** Traduce los fallos habituales de Gemini a un mensaje que indique qué revisar. */
export function traducirError(agente, error) {
  const texto = error.message ?? String(error);
  if (error.status === 401 || /API_KEY_INVALID|\b401\b/.test(texto)) {
    return new Error(`[${agente}] GEMINI_API_KEY no es válida.`, { cause: error });
  }
  if (error.status === 429 || /RESOURCE_EXHAUSTED|\b429\b/.test(texto)) {
    return new Error(`[${agente}] Se superó la cuota de la API de Gemini.`, { cause: error });
  }
  return new Error(`[${agente}] ${texto}`, { cause: error });
}
