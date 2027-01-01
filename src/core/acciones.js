import { aDia, formatearDia, formatearFecha, instanteEn } from './fechas.js';
import { AccionSchema } from './modelo.js';

/**
 * Lleva cualquier fecha a ISO completo. Una fecha sin hora ("2027-01-04") se interpreta
 * como el final de ese día en la zona del proyecto: tomada como UTC caería el día anterior.
 * La medianoche UTC exacta es la forma en que la IA suele escribir también solo un día.
 */
export function normalizarFecha(fecha, zona) {
  const soloDia = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00(?::00(?:\.0+)?)?Z)?$/.exec(fecha);
  if (!soloDia) return new Date(fecha).toISOString();
  return instanteEn(soloDia.slice(1, 4).join('-'), '23:59', zona).toISOString();
}

/** @returns {string|null} Por qué la acción no se puede aplicar sobre estos datos, o null si se puede. */
export function motivoInvalidez(accion, snapshot, capacidades, ahora = new Date()) {
  if (!capacidades.includes(accion.tipo)) return `La aplicación conectada no permite ${accion.tipo}`;

  const tarea = snapshot.tareas.find((t) => t.id === accion.tareaId);
  if (!tarea) return `La tarea ${accion.tareaId} no existe en el tablero`;
  if (tarea.estado === 'hecho') return 'La tarea ya está completada';

  if (accion.tipo === 'CAMBIAR_FECHA') {
    if (new Date(accion.fechaLimite) <= ahora) return `La fecha propuesta ya pasó (${accion.fechaLimite})`;
    const { entrega } = snapshot;
    if (entrega && new Date(entrega.limite) <= ahora) {
      return `La entrega del proyecto (${formatearDia(entrega.dia)}) ya pasó: actualízala en Ajustes antes de cambiar fechas`;
    }
    if (entrega && new Date(accion.fechaLimite) > new Date(entrega.limite)) {
      return `La fecha propuesta es posterior a la entrega del proyecto (${formatearDia(entrega.dia)})`;
    }
  }
  if (accion.tipo === 'REASIGNAR') {
    const desconocido = accion.responsablesIds.find((id) => !snapshot.personas.some((p) => p.id === id));
    if (desconocido) return `La persona ${desconocido} no pertenece al proyecto`;
    const noAsignable = snapshot.personas.find((p) => p.asignable === false && accion.responsablesIds.includes(p.id));
    if (noAsignable) return `${noAsignable.nombre} no recibe tareas, según los ajustes del proyecto`;
    const maximo = snapshot.maxResponsables;
    if (maximo && accion.responsablesIds.length > maximo) return `La aplicación conectada admite como máximo ${maximo} responsable por tarea`;
  }
  if (accion.tipo === 'MOVER' && !snapshot.columnas.some((c) => c.id === accion.columnaId)) {
    return `La columna ${accion.columnaId} no existe en el tablero`;
  }
  return null;
}

/**
 * Convierte una propuesta del Agente Aprobador en una acción genérica y la
 * contrasta con los datos reales. La IA propone; este código decide si es ejecutable.
 *
 * @returns {{accion: Object}|{motivo: string}}
 */
export function interpretarPropuesta(propuesta, snapshot, capacidades, ahora = new Date()) {
  const resultado = AccionSchema.safeParse({
    tipo: propuesta.actionType,
    tareaId: propuesta.taskId,
    fechaLimite: propuesta.dueDate,
    responsablesIds: propuesta.assigneeIds,
    columnaId: propuesta.columnId,
    comentario: propuesta.comment,
  });
  if (!resultado.success) {
    const detalle = resultado.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    return { motivo: `Datos incompletos o inválidos (${detalle})` };
  }

  return comprobar(resultado.data, snapshot, capacidades, ahora);
}

function comprobar(accion, snapshot, capacidades, ahora) {
  if (accion.tipo === 'CAMBIAR_FECHA') accion.fechaLimite = normalizarFecha(accion.fechaLimite, snapshot.zona);
  if (accion.tipo === 'REASIGNAR') accion.responsablesIds = [...new Set(accion.responsablesIds)];

  const motivo = motivoInvalidez(accion, snapshot, capacidades, ahora);
  if (motivo) return { motivo };
  if (yaEstaAplicada(accion, snapshot)) return { motivo: 'La tarea ya tiene ese valor' };
  return { accion };
}

/**
 * Aplica los ajustes del gestor a una acción. Puede cambiar el valor propuesto,
 * pero no la tarea ni el tipo: eso sería otra propuesta.
 *
 * @returns {{accion: Object}|{motivo: string}}
 */
export function editarAccion(accion, cambios, snapshot, capacidades, ahora = new Date()) {
  const resultado = AccionSchema.safeParse({ ...cambios, tipo: accion.tipo, tareaId: accion.tareaId });
  if (!resultado.success) return { motivo: 'El valor nuevo está vacío o no es válido' };
  return comprobar(resultado.data, snapshot, capacidades, ahora);
}

