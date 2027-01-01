import { conectorDe } from '../connectors/index.js';
import { revisionDe } from '../core/equipo.js';
import { instanteEn } from '../core/fechas.js';
import { calcularSeguimiento } from '../core/seguimiento.js';
import { leerTablero } from './informes.js';

const INTENTOS = 3;
const ESPERA_CUOTA_MS = 10_000;
const ESPERA_FALLO_MS = 3000;
const esperarMs = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const rechazar = (mensaje) => Object.assign(new Error(mensaje), { estadoHttp: 409 });

/**
 * Cómo va un proyecto respecto a su plan y qué fechas habría que mover. Solo lee.
 * @returns {Promise<Object|null>} null si el proyecto no nació de un plan.
 */
export async function prepararSeguimiento(repos, proyecto, { dias, ahora = new Date(), conector = conectorDe(proyecto) } = {}) {
  const registro = await repos.planes.deProyecto(proyecto.id);
  if (!registro) return null;
  const { snapshot, avisos } = await leerTablero(proyecto, conector);
  const seguimiento = calcularSeguimiento({ registro, snapshot, dias, ahora });
  const cambios = seguimiento.tareas.filter((t) => t.propuesta)
    .map((t) => ({ clave: t.clave, tareaId: registro.creacion.tareas[t.clave], nombre: t.nombre, antes: t.actual, despues: t.propuesta }));
  return {
    ...seguimiento, avisos, cambios, zona: snapshot.zona, puedeMover: Boolean(conector.reprogramar),
    // Si algo cambia en el tablero después de revisarlo, la propuesta ya no es la misma.
    revision: revisionDe(cambios, seguimiento.resumen.fin, seguimiento.resumen.entrega),
  };
}

/** Repetir un cambio de fecha no duplica nada, así que se puede insistir ante cualquier fallo pasajero. */
async function insistir(hacer, esperar) {
  for (let i = 1; ; i++) {
    try { return await hacer(); } catch (error) {
      const pasajero = error.status === undefined || error.status === 429 || error.status >= 500;
      if (!pasajero || i === INTENTOS) throw error;
      await esperar(error.status === 429 ? ESPERA_CUOTA_MS : ESPERA_FALLO_MS);
    }
  }
}

/**
 * Mueve en el tablero las fechas que el gestor revisó. Responde al reservarlo y sigue en segundo
 * plano. Si se corta, basta con volver a empezar: lo ya movido no aparece en la nueva propuesta.
 *
 * @param {Object} opciones
 * @param {string} opciones.revision - La de la propuesta que se vio.
 * @param {boolean} opciones.moverEntrega - Acepta que la entrega pase al nuevo final.
 * @returns {Promise<{fin: Promise<void>}>}
 */
export async function iniciarReplan(repos, proyecto, { dias, revision, moverEntrega, usuario, conector = conectorDe(proyecto), ahora, esperar = esperarMs }) {
  const s = await prepararSeguimiento(repos, proyecto, { dias, ahora, conector });
  if (!s?.puedeMover) throw rechazar('En este proyecto no se pueden mover las fechas desde aquí.');
  if (s.revision !== revision) throw rechazar('El tablero cambió mientras revisabas la propuesta. Compruébala otra vez antes de aplicarla.');
  if (s.cambios.length === 0) throw rechazar('No hay ninguna fecha que mover.');
  const { fin, diasFueraDePlazo } = s.resumen;
  if (diasFueraDePlazo > 0 && !moverEntrega) throw rechazar('Con estas fechas el proyecto termina después de la entrega. Acepta moverla o reduce el trabajo pendiente.');

  const id = await repos.replanes.iniciar(proyecto.id, { cambios: s.cambios, entrega: diasFueraDePlazo > 0 ? fin : null, usuario });
  if (!id) throw rechazar('Ya se están moviendo las fechas de este proyecto.');

  const trabajar = async () => {
    const fallidos = [];
    let hechos = 0;
    for (const { tareaId, nombre, antes, despues } of s.cambios) {
      try {
        await insistir(() => conector.reprogramar(tareaId, {
          ...(despues.inicio !== antes.inicio && { inicio: instanteEn(despues.inicio, '09:00', s.zona).toISOString() }),
          limite: instanteEn(despues.fin, '23:59', s.zona).toISOString(),
        }), esperar);
        hechos++;
      } catch (error) {
        console.error(`[Plan] [${proyecto.nombre}] ${nombre}: ${error.message}`);
        fallidos.push(nombre);
        // Sin credenciales válidas fallarían todas.
        if (error.status === 401) break;
      }
      await repos.replanes.avanzar(id, hechos);
    }
    await repos.replanes.terminar(id, {
      hechos, error: hechos === s.cambios.length ? null : `No se pudo mover ${fallidos.slice(0, 3).map((n) => `«${n}»`).join(', ')}${fallidos.length > 3 ? ' y otras' : ''}.`,
    });
  };
  // Si falla la propia base, pasado el margen se da por interrumpida.
  return { fin: trabajar().catch((error) => console.error(`[Plan] [${proyecto.nombre}] ${error.message}`)) };
}
