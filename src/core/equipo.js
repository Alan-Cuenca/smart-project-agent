import { createHash } from 'node:crypto';
import { ajustesDePersona } from './ajustes.js';

const porFecha = (a, b) => (Date.parse(a.fechaLimite) || Infinity) - (Date.parse(b.fechaLimite) || Infinity) || 0;

/**
 * Tareas abiertas de cada persona, con el correo al que avisarle. Manda el tablero. Quien no tiene
 * cuenta en él no puede figurar en las tarjetas: sus tareas son las que le dio el plan.
 *
 * @param {Object} snapshot
 * @param {Object} ajustes - Del proyecto: de ahí salen los correos.
 * @param {Object|null} registro - Plan del que nació el proyecto, si lo hubo.
 * @returns {{personas: {clave: string, nombre: string, correo: string|null, tareas: Object[]}[], sinPersona: number}}
 */
export function repartirTareas(snapshot, ajustes, registro = null) {
  const abiertas = snapshot.tareas.filter((t) => t.estado !== 'hecho').sort(porFecha);
  const delPlan = new Map((registro?.plan.tareas ?? []).map((t) => [registro.creacion?.tareas?.[t.clave], t.responsables]));
  const delTablero = snapshot.personas.map((p) => ({
    clave: p.id, nombre: p.nombre, correo: ajustesDePersona(ajustes.equipo, p)?.correo ?? null,
    tareas: abiertas.filter((t) => t.responsables.some((r) => r.id === p.id)),
  }));
  const correos = new Set(delTablero.map((p) => p.correo?.toLowerCase()).filter(Boolean));
  const personas = [
    ...delTablero,
    // Quien ya se unió al tablero no recibe dos correos.
    ...ajustes.externos.filter((e) => !correos.has(e.correo?.toLowerCase())).map(({ clave, nombre, correo }) => ({
      // Con prefijo, para que no coincida con el ID de nadie del tablero.
      clave: `plan:${clave}`, nombre, correo, tareas: abiertas.filter((t) => delPlan.get(t.id)?.includes(clave)),
    })),
  ];
  const repartidas = new Set(personas.flatMap((p) => p.tareas.map((t) => t.id)));
  return { personas, sinPersona: abiertas.filter((t) => !repartidas.has(t.id)).length };
}

/** Identifica lo que se revisó: si las tareas o la dirección cambian, la revisión deja de valer. */
export const revisionDe = (...partes) => createHash('sha256').update(JSON.stringify(partes)).digest('hex').slice(0, 24);
