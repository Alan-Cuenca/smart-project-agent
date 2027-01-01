import dotenv from 'dotenv';
import { abrirRepositorios } from './src/db/index.js';
import { ejecutarPendientes, forzarTarea, NOMBRES_TAREAS } from './src/workflows/programadas.js';

/**
 * Tareas programadas desde fuera del servidor, por ejemplo con GitHub Actions o cron.
 *   node tareas.js            Hace lo que toque ahora y no se haya hecho hoy. Se puede repetir sin riesgo.
 *   node tareas.js diaria     Audita ya todos los proyectos que tengan activa la auditoría diaria.
 *   node tareas.js semanal    Envía ya el informe semanal.
 *   node tareas.js equipo     Envía ya a cada persona sus pendientes, si hoy no los recibió.
 * Termina con error si alguna falla, para que quede a la vista.
 */
const tarea = process.argv[2];
const mostrar = console.log;
// Los registros de un repositorio público los lee cualquiera: ahí no se nombran las tareas del tablero.
if (process.env.GITHUB_ACTIONS === 'true') console.log = () => {};
let codigo = 0;
try {
  if (tarea && !NOMBRES_TAREAS.includes(tarea)) throw new Error(`Uso: node tareas.js [${NOMBRES_TAREAS.join(' | ')}]`);
  dotenv.config({ quiet: true });
  const repos = await abrirRepositorios();
  const { hechas, fallidas } = tarea ? await forzarTarea(repos, tarea) : await ejecutarPendientes(repos, { exigir: true });
  mostrar(`Tareas hechas: ${hechas}. Con problemas: ${fallidas}.`);
  if (fallidas > 0) codigo = 1;
} catch (error) {
  console.error(`No se pudieron ejecutar las tareas: ${error.message}`);
  codigo = 1;
}
// Si una petición superó su límite puede seguir abierta y retener el proceso.
process.exit(codigo);
