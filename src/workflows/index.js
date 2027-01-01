import { leerActividad } from '../codigo/index.js';
import { registrarConsumo } from '../agents/consumo.js';
import { agentesPara } from '../agents/index.js';
import { conectorDe } from '../connectors/index.js';
import { snapshotDe } from '../core/snapshot.js';
import { analizarCodigo, conCodigo } from '../core/discrepancias.js';
import { filtrarPropuestas } from '../core/acciones.js';
import { correoConfigurado, enviarResultadoAuditoria } from '../notifications/mailer.js';

const alertasGraves = (alertas) => alertas.filter((a) => ['CRITICA', 'ALTA'].includes(a.severidad));

const dictamenSinTareasAbiertas = ({ metricas: { total }, codigo, alertas }) => {
  const discrepancias = codigo?.discrepancias?.length ?? 0;
  const graves = alertasGraves(alertas);
  const resumen = (total === 0
    ? 'El tablero no tiene tareas.'
    : `Tareas completadas: ${total} de ${total}. No hay cambios que proponer.`)
    + (discrepancias ? ` Discrepancias con el código: ${discrepancias}.` : '')
    + (graves.length ? ` ${graves.map((a) => a.mensaje).join(' ')}` : '');
  return {
    // Una tarea dada por hecha sin su código fusionado pone en duda el avance.
    overallRisk: graves.length || codigo?.discrepancias?.some((d) => d.tipo === 'HECHA_SIN_FUSIONAR') ? 'MEDIO' : 'BAJO',
    executiveSummary: resumen,
    actionItems: [],
  };
};

/** El código complementa al tablero: si no se puede leer, la auditoría sigue y lo deja anotado. */
async function leerCodigo(proyecto, snapshot, leer, log) {
  try {
    const actividad = await leer(proyecto);
    if (!actividad) return null;
    const codigo = analizarCodigo(snapshot, actividad, proyecto.ajustes);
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
 * @param {boolean} [opciones.notificar=false] - Envía las propuestas al gestor por correo, si está configurado.
 * @param {boolean} [opciones.notificarAlertas=false] - Le avisa también si no hay propuestas pero sí alertas graves.
 * @param {Object} [opciones.conector] - Sustituye al conector del proyecto (pruebas).
 * @param {Function} [opciones.leerActividad] - Sustituye a la lectura del repositorio (pruebas).
 * @param {Object} [opciones.agentes] - Sustituye a los agentes (pruebas).
 * @param {Function} [opciones.enviarCorreo] - Sustituye al envío de correo (pruebas).
 */
export async function auditarProyecto(repos, proyecto, opciones = {}) {
  const log = (mensaje) => console.log(`[Auditoría] [${proyecto.nombre}] ${mensaje}`);
  const auditoriaId = await repos.auditorias.iniciar(proyecto.id);

  let resultado;
  try {
    const conector = opciones.conector ?? conectorDe(proyecto);
    const agentes = opciones.agentes ?? agentesPara(proyecto);

    log(`Leyendo datos de "${conector.tipo}"...`);
    const tablero = snapshotDe(proyecto, await conector.obtenerDatos());
    const { total, retrasadas, porcentajeAvance } = tablero.metricas;
    log(`${total} tareas, ${retrasadas} retrasadas, ${porcentajeAvance}% de avance.`);

    const snapshot = conCodigo(tablero, await leerCodigo(proyecto, tablero, opciones.leerActividad ?? leerActividad, log));
    for (const { severidad, mensaje } of snapshot.alertas) log(`Alerta ${severidad}: ${mensaje}`);

    let revision = null;
    let dictamen;
    if (snapshot.metricas.abiertas === 0) {
      // Sin nada que corregir, la IA solo podría gastar cuota o inventar acciones.
      log('No hay tareas abiertas: no se consulta a los agentes.');
      dictamen = dictamenSinTareasAbiertas(snapshot);
    } else {
      await registrarConsumo(repos, { operacion: 'auditoria', proyectoId: proyecto.id }, async () => {
        log('Ejecutor analizando...');
        const propuesta = await agentes.analizarPlanificacion(snapshot, proyecto);
        log('Revisor contrastando con los datos reales...');
        revision = await agentes.revisarPropuesta(propuesta, snapshot, proyecto, conector.capacidades);
        log('Aprobador preparando el dictamen...');
        dictamen = await agentes.evaluarAprobacion(revision, snapshot, proyecto, conector.capacidades);
      });
    }

    const { validas, descartadas } = filtrarPropuestas(dictamen, revision, snapshot, conector.capacidades);
    for (const { codigo, motivo } of descartadas) log(`Propuesta ${codigo} descartada: ${motivo}`);

    const acciones = await repos.auditorias.completar(auditoriaId, {
      snapshot, dictamen: { ...dictamen, descartadas }, acciones: validas,
    });
    log(`Completada: ${acciones.length} propuesta(s) pendiente(s), ${descartadas.length} descartada(s).`);
    resultado = { auditoriaId, snapshot, revision, dictamen, acciones, descartadas };
  } catch (error) {
    await repos.auditorias.fallar(auditoriaId, error.message);
    throw error;
  }

  // Un fallo del correo no invalida la auditoría, que ya está guardada.
  let correoEnviado = false;
  let errorCorreo = null;
  const enviarCorreo = opciones.enviarCorreo ?? (correoConfigurado() ? enviarResultadoAuditoria : null);
  const alertas = alertasGraves(resultado.snapshot.alertas);
  if (opciones.notificar && enviarCorreo && (resultado.acciones.length > 0 || (opciones.notificarAlertas && alertas.length > 0))) {
    try {
      await enviarCorreo(proyecto, { dictamen: resultado.dictamen, acciones: resultado.acciones, alertas });
      correoEnviado = true;
    } catch (error) {
      errorCorreo = error.message;
      console.error(`[Auditoría] [${proyecto.nombre}] No se pudo enviar el correo: ${error.message}`);
    }
  }
  return { ...resultado, correoEnviado, errorCorreo };
}
