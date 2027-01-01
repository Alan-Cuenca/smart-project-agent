import { conectorDe } from '../connectors/index.js';
import { aDia, sumarDias } from '../core/fechas.js';
import { repartirTareas, revisionDe } from '../core/equipo.js';
import { snapshotDe } from '../core/snapshot.js';
import { abrirEnvios } from '../notifications/mailer.js';
import { correoPendientes, correoTareas } from '../notifications/plantillas.js';

export const TIPOS_CORREO = ['tareas', 'pendientes'];

/** Separa lo abierto según lo que corre prisa. Los días son los del proyecto. */
function clasificar(tareas, zona, ahora) {
  const limite = sumarDias(aDia(ahora, zona), 7);
  const pronto = (t) => [t.fechaInicio, t.fechaLimite].some((f) => f && aDia(f, zona) <= limite);
  return {
    retrasadas: tareas.filter((t) => t.retrasada),
    semana: tareas.filter((t) => !t.retrasada && pronto(t)),
    despues: tareas.filter((t) => !t.retrasada && !pronto(t)),
  };
}

/**
 * Redacta el correo de cada persona con sus tareas abiertas y las de nadie más. No usa la IA.
 * @param {'tareas'|'pendientes'} tipo - Todas con su detalle, o lo pendiente ordenado por urgencia.
 */
export async function prepararCorreos(repos, proyecto, tipo, { nota = '', ahora = new Date() } = {}) {
  const [datos, registro] = await Promise.all([conectorDe(proyecto).obtenerDatos(), repos.planes.deProyecto(proyecto.id)]);
  const snapshot = snapshotDe(proyecto, datos, ahora);
  const { personas, sinPersona } = repartirTareas(snapshot, proyecto.ajustes, registro);
  const destinatarios = personas.map((persona) => {
    const { clave, nombre, correo, tareas } = persona;
    if (tareas.length === 0) return { clave, nombre, correo, tareas: 0 };
    const comun = { proyecto, persona, zona: snapshot.zona, entrega: snapshot.entrega };
    const redactar = (mensaje) => (tipo === 'tareas'
      ? correoTareas({ ...comun, tareas, nota: mensaje })
      : correoPendientes({ ...comun, ...clasificar(tareas, snapshot.zona, ahora), nota: mensaje }));
    const sinNota = redactar('');
    return {
      clave, nombre, correo, tareas: tareas.length, asunto: sinNota.asunto, texto: sinNota.texto,
      revision: revisionDe(correo, sinNota.asunto, sinNota.texto),
      mensaje: nota ? redactar(nota) : sinNota,
    };
  });
  return { destinatarios, sinPersona };
}

/**
 * Envía los correos ya preparados. Cada uno se reserva antes en la base con su `lote`: repetir el
 * mismo lote, por un reintento o un doble clic, solo envía los que fallaron.
 *
 * @returns {Promise<{enviados: number, fallidos: {clave: string, nombre: string, error: string}[]}>}
 */
export async function enviarCorreos(repos, proyecto, destinatarios, { tipo, lote, usuario = null, abrir = abrirEnvios }) {
  const resultado = { enviados: 0, fallidos: [] };
  const envios = abrir();
  try {
    for (const { clave, nombre, correo, mensaje } of destinatarios) {
      if (!await repos.correos.reservar({ proyectoId: proyecto.id, lote, persona: clave, nombre, tipo, usuario })) continue;
      let error = null;
      try {
        // Las respuestas van al gestor: la cuenta que envía puede no leerla nadie.
        await envios.enviar({ para: correo, responderA: proyecto.emailGestor, ...mensaje });
        resultado.enviados++;
      } catch (e) {
        // `response` es lo que contestó el servidor de correo.
        error = e.response ?? e.message;
        resultado.fallidos.push({ clave, nombre, error });
      }
      await repos.correos.terminar({ proyectoId: proyecto.id, lote, persona: clave, error });
    }
  } finally {
    envios.cerrar();
  }
  console.log(`[Correo] [${proyecto.nombre}] Enviados al equipo: ${resultado.enviados}. Fallidos: ${resultado.fallidos.length}.`);
  return resultado;
}

/** Pendientes de la semana para quien tenga tareas abiertas y correo. */
export async function avisarPendientes(repos, proyecto, { ahora = new Date(), abrir } = {}) {
  const { destinatarios } = await prepararCorreos(repos, proyecto, 'pendientes', { ahora });
  const { fallidos } = await enviarCorreos(repos, proyecto, destinatarios.filter((d) => d.correo && d.tareas > 0), {
    tipo: 'pendientes', lote: `semana:${aDia(ahora, proyecto.ajustes.zona)}`, abrir,
  });
  // Como fallo, para que se reintente: los que ya salieron no se repiten.
  if (fallidos.length > 0) throw new Error(`No se pudo escribir a ${fallidos.map((f) => f.nombre).join(', ')}: ${fallidos[0].error}`);
}
