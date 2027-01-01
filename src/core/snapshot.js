import { AJUSTES_POR_DEFECTO, ajustesDePersona } from './ajustes.js';
import { alertasDelTablero } from './alertas.js';
import { aDia, diasEntre, finDe, ZONA_SERVIDOR } from './fechas.js';
import { DatosOrigenSchema, ESTADOS, POR_TAREA } from './modelo.js';

const normalizar = (texto) => texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// El orden importa: "por hacer" y "sin terminar" deben evaluarse antes que "hecho".
const PISTAS = [
  ['pendiente', /\b(por hacer|sin (hacer|empezar|terminar)|pendientes?|backlog|to ?do|ideas?|not started)\b/],
  ['en_revision', /\b(revision|revisar|review|qa|pruebas?|testing|validacion)\b/],
  ['en_curso', /\b(en (curso|progreso|proceso|desarrollo)|haciendo|doing|in progress|wip)\b/],
  ['hecho', /\b(hech[oa]s?|terminad[oa]s?|completad[oa]s?|finalizad[oa]s?|cerrad[oa]s?|done|completed?|closed)\b/],
];

/**
 * Propone un estado a partir del nombre de la columna.
 * @returns {string|null} null si el nombre no da ninguna pista.
 */
export const sugerirEstado = (nombreColumna) => {
  const nombre = normalizar(nombreColumna);
  // "Fase 4: pruebas" agrupa trabajo; no dice en qué estado está cada tarea.
  if (/^\s*(fase|etapa|sprint|iteracion|hito|phase|stage|milestone)\b/.test(nombre)) return null;
  return PISTAS.find(([, patron]) => patron.test(nombre))?.[0] ?? null;
};

/**
 * Aplica a un snapshot la entrega, la zona y el equipo del proyecto. Sirve también para
 * uno guardado: las reglas que cuentan son las actuales, no las de cuando se auditó.
 */
export function conAjustes(snapshot, ajustes, ahora = new Date()) {
  const zona = ajustes.zona ?? ZONA_SERVIDOR;
  const { entrega: dia } = ajustes;
  return {
    ...snapshot,
    zona,
    entrega: dia && {
      dia,
      // Último instante del día de la entrega.
      limite: new Date(finDe(dia, zona) - 1).toISOString(),
      diasRestantes: diasEntre(aDia(ahora, zona), dia),
    },
    // Sin sus identidades de Git: incluyen correos y el snapshot se envía a la IA.
    personas: snapshot.personas.map((p) => {
      const { rol = '', asignable = true } = ajustesDePersona(ajustes.equipo, p) ?? {};
      return { ...p, rol, asignable };
    }),
  };
}

/** Snapshot de un proyecto, con su configuración. */
export const snapshotDe = (proyecto, datosOrigen, ahora) =>
  construirSnapshot(datosOrigen, proyecto.mapaEstados, ahora, proyecto.ajustes);

/**
 * Convierte los datos de cualquier conector en el snapshot que consumen
 * los agentes, con estados normalizados y métricas calculadas por código.
 *
 * @param {Object} datosOrigen - Salida de `conector.obtenerDatos()`.
 * @param {Object} [mapaEstados={}] - { columnaId: estado } elegido por el equipo.
 * @param {Date} [ahora]
 * @param {Object} [ajustes] - Ver `AjustesSchema`.
 */
export function construirSnapshot(datosOrigen, mapaEstados = {}, ahora = new Date(), ajustes = AJUSTES_POR_DEFECTO) {
  const datos = DatosOrigenSchema.parse(datosOrigen);
  const personas = new Map(datos.personas.map((p) => [p.id, p]));

  const columnas = datos.columnas.map(({ estadoSugerido, ...columna }) => {
    const configurado = mapaEstados[columna.id];
    const estado = configurado ?? estadoSugerido ?? sugerirEstado(columna.nombre);
    return {
      ...columna,
      // Sin información de la columna, una tarea está pendiente hasta que se marque como completada.
      estado: estado === null || estado === POR_TAREA ? 'pendiente' : estado,
      // Agrupa trabajo en lugar de indicar su estado; las fases van en el orden del tablero.
      esFase: estado === null || estado === POR_TAREA,
      // De dónde salió el estado, para que la interfaz pida confirmarlo.
      origenEstado: configurado ? 'configurado' : estado ? 'sugerido' : 'sin_clasificar',
    };
  });
  const columnasPorId = new Map(columnas.map((c) => [c.id, c]));

  const tareas = datos.tareas.map(({ columnaId, responsablesIds, completadaEnOrigen, ...tarea }) => {
    const columna = columnasPorId.get(columnaId);
    const estado = completadaEnOrigen ? 'hecho' : columna?.estado ?? 'pendiente';
    return {
      ...tarea,
      columna: { id: columnaId, nombre: columna?.nombre ?? 'Columna desconocida' },
      estado,
      retrasada: estado !== 'hecho' && tarea.fechaLimite !== null && new Date(tarea.fechaLimite) < ahora,
      responsables: responsablesIds.map((id) => personas.get(id)).filter(Boolean),
    };
  });

  const snapshot = conAjustes({
    tablero: datos.tablero,
    columnas,
    personas: datos.personas,
    maxResponsables: datos.maxResponsables,
    metricas: calcularMetricas(tareas, columnas, datos.personas),
    extraidoEn: ahora.toISOString(),
  }, ajustes, ahora);
  const { entrega } = snapshot;
  snapshot.tareas = tareas.map((t) => ({
    ...t,
    fueraDePlazo: Boolean(entrega && t.estado !== 'hecho' && t.fechaLimite && new Date(t.fechaLimite) > new Date(entrega.limite)),
  }));
  snapshot.alertas = alertasDelTablero(snapshot, ajustes, ahora);
  return snapshot;
}

function calcularMetricas(tareas, columnas, personas) {
  const abiertas = tareas.filter((t) => t.estado !== 'hecho');
  const completadas = tareas.length - abiertas.length;
  const faseActual = columnas.find((c) => c.esFase && abiertas.some((t) => t.columna.id === c.id));
  return {
    total: tareas.length,
    completadas,
    abiertas: abiertas.length,
    // Las retrasadas también son abiertas: no sumar ambas cifras.
    retrasadas: abiertas.filter((t) => t.retrasada).length,
    sinResponsable: abiertas.filter((t) => t.responsables.length === 0).length,
    porEstado: Object.fromEntries(
      ESTADOS.map((estado) => [estado, tareas.filter((t) => t.estado === estado).length])
    ),
    porcentajeAvance: tareas.length ? Math.round((completadas / tareas.length) * 100) : 0,
    faseActual: faseActual ? { id: faseActual.id, nombre: faseActual.nombre } : null,
    porColumna: columnas.map((c) => ({
      id: c.id,
      nombre: c.nombre,
      total: tareas.filter((t) => t.columna.id === c.id).length,
      completadas: tareas.filter((t) => t.columna.id === c.id && t.estado === 'hecho').length,
    })),
    cargaPorPersona: personas.map((p) => ({
      id: p.id,
      nombre: p.nombre,
      abiertas: abiertas.filter((t) => t.responsables.some((r) => r.id === p.id)).length,
    })),
  };
}
