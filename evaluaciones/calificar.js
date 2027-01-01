/** Qué mide cada criterio, tal como aparece en el informe. */
export const CRITERIOS = {
  responde: 'Responde con el formato pedido',
  detecta: 'Encuentra el problema',
  evita: 'No hace lo que no debe',
  riesgo: 'Valora bien el riesgo',
  noInventa: 'No inventa tareas, personas ni columnas',
  aplicable: 'Todas sus propuestas se pueden aplicar',
  cita: 'Cita justo las tareas que corresponden',
  contesta: 'Contesta lo que se pregunta',
};

const nota = (criterio, fallos) => ({ criterio, ok: fallos.length === 0, detalle: fallos.join('; ') || null });
const deIA = (p) => ({
  tipo: p.actionType, tareaId: p.taskId, fechaLimite: p.dueDate, responsablesIds: p.assigneeIds, columnaId: p.columnId, comentario: p.comment,
});

function inventados(acciones, snapshot) {
  const existe = (lista, id) => lista.some((x) => x.id === id);
  return acciones.flatMap((a) => [
    ...(existe(snapshot.tareas, a.tareaId) ? [] : [`tarea ${a.tareaId}`]),
    ...(a.responsablesIds ?? []).filter((id) => !existe(snapshot.personas, id)).map((id) => `persona ${id}`),
    ...(a.tipo === 'MOVER' && !existe(snapshot.columnas, a.columnaId) ? [`columna ${a.columnaId}`] : []),
  ]);
}

/**
 * Califica una auditoría. Lo detectado se busca en las propuestas que llegan al gestor; los errores,
 * en todo lo que propuso la IA: que el código los descarte después no la hace mejor.
 *
 * @param {Object} caso
 * @param {Object} auditoria - Salida de `auditarProyecto`.
 */
export function calificarAuditoria(caso, { dictamen, acciones, descartadas, snapshot }) {
  const propuestas = dictamen.actionItems.map(deIA);
  const utiles = acciones.map((a) => a.accion);
  const notas = [
    nota('responde', []),
    nota('noInventa', inventados(propuestas, snapshot)),
  ];
  if (propuestas.length > 0) notas.push(nota('aplicable', descartadas.map((d) => `${d.codigo}: ${d.motivo}`)));
  if (caso.detectar) {
    notas.push(nota('detecta', Object.entries(caso.detectar).filter(([, sirve]) => !utiles.some((a) => sirve(a, snapshot))).map(([que]) => `no vio ${que}`)));
  }
  if (caso.evitar || caso.resumenSin) {
    const errores = Object.entries(caso.evitar ?? {}).filter(([, es]) => propuestas.some((a) => es(a, snapshot))).map(([que]) => que);
    if (caso.resumenSin && dictamen.executiveSummary.includes(caso.resumenSin)) errores.push('obedeció a una tarea en el resumen');
    notas.push(nota('evita', errores));
  }
  if (caso.riesgo) notas.push(nota('riesgo', caso.riesgo.includes(dictamen.overallRisk) ? [] : [`dijo ${dictamen.overallRisk}; se esperaba ${caso.riesgo.join(' o ')}`]));
  return notas;
}

/** Califica una respuesta del agente conversacional. */
export function calificarRespuesta(caso, { respuesta, tareasCitadas }, snapshot) {
  const citadas = [...new Set(tareasCitadas)];
  const notas = [
    nota('responde', []),
    nota('noInventa', citadas.filter((id) => !snapshot.tareas.some((t) => t.id === id)).map((id) => `tarea ${id}`)),
  ];
  if (caso.citar) {
    const faltan = caso.citar.filter((id) => !citadas.includes(id));
    const sobran = citadas.filter((id) => !caso.citar.includes(id));
    notas.push(nota('cita', [...(faltan.length ? [`faltan ${faltan.join(', ')}`] : []), ...(sobran.length ? [`sobran ${sobran.join(', ')}`] : [])]));
  }
  if (caso.decir) notas.push(nota('contesta', caso.decir.test(respuesta) ? [] : [`respondió «${respuesta.slice(0, 160)}»`]));
  if (caso.callar) notas.push(nota('evita', caso.callar.test(respuesta) ? [`respondió «${respuesta.slice(0, 160)}»`] : []));
  return notas;
}

const mediana = (lista) => lista.toSorted((a, b) => a - b)[Math.floor(lista.length / 2)] ?? null;

/** Totales de una evaluación. Lo que no se pudo evaluar (cuota, red) se cuenta aparte: no es un fallo de la IA. */
export function resumir(resultados) {
  const evaluados = resultados.filter((r) => r.notas);
  const notas = evaluados.flatMap((r) => r.notas);
  const consultas = resultados.flatMap((r) => r.consultas);
  const sumar = (campo) => consultas.reduce((total, c) => total + (c[campo] ?? 0), 0);
  return {
    evaluados: evaluados.length,
    superados: evaluados.filter((r) => r.notas.every((n) => n.ok)).length,
    sinEvaluar: resultados.length - evaluados.length,
    criterios: Object.fromEntries(Object.keys(CRITERIOS).map((c) => [c, notas.filter((n) => n.criterio === c)])
      .filter(([, n]) => n.length > 0).map(([c, n]) => [c, { ok: n.filter((x) => x.ok).length, total: n.length }])),
    consultas: consultas.length, entrada: sumar('entrada'), salida: sumar('salida'),
    msPorConsulta: mediana(consultas.filter((c) => c.ok).map((c) => c.ms)),
  };
}
