import { AsyncLocalStorage } from 'node:async_hooks';

/** Consultas de la operación en curso. Así los agentes no tienen que devolver cuánto gastaron. */
const enCurso = new AsyncLocalStorage();

/** @param {{agente, proveedor, modelo, entrada: number|null, salida: number|null, ms: number, ok: boolean}} consulta */
export const anotarConsulta = (consulta) => enCurso.getStore()?.push(consulta);

/**
 * Hace una operación con IA y guarda qué consultas necesitó, también si falla: los intentos
 * fallidos se pagan igual. No guarda ni las preguntas ni las respuestas.
 *
 * @param {Object} repos
 * @param {{operacion: string, proyectoId?: string}} datos
 * @param {Function} hacer
 */
export async function registrarConsumo(repos, { operacion, proyectoId = null }, hacer) {
  const consultas = [];
  try {
    return await enCurso.run(consultas, hacer);
  } finally {
    // Perder esta cuenta no justifica perder la respuesta.
    if (consultas.length > 0) {
      await repos.consumo.guardar({ operacion, proyectoId, consultas })
        .catch((error) => console.error(`[IA] No se pudo registrar el consumo: ${error.message}`));
    }
  }
}

/**
 * Precios de IA_PRECIOS, en dólares por millón de tokens: "modelo=entrada/salida, otro=entrada/salida".
 * No hay valores por defecto: cambian a menudo y uno antiguo parecería un dato real.
 */
function leerPrecios(texto = process.env.IA_PRECIOS ?? '') {
  return new Map(texto.split(',').map((p) => /^\s*(.+?)\s*=\s*([\d.]+)\s*\/\s*([\d.]+)\s*$/.exec(p)).filter(Boolean)
    .map(([, modelo, entrada, salida]) => [modelo, { entrada: Number(entrada), salida: Number(salida) }]));
}

/** @returns {number|null} Coste en dólares, o null si no se conoce el precio del modelo. */
export function costeDe({ modelo, entrada, salida }, precios = leerPrecios()) {
  const precio = precios.get(modelo);
  return precio ? (entrada * precio.entrada + salida * precio.salida) / 1e6 : null;
}
