/**
 * Agentes basados en reglas fijas, sin IA. Se usan con el conector de demostración
 * para recorrer el flujo completo sin credenciales ni costo.
 */
const DIA = 24 * 60 * 60 * 1000;

export async function analizarPlanificacion(snapshot) {
  const { retrasadas, sinResponsable } = snapshot.metricas;
  return `[Simulado] ${retrasadas} tarea(s) retrasada(s) y ${sinResponsable} sin responsable.`;
}

export async function revisarPropuesta(propuesta) {
  return {
    auditSummary: propuesta,
    consistencyScore: 100,
    detectedHallucinations: [],
    verifiedActions: [],
    qualityVerdict: 'APROBADO_PARA_GESTION',
  };
}

export async function evaluarAprobacion(revision, snapshot) {
  const { retrasadas, cargaPorPersona } = snapshot.metricas;
  const { entrega } = snapshot;
  const asignables = new Set(snapshot.personas.filter((p) => p.asignable).map((p) => p.id));
  const menosCargada = cargaPorPersona.filter((c) => asignables.has(c.id)).toSorted((a, b) => a.abiertas - b.abiertas)[0];
  const abiertas = snapshot.tareas.filter((t) => t.estado !== 'hecho');

  const propuestas = [
    ...abiertas.filter((t) => t.retrasada && !(entrega?.diasRestantes < 0)).map((t) => ({
      taskId: t.id,
      actionType: 'CAMBIAR_FECHA',
      dueDate: new Date(Math.min(
        Date.parse(snapshot.extraidoEn) + 7 * DIA, entrega ? Date.parse(entrega.limite) : Infinity
      )).toISOString(),
      detectedProblem: `"${t.nombre}" superó su fecha límite.`,
      recommendedAction: 'Reprogramar a 7 días desde hoy o, si es antes, al día de la entrega.',
      technicalJustification: 'La fecha actual ya no se puede cumplir.',
      impactLevel: 'MEDIO',
    })),
    ...abiertas.filter((t) => t.responsables.length === 0 && menosCargada).map((t) => ({
      taskId: t.id,
      actionType: 'REASIGNAR',
      assigneeIds: [menosCargada.id],
      detectedProblem: `"${t.nombre}" no tiene responsable.`,
      recommendedAction: `Asignar a ${menosCargada.nombre}.`,
      technicalJustification: 'Es la persona con menos tareas abiertas.',
      impactLevel: 'BAJO',
    })),
    ...(snapshot.codigo?.discrepancias ?? []).filter((d) => d.tipo === 'FUSIONADA_SIN_CERRAR').map((d) => ({
      taskId: d.tareaId,
      actionType: 'COMENTAR',
      comment: `${d.mensaje} ¿Se puede dar por terminada?`,
      detectedProblem: d.mensaje,
      recommendedAction: 'Preguntar al equipo si la tarea está terminada.',
      technicalJustification: `Lo indica ${d.evidencia.texto}.`,
      impactLevel: 'BAJO',
    })),
  ].map((p, i) => ({ itemCode: `SOL-${String(i + 1).padStart(2, '0')}`, ...p }));

  return {
    overallRisk: retrasadas > 0 ? 'MEDIO' : 'BAJO',
    executiveSummary: revision.auditSummary,
    actionItems: propuestas,
  };
}

export async function responderPregunta({ pregunta, snapshot }) {
  const { metricas: m, tareas } = snapshot;
  const abiertas = tareas.filter((t) => t.estado !== 'hecho');
  const con = (texto, citadas) => ({ respuesta: `[Simulado] ${texto}`, tareasCitadas: citadas.map((t) => t.id) });

  if (/retras|vencid|atras/i.test(pregunta)) return con(`Tareas retrasadas: ${m.retrasadas}.`, abiertas.filter((t) => t.retrasada));
  if (/carga|qui[eé]n|persona|equipo/i.test(pregunta)) {
    return con(`Tareas abiertas por persona:\n${m.cargaPorPersona.map((p) => `- ${p.nombre}: ${p.abiertas}`).join('\n')}`, []);
  }
  return con(`El avance es del ${m.porcentajeAvance}%: ${m.completadas} de ${m.total} tareas completadas.`, []);
}

export async function redactarResumenSprint({ sprint, informe }) {
  return `[Simulado] ${sprint.nombre}: ${informe.completadas} de ${informe.total} tareas completadas (${informe.porcentaje}%).`;
}
