const MAX_DESCRIPCION = 600;
const MAX_DISCREPANCIAS = 40;

/** Discrepancias en el formato breve que leen los agentes. */
export const discrepanciasPara = (snapshot) => (snapshot.codigo?.discrepancias ?? []).slice(0, MAX_DISCREPANCIAS)
  .map(({ tipo, tareaId, mensaje, evidencia, porNombre }) => ({
    tipo, tareaId, mensaje, evidencia: evidencia?.texto,
    // Sin una mención explícita, la relación entre tarea y código es solo probable.
    ...(porNombre && { relacionProbable: true }),
  }));

/**
 * Lo que un agente necesita del snapshot. Las tareas terminadas ya cuentan en las métricas
 * y no admiten cambios: enviarlas solo gastaría cuota en proyectos grandes.
 */
export function contextoPara(snapshot) {
  const { codigo, tareas, ...resto } = snapshot;
  return {
    ...resto,
    tareas: tareas.filter((t) => t.estado !== 'hecho').map(({ referencias, enlaces, descripcion, ...t }) => ({
      ...t, descripcion: descripcion.slice(0, MAX_DESCRIPCION),
    })),
    ...(codigo && !codigo.error && {
      codigo: {
        commitsUltimas4Semanas: codigo.commits,
        commitsPorPersona: codigo.personas,
        prsAbiertos: codigo.prsAbiertos.length,
        discrepancias: discrepanciasPara(snapshot),
      },
    }),
  };
}
