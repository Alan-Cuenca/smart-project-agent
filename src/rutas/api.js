import express from 'express';
import { z } from 'zod';
import { leerActividad, tieneCodigo } from '../codigo/index.js';
import { crearConector, listarConectores, listarTableros, validarConfigFuente } from '../connectors/index.js';
import { describirAccion, editarAccion } from '../core/acciones.js';
import { aprobarAccion, puedeGestionar, rechazarAccion } from '../core/decisiones.js';
import { analizarCodigo } from '../core/discrepancias.js';
import { construirInforme, SprintSchema } from '../core/informes.js';
import { MapaEstadosSchema } from '../core/modelo.js';
import { crearProyecto, EditarProyectoSchema, NuevoProyectoSchema } from '../core/proyectos.js';
import { construirSnapshot } from '../core/snapshot.js';
import { leerTablero, responder, resumirSprint } from '../workflows/informes.js';

const DecisionSchema = z.discriminatedUnion('decision', [
  // `cambio` es el que la persona tenía en pantalla: si otra lo editó mientras tanto, no se aprueba a ciegas.
  z.object({ decision: z.literal('aprobar'), cambio: z.string() }),
  z.object({ decision: z.literal('rechazar'), motivo: z.string().trim().max(500).optional() }),
]);

const EdicionSchema = z.object({
  fechaLimite: z.string(),
  responsablesIds: z.array(z.string()),
  columnaId: z.string(),
  comentario: z.string().max(5000),
}).partial();

const PreguntaSchema = z.object({ pregunta: z.string().trim().min(1, 'Escribe una pregunta.').max(1000) });

const VENTANA_PREGUNTAS_MS = 10 * 60 * 1000;
const MAX_CONSULTAS_IA = 20;

/** Cada consulta gasta cuota de IA: limita cuántas hace un usuario y que no se solapen. */
export function crearLimiteIA() {
  const usos = new Map();
  const ocupados = new Set();
  return async (usuarioId, fn) => {
    const recientes = (usos.get(usuarioId) ?? []).filter((t) => t > Date.now() - VENTANA_PREGUNTAS_MS);
    const rechazar = (estadoHttp, mensaje) => { throw Object.assign(new Error(mensaje), { estadoHttp }); };
    if (ocupados.has(usuarioId)) rechazar(409, 'Espera a que termine la consulta anterior.');
    if (recientes.length >= MAX_CONSULTAS_IA) rechazar(429, 'Has hecho muchas consultas seguidas. Espera unos minutos.');
    usos.set(usuarioId, [...recientes, Date.now()]);
    ocupados.add(usuarioId);
    try {
      return await fn();
    } catch (error) {
      // Fijo: un 401 de Trello o Gemini no significa que la sesión del usuario haya caducado.
      throw Object.assign(new Error(error.message, { cause: error }), { estadoHttp: 502 });
    } finally {
      ocupados.delete(usuarioId);
    }
  };
}

/** Fallo de la aplicación conectada, con un mensaje que indica qué revisar. */
class ErrorConexion extends Error {
  estadoHttp = 502;
  constructor(causa) {
    super({
      401: 'La aplicación rechazó las credenciales. Revisa las variables de entorno del servidor.',
      403: 'Las credenciales no tienen acceso a estos datos.',
      404: 'No se encontró, o las credenciales no tienen acceso.',
      429: 'La aplicación recibió demasiadas peticiones. Inténtalo más tarde.',
    }[causa.status] ?? `No se pudieron leer los datos: ${causa.message}`, { cause: causa });
  }
}
const conectando = (promesa) => promesa.catch((error) => { throw new ErrorConexion(error); });

