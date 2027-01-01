import { ajustarPlan, generarPlan } from '../agents/planificador.js';
import { compararPlanes } from '../core/cambiosPlan.js';
import { calcularCronograma } from '../core/cronograma.js';
import { planDesdePlantilla } from '../core/plantillas.js';

/**
 * Propone el plan de un proyecto a partir de su descripción. No guarda ni crea nada.
 *
 * @param {Object} datos - Nombre, descripción, fechas, equipo y calendario.
 * @param {string} [datos.plantilla='software'] - Punto de partida.
 */
export async function proponerPlan({ plantilla = 'software', ...datos }, generar = generarPlan) {
  const base = planDesdePlantilla(plantilla, datos);
  if (!base.descripcion) throw new Error('Describe el proyecto para que el agente pueda planificarlo.');
  const { plan, comentario, avisos = [] } = await generar(base);
  return { plan, comentario, avisos, cronograma: calcularCronograma(plan) };
}

/** Propone un cambio sobre un plan y detalla qué cambiaría. Quien lo pide decide si lo guarda. */
export async function proponerAjuste(plan, peticion, ajustar = ajustarPlan) {
  const { plan: nuevo, comentario, avisos = [] } = await ajustar(plan, peticion);
  return {
    plan: nuevo,
    comentario,
    avisos,
    cambios: compararPlanes(plan, nuevo),
    finAnterior: calcularCronograma(plan).fin,
    cronograma: calcularCronograma(nuevo),
  };
}
