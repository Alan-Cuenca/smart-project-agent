import { estadoIA } from '../agents/index.js';
import { aDia, instanteEn } from '../core/fechas.js';
import { correoConfigurado, enviarInformeSemanal } from '../notifications/mailer.js';
import { enSimulacion } from '../core/simulacion.js';
import { avisarPendientes } from './correosEquipo.js';
import { auditarProyecto } from './index.js';
import { describirSeguimiento } from '../core/seguimiento.js';
import { prepararSeguimiento } from './seguimiento.js';
import { prepararSemana } from './semanal.js';

const CADA_MINUTO = 60_000;
/** Tareas y su programación en los ajustes. `ejecutar` devuelve un detalle si algo secundario falló. */
const TAREAS = {
  diaria: { nombre: 'Auditoría diaria', dias: (p) => p.dias, ejecutar: auditoriaDiaria },
  semanal: { nombre: 'Informe semanal', dias: (p) => [p.dia], ejecutar: informeSemanal },
  // En simulación no se escribe a terceros.
  equipo: { nombre: 'Pendientes del equipo', dias: (p) => [p.dia], ejecutar: avisarPendientes, aplica: (proyecto) => !enSimulacion(proyecto) },
};
export const NOMBRES_TAREAS = Object.keys(TAREAS);

/** Audita y avisa al gestor solo si hay algo que decidir o una alerta grave. */
async function auditoriaDiaria(repos, proyecto, opciones) {
  const { errorCorreo } = await (opciones.auditar ?? auditarProyecto)(repos, proyecto, { notificar: true, notificarAlertas: true });
  // No es motivo para reintentar: repetiría la auditoría, que ya está guardada.
  return errorCorreo && `La auditoría se completó, pero el correo no se envió: ${errorCorreo}`;
}

/** Resumen de la semana, calculado sin IA. */
async function informeSemanal(repos, proyecto, opciones) {
  const [semana, seguimiento] = await Promise.all([prepararSemana(proyecto), prepararSeguimiento(repos, proyecto)]);
  const frase = seguimiento && describirSeguimiento(seguimiento.resumen);
  if (frase) semana.avisos.unshift(frase);
  await (opciones.enviarInforme ?? enviarInformeSemanal)(proyecto, semana);
}

const estaActiva = (tarea, proyecto) => proyecto.ajustes.programacion[tarea].activa;
const aplica = (tarea, proyecto) => TAREAS[tarea].aplica?.(proyecto) ?? true;

/** Instante en que toca la tarea hoy, en la zona del proyecto, o null si hoy no toca. */
function venceHoy(tarea, { ajustes: { programacion, zona } }, ahora) {
  const plan = programacion[tarea];
  const dia = aDia(ahora, zona);
  if (!estaActiva(tarea, { ajustes: { programacion } }) || !TAREAS[tarea].dias(plan).includes(new Date(dia).getUTCDay())) return null;
  return { dia, instante: instanteEn(dia, plan.hora, zona) };
}

/** Qué le falta al servidor para hacer la tarea, o null. Sin ello no se intenta: fallaría todos los días. */
export function loQueFalta(tarea, proyecto, opciones = {}) {
  // El único resultado del informe es su correo.
  if (tarea === 'semanal') return opciones.enviarInforme || correoConfigurado() ? null : 'No hay correo configurado: completa las variables SMTP_*.';
  if (tarea === 'equipo') return opciones.abrir || correoConfigurado() ? null : 'No hay correo configurado: completa las variables SMTP_*.';
  if (opciones.auditar || proyecto.fuente.tipo === 'demo') return null;
  return estadoIA().motivo ?? null;
}

async function ejecutar(repos, proyecto, tarea, dia, opciones) {
  const { nombre } = TAREAS[tarea];
  console.log(`[Tareas] [${proyecto.nombre}] ${nombre}...`);
  try {
    const falta = loQueFalta(tarea, proyecto, opciones);
    if (falta) throw new Error(falta);
    const aviso = await TAREAS[tarea].ejecutar(repos, proyecto, opciones);
    await repos.tareas.terminar(proyecto.id, tarea, dia, { estado: 'COMPLETADA', detalle: aviso || null });
    if (aviso) console.error(`[Tareas] [${proyecto.nombre}] ${aviso}`);
    return !aviso;
  } catch (error) {
    await repos.tareas.terminar(proyecto.id, tarea, dia, { estado: 'FALLIDA', detalle: error.message });
    console.error(`[Tareas] [${proyecto.nombre}] ${nombre} falló: ${error.message}`);
    return false;
  }
}

