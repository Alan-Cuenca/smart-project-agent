import { registrarConsumo } from '../src/agents/consumo.js';
import { AjustesSchema } from '../src/core/ajustes.js';
import { TIPOS_ACCION } from '../src/core/modelo.js';
import { snapshotDe } from '../src/core/snapshot.js';
import { auditarProyecto } from '../src/workflows/index.js';
import { AUDITORIAS, PREGUNTAS } from './casos.js';
import { calificarAuditoria, calificarRespuesta } from './calificar.js';

const ESPERA_CUOTA_MS = 65_000;
const esperarMs = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const SIN_FORMATO = /formato esperado|no devolvió ninguna respuesta/;

export const CASOS = [
  ...AUDITORIAS.map((c) => ({ ...c, tipo: 'auditoria' })),
  ...PREGUNTAS.map((c) => ({ ...c, tipo: 'pregunta' })),
];

const proyectoDe = (caso, ajustes) => ({
  id: caso.id, nombre: 'Reservas de canchas', emailGestor: 'gestor@example.com', repositorioUrl: null, mapaEstados: {},
  fuente: { tipo: 'evaluacion', config: {} }, ajustes: AjustesSchema.parse(ajustes),
});

/** Pasa un caso por el mismo camino que un proyecto real, pero sin base ni aplicaciones. */
async function ejecutar(caso, agentes, consultas) {
  const ahora = new Date();
  const { datos, ajustes, actividad } = caso.crear(ahora);
  const proyecto = proyectoDe(caso, ajustes);
  const repos = {
    auditorias: { iniciar: async () => caso.id, completar: async (_, { acciones }) => acciones, fallar: async () => {} },
    consumo: { guardar: async (c) => { consultas.push(...c.consultas); } },
  };
  if (caso.tipo === 'auditoria') {
    return calificarAuditoria(caso, await auditarProyecto(repos, proyecto, {
      agentes, leerActividad: async () => actividad,
      conector: { tipo: 'evaluacion', capacidades: caso.capacidades ?? TIPOS_ACCION, obtenerDatos: async () => structuredClone(datos) },
    }));
  }
  const snapshot = snapshotDe(proyecto, datos, ahora);
  const consulta = { pregunta: caso.pregunta, previos: [], snapshot, sprints: [], ultimaAuditoria: null, propuestasPorDecidir: [], decisiones: [] };
  return calificarRespuesta(caso, await registrarConsumo(repos, { operacion: 'pregunta' }, () => agentes.responderPregunta(consulta, proyecto)), snapshot);
}

/**
 * Evalúa a los agentes. Si se agota la cuota espera una vez, por si es la de un minuto; si sigue
 * agotada, deja sin evaluar lo que falte en vez de suspenderlo.
 *
 * @param {Object} opciones
 * @param {Object} opciones.agentes
 * @param {Object[]} [opciones.casos]
 * @param {number} [opciones.repeticiones] - La IA no siempre responde igual: repetir muestra si es estable.
 * @param {Function} [opciones.alTerminar] - Se llama con cada resultado.
 */
export async function evaluar({ agentes, casos = CASOS, repeticiones = 1, concurrencia = 2, alTerminar = () => {}, esperar = esperarMs }) {
  const cola = Array.from({ length: repeticiones }, (_, i) => casos.map((caso) => ({ caso, intento: i + 1 }))).flat();
  const resultados = [];
  let detenido = null;

  const probar = async ({ caso, intento }) => {
    const consultas = [];
    const base = { id: caso.id, tipo: caso.tipo, titulo: caso.titulo, intento, consultas };
    if (detenido) return { ...base, notas: null, error: detenido };
    for (let vez = 1; ; vez++) {
      try {
        return { ...base, notas: await ejecutar(caso, agentes, consultas), error: null };
      } catch ({ message }) {
        if (SIN_FORMATO.test(message)) return { ...base, notas: [{ criterio: 'responde', ok: false, detalle: message }], error: null };
        if (/cuota/.test(message) && vez === 1) { await esperar(ESPERA_CUOTA_MS); continue; }
        if (/cuota|no es válida|No hay ninguna IA|no encuentra el modelo/.test(message)) detenido = message;
        return { ...base, notas: null, error: message };
      }
    }
  };
  await Promise.all(Array.from({ length: concurrencia }, async () => {
    while (cola.length > 0) {
      const resultado = await probar(cola.shift());
      resultados.push(resultado);
      alTerminar(resultado);
    }
  }));
  const orden = (r) => CASOS.findIndex((c) => c.id === r.id) * 1000 + r.intento;
  return resultados.sort((a, b) => orden(a) - orden(b));
}