/** API JSON. Salvo la sesión, toda ruta la exige; las que cambian algo, además, permiso sobre el proyecto. */
export function crearApi(repos, { autenticacion, lanzarAuditoria, aprobar = aprobarAccion }) {
  const api = express.Router();
  const conLimiteIA = crearLimiteIA();
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const verUsuario = (usuario) => usuario && { email: usuario.email, esAdmin: usuario.esAdmin };

  // --- Sesión ---
  api.get('/sesion', (req, res) => {
    res.json({ usuario: verUsuario(req.usuario), sinUsuarios: repos.usuarios.contar() === 0 });
  });
  api.post('/sesion', async (req, res) => {
    const { usuario, error } = await autenticacion.iniciar(req, res, req.body ?? {});
    if (error) return res.status(401).json({ error });
    res.json({ usuario: verUsuario(usuario) });
  });
  api.delete('/sesion', (req, res) => {
    autenticacion.cerrar(req, res);
    res.status(204).end();
  });

  api.use((req, res, next) => {
    if (!req.usuario) return res.status(401).json({ error: 'Inicia sesión para continuar.' });
    next();
  });

  const prohibido = (res) => res.status(403).json({ error: 'No tienes permiso para hacer esto.' });
  const exigirGestion = (req, res, next) =>
    (puedeGestionar(req.usuario, (req.proyecto ?? req.accion).emailGestor) ? next() : prohibido(res));
  const exigirAdmin = (req, res, next) => (req.usuario.esAdmin ? next() : prohibido(res));

  api.param('proyectoId', (req, res, next, id) => {
    req.proyecto = repos.proyectos.obtener(id);
    if (!req.proyecto) return res.status(404).json({ error: 'Proyecto no encontrado.' });
    next();
  });
  api.param('accionId', (req, res, next, id) => {
    req.accion = repos.acciones.obtener(id);
    if (!req.accion) return res.status(404).json({ error: 'Propuesta no encontrada.' });
    next();
  });

  api.param('sprintId', (req, res, next, id) => {
    req.sprint = repos.sprints.obtener(id);
    if (req.sprint?.proyectoId !== req.proyecto.id) return res.status(404).json({ error: 'Sprint no encontrado.' });
    next();
  });

  // --- Conectar: usa las credenciales del servidor, así que es solo para administradores ---
  api.get('/conectores', exigirAdmin, (req, res) => res.json({ conectores: listarConectores() }));
  api.get('/conectores/:tipo/tableros', exigirAdmin, async (req, res) => {
    res.json({ tableros: await conectando(listarTableros(req.params.tipo)) });
  });
  /** Lee el tablero sin guardar nada, para revisar los estados antes de crear el proyecto. */
  api.post('/conexiones/probar', exigirAdmin, async (req, res) => {
    const { tipo, config } = NuevoProyectoSchema.shape.fuente.parse(req.body);
    const conector = crearConector({ tipo, config: validarConfigFuente(tipo, config) });
    const { tablero, columnas, metricas } = construirSnapshot(await conectando(conector.obtenerDatos()));
    res.json({ tablero, columnas, metricas });
  });

  // --- Proyectos ---
  const verProyecto = (usuario, proyecto) => {
    const ultima = repos.auditorias.ultimaCompletada(proyecto.id);
    return {
      ...proyecto,
      puedeGestionar: puedeGestionar(usuario, proyecto.emailGestor),
      auditando: repos.auditorias.enCurso(proyecto.id),
      // El último intento puede haber fallado aunque haya un resultado anterior.
      ultimoIntento: repos.auditorias.listar(proyecto.id)[0] ?? null,
      ultimaAuditoria: ultima && {
        fecha: ultima.fin,
        riesgo: ultima.dictamen.overallRisk,
        resumen: ultima.dictamen.executiveSummary,
        metricas: ultima.snapshot.metricas,
        descartadas: ultima.dictamen.descartadas,
        // null si esa auditoría no pudo leer ningún repositorio.
        discrepancias: ultima.snapshot.codigo?.discrepancias?.length ?? null,
        errorCodigo: ultima.snapshot.codigo?.error ?? null,
      },
    };
  };

  api.get('/proyectos', (req, res) => {
    res.json({ proyectos: repos.proyectos.listar().map((p) => verProyecto(req.usuario, p)) });
  });
  api.post('/proyectos', exigirAdmin, (req, res) => {
    res.status(201).json(verProyecto(req.usuario, crearProyecto(repos, req.body)));
  });
  api.get('/proyectos/:proyectoId', (req, res) => res.json(verProyecto(req.usuario, req.proyecto)));
  // Cambiar el correo del gestor cambia quién puede aprobar.
  api.put('/proyectos/:proyectoId', exigirAdmin, (req, res) => {
    res.json(verProyecto(req.usuario, repos.proyectos.editar(req.proyecto.id, EditarProyectoSchema.parse(req.body))));
  });

  // Estado actual del tablero, sin IA: columnas (con su estado), tareas y métricas.
  api.get('/proyectos/:proyectoId/snapshot', async (req, res) => {
    const datos = await conectando(crearConector(req.proyecto.fuente).obtenerDatos());
    res.json(construirSnapshot(datos, req.proyecto.mapaEstados));
  });

  // Actividad del repositorio y su contraste con el tablero, sin IA.
  api.get('/proyectos/:proyectoId/codigo', async (req, res) => {
    if (!tieneCodigo(req.proyecto)) return res.json({ codigo: null });
    const [datos, actividad] = await conectando(Promise.all([
      crearConector(req.proyecto.fuente).obtenerDatos(),
      leerActividad(req.proyecto, { reutilizar: true }),
    ]));
    res.json({ codigo: analizarCodigo(construirSnapshot(datos, req.proyecto.mapaEstados), actividad) });
  });

  // { "<columnaId>": "pendiente" | "en_curso" | "en_revision" | "hecho" | "por_tarea" }
  api.put('/proyectos/:proyectoId/estados', exigirGestion, (req, res) => {
    const guardado = repos.proyectos.guardarMapaEstados(req.proyecto.id, MapaEstadosSchema.parse(req.body));
    res.json(verProyecto(req.usuario, guardado));
  });

  api.get('/proyectos/:proyectoId/historial', (req, res) => {
    res.json({ historial: repos.historial.deProyecto(req.proyecto.id) });
  });

  // --- Informes ---
  // Todo en una lectura: los sprints, los valores para definir uno y el informe del elegido o del proyecto.
  api.get('/proyectos/:proyectoId/informe', async (req, res) => {
    const sprints = repos.sprints.listar(req.proyecto.id);
    const sprint = req.query.sprint ? sprints.find((s) => s.id === req.query.sprint) : null;
    if (sprint === undefined) return res.status(404).json({ error: 'Sprint no encontrado.' });
    const { snapshot, avisos } = await conectando(leerTablero(req.proyecto));
    res.json({
      sprint, sprints, avisos,
      informe: construirInforme(snapshot.tareas, sprint),
      opciones: {
        columnas: snapshot.columnas.map(({ id, nombre }) => ({ id, nombre })),
        etiquetas: [...new Set(snapshot.tareas.flatMap((t) => t.etiquetas))].sort(),
      },
    });
  });
  api.post('/proyectos/:proyectoId/sprints', exigirGestion, (req, res) => {
    res.status(201).json(repos.sprints.crear(req.proyecto.id, SprintSchema.parse(req.body)));
  });
  api.put('/proyectos/:proyectoId/sprints/:sprintId', exigirGestion, (req, res) => {
    res.json(repos.sprints.editar(req.sprint.id, SprintSchema.parse(req.body)));
  });
  api.delete('/proyectos/:proyectoId/sprints/:sprintId', exigirGestion, (req, res) => {
    repos.sprints.borrar(req.sprint.id);
    res.status(204).end();
  });
  api.post('/proyectos/:proyectoId/sprints/:sprintId/resumen', exigirGestion, async (req, res) => {
    res.json(await conLimiteIA(req.usuario.id, () => resumirSprint(repos, req.proyecto, req.sprint)));
  });

  // --- Conversación: cada usuario ve solo la suya ---
  api.get('/proyectos/:proyectoId/conversacion', (req, res) => {
    res.json({ mensajes: repos.mensajes.listar(req.proyecto.id, req.usuario.id) });
  });
  api.post('/proyectos/:proyectoId/conversacion', async (req, res) => {
    const { pregunta } = PreguntaSchema.parse(req.body);
    res.status(201).json(await conLimiteIA(req.usuario.id, () => responder(repos, req.proyecto, req.usuario, pregunta)));
  });
  api.delete('/proyectos/:proyectoId/conversacion', (req, res) => {
    repos.mensajes.borrar(req.proyecto.id, req.usuario.id);
    res.status(204).end();
  });

  // --- Auditorías ---
  api.get('/proyectos/:proyectoId/auditorias', (req, res) => {
    res.json({ auditorias: repos.auditorias.listar(req.proyecto.id) });
  });
  api.post('/proyectos/:proyectoId/auditorias', exigirGestion, (req, res) => {
    if (repos.auditorias.enCurso(req.proyecto.id)) {
      return res.status(409).json({ error: 'Ya hay una auditoría en curso.' });
    }
    lanzarAuditoria(req.proyecto);
    res.status(202).json({ mensaje: 'Auditoría iniciada.' });
  });
  api.get('/auditorias/:id', (req, res) => {
    const auditoria = repos.auditorias.obtener(req.params.id);
    if (!auditoria) return res.status(404).json({ error: 'Auditoría no encontrada.' });
    res.json(auditoria);
  });

  // --- Propuestas ---
  const verAccion = (req, id) => {
    const accion = repos.acciones.obtener(id);
    const { personas, columnas, tareas } = repos.auditorias.obtener(accion.auditoriaId).snapshot;
    return {
      ...accion,
      puedeDecidir: puedeGestionar(req.usuario, accion.emailGestor),
      historial: repos.historial.deAccion(id),
      tareaUrl: tareas.find((t) => t.id === accion.accion.tareaId)?.url ?? null,
      // Valores entre los que el gestor puede elegir al ajustar la propuesta.
      opciones: { personas, columnas: columnas.map(({ id: columnaId, nombre }) => ({ id: columnaId, nombre })) },
    };
  };

  api.get('/acciones', (req, res) => res.json({ acciones: repos.acciones.listarPendientes() }));
  api.get('/acciones/:accionId', (req, res) => res.json(verAccion(req, req.accion.id)));

  api.put('/acciones/:accionId', exigirGestion, (req, res) => {
    const { snapshot } = repos.auditorias.obtener(req.accion.auditoriaId);
    const { capacidades } = crearConector(repos.proyectos.obtener(req.accion.proyectoId).fuente);
    const { accion, motivo } = editarAccion(req.accion.accion, EdicionSchema.parse(req.body), snapshot, capacidades);
    if (motivo) return res.status(400).json({ error: `${motivo}.` });
    const guardada = repos.acciones.editar(req.accion.id, {
      accion, cambio: describirAccion(accion, snapshot), usuario: req.usuario,
    });
    res.status(guardada ? 200 : 409).json(verAccion(req, req.accion.id));
  });

  api.post('/acciones/:accionId/decision', exigirGestion, async (req, res) => {
    const datos = DecisionSchema.parse(req.body);
    let resuelta = false;
    if (datos.decision === 'rechazar') resuelta = rechazarAccion(repos, req.accion, req.usuario, datos.motivo || null);
    else if (datos.cambio === req.accion.cambio) resuelta = await aprobar(repos, req.accion, req.usuario);
    // 409 si ya estaba resuelta o alguien la editó; el cuerpo siempre trae el estado real.
    res.status(resuelta ? 200 : 409).json(verAccion(req, req.accion.id));
  });

  return api;
}