/**
 * Ejecuta lo que toque en este momento en cada proyecto. La base reserva cada tarea por día, así que
 * pueden llamarla varios procesos (el servidor, GitHub Actions...) sin repetir auditorías ni correos.
 * Si a su hora no había nada en marcha, se hace más tarde ese mismo día; si falló, se reintenta.
 *
 * @param {boolean} [opciones.exigir=false] - Da por fallida la tarea a la que le falte configuración, en vez de
 *   pasarla por alto. Así se nota cuando nadie más la va a hacer.
 * @returns {Promise<{hechas: number, fallidas: number}>}
 */
export async function ejecutarPendientes(repos, { ahora = new Date(), tareas = NOMBRES_TAREAS, exigir = false, ...opciones } = {}) {
  const cuenta = { hechas: 0, fallidas: 0 };
  // De una en una: varias auditorías a la vez agotarían antes la cuota de la IA.
  for (const proyecto of await repos.proyectos.listar()) {
    for (const tarea of tareas.filter((t) => aplica(t, proyecto)).filter((t) => exigir || !loQueFalta(t, proyecto, opciones))) {
      const toca = venceHoy(tarea, proyecto, ahora);
      if (!toca || toca.instante > ahora || !await repos.tareas.reservar(proyecto.id, tarea, toca.dia)) continue;
      cuenta[await ejecutar(repos, proyecto, tarea, toca.dia, { ahora, ...opciones }) ? 'hechas' : 'fallidas']++;
    }
  }
  return cuenta;
}

/** Ejecuta una tarea ahora en los proyectos que la tienen activa, sin mirar la hora ni si ya se hizo hoy. */
export async function forzarTarea(repos, tarea, { ahora = new Date(), ...opciones } = {}) {
  const cuenta = { hechas: 0, fallidas: 0 };
  for (const proyecto of await repos.proyectos.listar()) {
    if (!estaActiva(tarea, proyecto) || !aplica(tarea, proyecto)) continue;
    const falta = loQueFalta(tarea, proyecto, opciones);
    if (falta) throw new Error(falta);
    const dia = aDia(ahora, proyecto.ajustes.zona);
    await repos.tareas.reservar(proyecto.id, tarea, dia, { forzar: true });
    cuenta[await ejecutar(repos, proyecto, tarea, dia, { ahora, ...opciones }) ? 'hechas' : 'fallidas']++;
  }
  return cuenta;
}

/**
 * Da por pasadas las horas de hoy que ya quedaron atrás. Se usa al crear un proyecto o cambiar su
 * horario: guardar "08:00" a las 10:00 no debe lanzar una auditoría en ese momento.
 */
export async function omitirPasadas(repos, proyecto, ahora = new Date()) {
  for (const tarea of NOMBRES_TAREAS) {
    const toca = venceHoy(tarea, proyecto, ahora);
    if (toca && toca.instante <= ahora) await repos.tareas.omitir(proyecto.id, tarea, toca.dia);
  }
}

/** "no" cuando otro servicio llama a `node tareas.js`. CRON_*=off es la forma anterior. */
export const tareasEnServidor = () => {
  const valor = (nombre) => process.env[nombre]?.trim().toLowerCase();
  return !['no', 'false', 'off', '0'].includes(valor('TAREAS_PROGRAMADAS'))
    && !(valor('CRON_AUDITORIA_DIARIA') === 'off' && valor('CRON_REPORTE_SEMANAL') === 'off');
};

/** Revisa cada minuto si toca algo. @returns {() => void} Función que lo detiene. */
export function iniciarTareas(repos) {
  if (!tareasEnServidor()) {
    console.log('[Tareas] Desactivadas en este servidor.');
    return () => {};
  }
  let ocupado = false;
  const revisar = async () => {
    if (ocupado) return;
    ocupado = true;
    try {
      await ejecutarPendientes(repos);
    } catch (error) {
      console.error(`[Tareas] No se pudieron revisar: ${error.message}`);
    } finally {
      ocupado = false;
    }
  };
  revisar();
  const reloj = setInterval(revisar, CADA_MINUTO);
  return () => clearInterval(reloj);
}
