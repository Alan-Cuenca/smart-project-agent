import { conectorDe } from '../connectors/index.js';
import { mismoValor, motivoInvalidez, valorActual, yaEstaAplicada } from './acciones.js';
import { enSimulacion } from './simulacion.js';
import { snapshotDe } from './snapshot.js';

const POR_DECIDIR = ['PENDIENTE', 'FALLIDA'];

/** Solo decide el gestor del proyecto o un administrador. */
export const puedeGestionar = (usuario, emailGestor) =>
  usuario.esAdmin || usuario.email === emailGestor.toLowerCase();

/**
 * Descarta una propuesta sin tocar el tablero.
 * @returns {Promise<boolean>} false si ya estaba resuelta.
 */
export const rechazarAccion = (repos, accion, usuario, motivo = null) =>
  repos.acciones.transicion(accion.id, { desde: POR_DECIDIR, a: 'RECHAZADA', usuario, detalle: motivo });

/** Los comentarios se publican con la cuenta del token: sin esto parecerían escritos por esa persona. */
const firmar = (accion) => (accion.tipo === 'COMENTAR'
  ? { ...accion, comentario: `${accion.comentario}\n\n— Smart Project Agent, con la aprobación del gestor` }
  : accion);

/**
 * Aprueba una propuesta y la aplica en la aplicación de origen.
 *
 * Pasar a EJECUTANDO es la reserva: dos aprobaciones simultáneas no pueden aplicar
 * el cambio dos veces. Antes de escribir se releen los datos, porque el tablero
 * pudo cambiar desde la auditoría y el gestor decidió viendo el valor anterior.
 *
 * En simulación hace las mismas comprobaciones, pero no escribe. Es el único punto que modifica
 * una aplicación, así que vale para todas.
 *
 * @param {Object} [opciones]
 * @param {boolean} [opciones.simular] - Simula aunque el proyecto ya no esté en simulación.
 * @param {Object} [opciones.conector] - Sustituye al conector del proyecto (pruebas).
 * @returns {Promise<boolean>} false si ya estaba resuelta. El resultado queda en la propuesta.
 */
export async function aprobarAccion(repos, propuesta, usuario, opciones = {}) {
  const reservada = await repos.acciones.transicion(propuesta.id, {
    desde: POR_DECIDIR, a: 'EJECUTANDO', evento: 'APROBADA', usuario,
  });
  if (!reservada) return false;

  const cerrar = (estado, detalle = null) =>
    repos.acciones.transicion(propuesta.id, { desde: ['EJECUTANDO'], a: estado, detalle });

  const { accion } = propuesta;
  let escribiendo = false;
  try {
    const proyecto = await repos.proyectos.obtener(propuesta.proyectoId);
    const conector = opciones.conector ?? conectorDe(proyecto);
    const snapshot = snapshotDe(proyecto, await conector.obtenerDatos());

    const motivo = motivoInvalidez(accion, snapshot, conector.capacidades);
    if (motivo) await cerrar('OBSOLETA', `No se aplicó: ${motivo}.`);
    else if (yaEstaAplicada(accion, snapshot)) await cerrar('APLICADA', 'La tarea ya tenía este valor.');
    else if (!mismoValor(valorActual(accion, snapshot), propuesta.valorPrevio)) {
      await cerrar('OBSOLETA', 'No se aplicó: alguien cambió la tarea después de la auditoría.');
    } else if (opciones.simular || enSimulacion(proyecto)) {
      await cerrar('SIMULADA', 'Simulación: se comprobó que el cambio es válido, pero no se envió a la aplicación.');
    } else {
      escribiendo = true;
      await conector.aplicarAccion(firmar(accion));
      await cerrar('APLICADA');
    }
  } catch (error) {
    console.error(`[Decisión] Falló ${propuesta.codigo}: ${error.message}`);
    // Sin código HTTP no hubo respuesta: el cambio pudo llegar a aplicarse.
    const incierto = escribiendo && !error.status;
    await cerrar('FALLIDA', incierto
      ? `${error.message}. No se sabe si el cambio llegó a aplicarse: revisa la tarea antes de reintentar.`
      : error.message);
  }
  return true;
}
