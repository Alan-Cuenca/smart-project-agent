import { leerActividad } from '../codigo/index.js';
import { agentesPara } from '../agents/index.js';
import { crearConector } from '../connectors/index.js';
import { construirSnapshot } from '../core/snapshot.js';
import { analizarCodigo } from '../core/discrepancias.js';
import { filtrarPropuestas } from '../core/acciones.js';
import { enviarSolicitudAprobacion } from '../notifications/mailer.js';

const dictamenSinTareasAbiertas = (proyecto, { metricas: { total }, codigo }) => {
  const discrepancias = codigo?.discrepancias?.length ?? 0;
  const resumen = (total === 0
    ? 'El tablero no tiene tareas.'
    : `Tareas completadas: ${total} de ${total}. No hay cambios que proponer.`)
    + (discrepancias ? ` Discrepancias con el código: ${discrepancias}.` : '');
  return {
    // Una tarea dada por hecha sin su código fusionado pone en duda el avance.
    overallRisk: codigo?.discrepancias?.some((d) => d.tipo === 'HECHA_SIN_FUSIONAR') ? 'MEDIO' : 'BAJO',
    executiveSummary: resumen,
    actionItems: [],
    emailSubject: `${proyecto.nombre}: sin tareas abiertas`,
    emailBodyMarkdown: resumen,
  };
};

/** El código complementa al tablero: si no se puede leer, la auditoría sigue y lo deja anotado. */
async function leerCodigo(proyecto, snapshot, leer, log) {
  try {
    const actividad = await leer(proyecto);
    if (!actividad) return null;
    const codigo = analizarCodigo(snapshot, actividad);
    log(`Código: ${codigo.commits} commits recientes, ${codigo.discrepancias.length} discrepancia(s) con el tablero.`);
    return codigo;
  } catch (error) {
    log(`No se pudo leer el código: ${error.message}`);
    return { error: error.message };
  }
}

/**
 * Audita un proyecto: Conector -> Ejecutor -> Revisor -> Aprobador -> validación -> base de datos.
 * Las propuestas quedan pendientes; aquí nunca se modifica la aplicación de origen.
 *
 * @param {Object} repos - Repositorios de `src/db`.
 * @param {Object} proyecto
 * @param {Object} [opciones]
 * @param {boolean} [opciones.notificar=false] - Envía las propuestas al gestor por correo.
 * @param {Object} [opciones.conector] - Sustituye al conector del proyecto (pruebas).
 * @param {Function} [opciones.leerActividad] - Sustituye a la lectura del repositorio (pruebas).
 * @param {Object} [opciones.agentes] - Sustituye a los agentes (pruebas).
 * @param {Function} [opciones.enviarCorreo] - Sustituye al envío de correo (pruebas).
 */
export async function auditarProyecto(repos, proyecto, opciones = {}) {
  const log = (mensaje) => console.log(`[Auditoría] [${proyecto.nombre}] ${mensaje}`);
  const auditoriaId = repos.auditorias.iniciar(proyecto.id);

  let resultado;
  try {
    const conector = opciones.conector ?? crearConector(proyecto.fuente);
    const agentes = opciones.agentes ?? agentesPara(proyecto);

    log(`Leyendo datos de "${conector.tipo}"...`);
    const snapshot = construirSnapshot(await conector.obtenerDatos(), proyecto.mapaEstados);
    const { total, retrasadas, porcentajeAvance } = snapshot.metricas;
    log(`${total} tareas, ${retrasadas} retrasadas, ${porcentajeAvance}% de avance.`);

    snapshot.codigo = await leerCodigo(proyecto, snapshot, opciones.leerActividad ?? leerActividad, log);

    let revision = null;
    let dictamen;
    if (snapshot.metricas.abiertas === 0) {
      // Sin nada que corregir, la IA solo podría gastar cuota o inventar acciones.
      log('No hay tareas abiertas: no se consulta a los agentes.');
      dictamen = dictamenSinTareasAbiertas(proyecto, snapshot);
    } else {
      log('Ejecutor analizando...');
      const propuesta = await agentes.analizarPlanificacion(snapshot, proyecto);
      log('Revisor contrastando con los datos reales...');
      revision = await agentes.revisarPropuesta(propuesta, snapshot, proyecto, conector.capacidades);
      log('Aprobador preparando el dictamen...');
      dictamen = await agentes.evaluarAprobacion(revision, snapshot, proyecto, conector.capacidades);
    }

    const { validas, descartadas } = filtrarPropuestas(dictamen, revision, snapshot, conector.capacidades);
    for (const { codigo, motivo } of descartadas) log(`Propuesta ${codigo} descartada: ${motivo}`);

    const acciones = repos.auditorias.completar(auditoriaId, {
      snapshot, dictamen: { ...dictamen, descartadas }, acciones: validas,
    });
    log(`Completada: ${acciones.length} propuesta(s) pendiente(s), ${descartadas.length} descartada(s).`);
    resultado = { auditoriaId, snapshot, revision, dictamen, acciones, descartadas };
  } catch (error) {
    repos.auditorias.fallar(auditoriaId, error.message);
    throw error;
  }

  // Un fallo del correo no invalida la auditoría, que ya está guardada.
  let correoEnviado = false;
  if (opciones.notificar && resultado.acciones.length > 0) {
    try {
      await (opciones.enviarCorreo ?? enviarSolicitudAprobacion)(proyecto, resultado.dictamen, resultado.acciones);
      correoEnviado = true;
    } catch (error) {
      console.error(`[Auditoría] [${proyecto.nombre}] No se pudo enviar el correo: ${error.message}`);
    }
  }
  return { ...resultado, correoEnviado };
}
