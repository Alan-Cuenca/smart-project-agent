import { crearConector } from '../connectors/index.js';
import { mismoValor, motivoInvalidez, valorActual, yaEstaAplicada } from './acciones.js';
import { construirSnapshot } from './snapshot.js';

const POR_DECIDIR = ['PENDIENTE', 'FALLIDA'];

/** Solo decide el gestor del proyecto o un administrador. */
export const puedeGestionar = (usuario, emailGestor) =>
  usuario.esAdmin || usuario.email === emailGestor.toLowerCase();

/**
 * Descarta una propuesta sin tocar el tablero.
 * @returns {boolean} false si ya estaba resuelta.
 */
export const rechazarAccion = (repos, accion, usuario, motivo = null) =>
  repos.acciones.transicion(accion.id, { desde: POR_DECIDIR, a: 'RECHAZADA', usuario, detalle: motivo });

/**
 * Aprueba una propuesta y la aplica en la aplicación de origen.
 *
 * Pasar a EJECUTANDO es la reserva: dos aprobaciones simultáneas no pueden aplicar
 * el cambio dos veces. Antes de escribir se releen los datos, porque el tablero
 * pudo cambiar desde la auditoría y el gestor decidió viendo el valor anterior.
 *
 * @param {Object} [opciones]
 * @param {Object} [opciones.conector] - Sustituye al conector del proyecto (pruebas).
 * @returns {Promise<boolean>} false si ya estaba resuelta. El resultado queda en la propuesta.
 */
export async function aprobarAccion(repos, propuesta, usuario, opciones = {}) {
  const reservada = repos.acciones.transicion(propuesta.id, {
    desde: POR_DECIDIR, a: 'EJECUTANDO', evento: 'APROBADA', usuario,
  });
  if (!reservada) return false;

  const cerrar = (estado, detalle = null) =>
    repos.acciones.transicion(propuesta.id, { desde: ['EJECUTANDO'], a: estado, detalle });

  const { accion } = propuesta;
  let escribiendo = false;
  try {
    const proyecto = repos.proyectos.obtener(propuesta.proyectoId);
    const conector = opciones.conector ?? crearConector(proyecto.fuente);
    const snapshot = construirSnapshot(await conector.obtenerDatos(), proyecto.mapaEstados);

    const motivo = motivoInvalidez(accion, snapshot, conector.capacidades);
    if (motivo) cerrar('OBSOLETA', `No se aplicó: ${motivo}.`);
    else if (yaEstaAplicada(accion, snapshot)) cerrar('APLICADA', 'La tarea ya tenía este valor.');
    else if (!mismoValor(valorActual(accion, snapshot), propuesta.valorPrevio)) {
      cerrar('OBSOLETA', 'No se aplicó: alguien cambió la tarea después de la auditoría.');
    } else {
      escribiendo = true;
      await conector.aplicarAccion(accion);
      cerrar('APLICADA');
    }
  } catch (error) {
    console.error(`[Decisión] Falló ${propuesta.codigo}: ${error.message}`);
    // Sin código HTTP no hubo respuesta: el cambio pudo llegar a aplicarse.
    const incierto = escribiendo && !error.status;
    cerrar('FALLIDA', incierto
      ? `${error.message}. No se sabe si el cambio llegó a aplicarse: revisa la tarea antes de reintentar.`
      : error.message);
  }
  return true;
}
