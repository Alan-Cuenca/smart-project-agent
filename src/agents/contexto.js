import { enZona } from '../core/fechas.js';

const MAX_DESCRIPCION = 600;
const MAX_DISCREPANCIAS = 40;

/**
 * Datos en JSON para un agente, con las fechas en la hora del proyecto. En UTC, una tarea que vence
 * el 27 por la noche parece del 28, y el agente lo repite en sus textos.
 */
export const aTexto = (datos, zona, sangria) => JSON.stringify(datos, (_, valor) =>
  (typeof valor === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(valor) ? enZona(valor, zona) : valor), sangria);

/** Discrepancias en el formato breve que leen los agentes. */
export const discrepanciasPara = (snapshot) => (snapshot.codigo?.discrepancias ?? []).slice(0, MAX_DISCREPANCIAS)
  .map(({ tipo, tareaId, mensaje, evidencia, porNombre }) => ({
    tipo, tareaId, mensaje, evidencia: evidencia?.texto,
    // Sin una mención explícita, la relación entre tarea y código es solo probable.
    ...(porNombre && { relacionProbable: true }),
  }));

/** Reglas del proyecto que comparten los agentes que proponen o revisan cambios. El código las vuelve a comprobar. */
export function reglasDelProyecto({ entrega, zona }) {
  const reglas = [
    'Las `alertas` ya fueron calculadas por el sistema: atiéndelas por severidad (CRITICA, ALTA, MEDIA, INFO) y no contradigas sus cifras.',
    'Ten en cuenta el `rol` de cada persona al proponer responsables. Nunca asignes tareas a quien tenga `asignable: false`.',
    'Una tarea ya retrasada es más urgente que otra que todavía no ha vencido, aunque esta venza pronto.',
    `Las fechas están en la hora del proyecto (${zona}): cita el día tal como aparece.`,
  ];
  if (entrega?.diasRestantes < 0) {
    reglas.push(`La entrega era el ${entrega.dia} y ya pasó: no propongas cambios de fecha; recomienda acordar una entrega nueva.`);
  } else if (entrega) {
    reglas.push(`El proyecto se entrega el ${entrega.dia}: ninguna fecha propuesta puede ser posterior.`);
  }
  return reglas;
}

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
