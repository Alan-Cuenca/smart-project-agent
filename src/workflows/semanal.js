import { leerActividad } from '../codigo/index.js';
import { analizarCodigo, conCodigo } from '../core/discrepancias.js';
import { leerTablero } from './informes.js';

const SEMANA = 7 * 24 * 60 * 60 * 1000;

/** Lo que pasó en los últimos siete días y lo que viene en los siguientes. Solo cifras: no usa la IA. */
export async function prepararSemana(proyecto, { ahora = new Date() } = {}) {
  const [{ snapshot: tablero, avisos }, actividad] = await Promise.all([
    leerTablero(proyecto),
    leerActividad(proyecto).catch((error) => ({ error: error.message })),
  ]);
  const legible = actividad && !actividad.error;
  if (actividad?.error) avisos.push(`No se pudo leer el repositorio: ${actividad.error}`);
  const snapshot = legible ? conCodigo(tablero, analizarCodigo(tablero, actividad, proyecto.ajustes)) : tablero;

  const desde = ahora - SEMANA;
  const hasta = Number(ahora) + SEMANA;
  const completadas = snapshot.tareas.filter((t) => t.completadaEn && Date.parse(t.completadaEn) >= desde);
  const proximas = snapshot.tareas
    .filter((t) => t.estado !== 'hecho' && t.fechaLimite && !t.retrasada && Date.parse(t.fechaLimite) <= hasta)
    .sort((a, b) => Date.parse(a.fechaLimite) - Date.parse(b.fechaLimite));
  return {
    snapshot, completadas, proximas, avisos,
    commits: legible ? actividad.commits.filter((c) => Date.parse(c.fecha) >= desde).length : null,
  };
}