/**
 * Separa las propuestas del dictamen en ejecutables y descartadas.
 * También respeta los rechazos del Revisor, aunque el Aprobador los haya pasado por alto.
 */
export function filtrarPropuestas(dictamen, revision, snapshot, capacidades, ahora = new Date()) {
  const clave = (tareaId, tipo) => `${tareaId}|${tipo}`;
  const rechazadas = new Set((revision?.verifiedActions ?? [])
    .filter((v) => v.validationStatus === 'RECHAZADO')
    .map((v) => clave(v.taskId, v.actionType)));
  const vistas = new Set();
  const validas = [];
  const descartadas = [];

  for (const item of dictamen.actionItems) {
    const id = clave(item.taskId, item.actionType);
    let { accion, motivo } = interpretarPropuesta(item, snapshot, capacidades, ahora);
    if (revision?.qualityVerdict === 'RECHAZADO') motivo = 'El Revisor rechazó la propuesta completa';
    else if (rechazadas.has(id)) motivo = 'El Revisor rechazó esta acción';
    else if (!motivo && vistas.has(id)) motivo = 'Repite otra propuesta sobre la misma tarea';

    if (motivo) {
      descartadas.push({ codigo: item.itemCode, motivo });
      continue;
    }
    vistas.add(id);
    validas.push({
      codigo: item.itemCode,
      // El nombre sale de los datos reales, no de lo que haya escrito la IA.
      tareaNombre: snapshot.tareas.find((t) => t.id === accion.tareaId).nombre,
      accion,
      cambio: describirAccion(accion, snapshot),
      antes: describirPrevio(accion, snapshot),
      valorPrevio: valorActual(accion, snapshot),
      problema: item.detectedProblem,
      recomendacion: item.recommendedAction,
      justificacion: item.technicalJustification,
      impacto: item.impactLevel,
    });
  }
  return { validas, descartadas };
}

const buscarTarea = (accion, snapshot) => snapshot.tareas.find((t) => t.id === accion.tareaId);
const instante = (fecha) => (fecha === null ? null : new Date(fecha).toISOString());

/** Valor actual del campo que la acción modifica, en forma comparable. */
export function valorActual(accion, snapshot) {
  const tarea = buscarTarea(accion, snapshot);
  switch (accion.tipo) {
    case 'CAMBIAR_FECHA': return instante(tarea.fechaLimite);
    case 'REASIGNAR': return tarea.responsables.map((r) => r.id).sort();
    case 'MOVER': return tarea.columna.id;
    default: return null; // Un comentario no sustituye ningún valor.
  }
}

const valorPropuesto = (accion) => ({
  CAMBIAR_FECHA: () => instante(accion.fechaLimite),
  REASIGNAR: () => accion.responsablesIds.toSorted(),
  MOVER: () => accion.columnaId,
}[accion.tipo]?.());

export const mismoValor = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function yaEstaAplicada(accion, snapshot) {
  if (accion.tipo === 'COMENTAR') return false;
  const actual = valorActual(accion, snapshot);
  const propuesto = valorPropuesto(accion);
  // Jira y GitLab guardan solo el día: comparar la hora daría por distinto lo que ya se aplicó.
  if (accion.tipo === 'CAMBIAR_FECHA') return actual !== null && aDia(actual, snapshot.zona) === aDia(propuesto, snapshot.zona);
  return mismoValor(actual, propuesto);
}

/** Describe el cambio exacto con nombres legibles, para el correo y las páginas. */
export function describirAccion(accion, snapshot) {
  switch (accion.tipo) {
    case 'CAMBIAR_FECHA':
      return `Fecha límite: ${formatearFecha(accion.fechaLimite, snapshot.zona)}`;
    case 'REASIGNAR':
      return `Responsables: ${accion.responsablesIds
        .map((id) => snapshot.personas.find((p) => p.id === id)?.nombre ?? id).join(', ')}`;
    case 'MOVER':
      return `Columna: ${snapshot.columnas.find((c) => c.id === accion.columnaId)?.nombre ?? accion.columnaId}`;
    case 'COMENTAR':
      return `Comentario: ${accion.comentario}`;
    default:
      throw new Error(`Tipo de acción desconocido: ${accion.tipo}`);
  }
}

/** Describe cómo está hoy el campo que la acción modificaría. */
export function describirPrevio(accion, snapshot) {
  const tarea = buscarTarea(accion, snapshot);
  switch (accion.tipo) {
    case 'CAMBIAR_FECHA':
      return `Fecha límite: ${tarea.fechaLimite ? formatearFecha(tarea.fechaLimite, snapshot.zona) : 'sin fecha'}`;
    case 'REASIGNAR':
      return `Responsables: ${tarea.responsables.map((r) => r.nombre).join(', ') || 'nadie'}`;
    case 'MOVER':
      return `Columna: ${tarea.columna.nombre}`;
    default:
      return 'Se añade a la tarea; no sustituye nada';
  }
}
