import { agentesPara } from '../agents/index.js';
import { leerActividad } from '../codigo/index.js';
import { conectorDe } from '../connectors/index.js';
import { analizarCodigo, conCodigo } from '../core/discrepancias.js';
import { construirInforme, fecharCierres } from '../core/informes.js';
import { snapshotDe } from '../core/snapshot.js';

const MAX_SPRINTS = 6;
const MENSAJES_PREVIOS = 6;

/** Lee el tablero y cuándo se cerró cada tarea. Sin lo segundo, el informe sigue siendo útil. */
export async function leerTablero(proyecto) {
  const conector = conectorDe(proyecto);
  const avisos = [];
  const [datos, cambios] = await Promise.all([
    conector.obtenerDatos(),
    Promise.resolve(conector.obtenerCambios?.() ?? []).catch((error) => {
      console.error(`[Informes] [${proyecto.nombre}] ${error.message}`);
      avisos.push('No se pudo leer cuándo se cerraron las tareas.');
      return [];
    }),
  ]);
  const snapshot = snapshotDe(proyecto, datos);
  return { snapshot: { ...snapshot, tareas: fecharCierres(snapshot, cambios) }, avisos };
}

/** Redacta el resumen de un sprint a partir de su informe y lo guarda. */
export async function resumirSprint(repos, proyecto, sprint, agentes = agentesPara(proyecto)) {
  const { snapshot } = await leerTablero(proyecto);
  const informe = construirInforme(snapshot.tareas, sprint, snapshot.zona);
  return repos.sprints.guardarResumen(sprint.id, await agentes.redactarResumenSprint({ sprint, informe }, proyecto));
}

/**
 * Responde una pregunta sobre el proyecto con los datos actuales y guarda el intercambio.
 * Solo lee: para cambiar algo está el ciclo de propuestas y aprobación.
 */
export async function responder(repos, proyecto, usuario, pregunta, agentes = agentesPara(proyecto)) {
  const [{ snapshot: tablero }, actividad] = await Promise.all([
    leerTablero(proyecto),
    leerActividad(proyecto, { reutilizar: true }).catch((error) => {
      console.error(`[Agente] [${proyecto.nombre}] ${error.message}`);
      return null;
    }),
  ]);
  const snapshot = actividad ? conCodigo(tablero, analizarCodigo(tablero, actividad, proyecto.ajustes)) : tablero;

  const auditoria = await repos.auditorias.ultimaCompletada(proyecto.id);
  const { respuesta, tareasCitadas } = await agentes.responderPregunta({
    pregunta,
    previos: (await repos.mensajes.listar(proyecto.id, usuario.id, MENSAJES_PREVIOS))
      .map((m) => ({ pregunta: m.pregunta, respuesta: m.respuesta })),
    snapshot,
    sprints: (await repos.sprints.listar(proyecto.id)).slice(0, MAX_SPRINTS).map((s) => {
      const { burndown, tareasPendientes, tareasCompletadas, ...cifras } = construirInforme(snapshot.tareas, s, snapshot.zona);
      return { nombre: s.nombre, ...cifras, idsPendientes: tareasPendientes.map((t) => t.id) };
    }),
    ultimaAuditoria: auditoria && {
      fecha: auditoria.fin, riesgo: auditoria.dictamen.overallRisk, resumen: auditoria.dictamen.executiveSummary,
    },
    propuestasPorDecidir: (await repos.acciones.listarPendientes()).filter((a) => a.proyectoId === proyecto.id)
      .map((a) => ({ tarea: a.tareaNombre, cambio: a.cambio, impacto: a.impacto })),
    // Sin los correos de quienes decidieron: no hace falta enviarlos a un servicio externo.
    decisiones: (await repos.historial.deProyecto(proyecto.id, 30))
      .map(({ evento, tarea, cambio, detalle, fecha }) => ({ evento, tarea, cambio, detalle, fecha })),
  }, proyecto);

  // Los enlaces salen de los datos; un ID inventado se descarta.
  const tareas = [...new Set(tareasCitadas)]
    .map((id) => snapshot.tareas.find((t) => t.id === id)).filter(Boolean).slice(0, 10)
    .map(({ id, nombre, url, estado }) => ({ id, nombre, url, estado }));
  return repos.mensajes.guardar(proyecto.id, usuario.id, { pregunta, respuesta, tareas });
}
