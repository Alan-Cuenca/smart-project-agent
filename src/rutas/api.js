import express from 'express';
import { z } from 'zod';
import { estadoIA } from '../agents/index.js';
import { leerActividad, tieneCodigo } from '../codigo/index.js';
import { conectorDe, crearConector, listarConectores, listarTableros, validarConfigFuente } from '../connectors/index.js';
import { describirAccion, editarAccion } from '../core/acciones.js';
import { aprobarAccion, puedeGestionar, rechazarAccion } from '../core/decisiones.js';
import { analizarCodigo } from '../core/discrepancias.js';
import { construirInforme, SprintSchema } from '../core/informes.js';
import { AjustesSchema } from '../core/ajustes.js';
import { MapaEstadosSchema } from '../core/modelo.js';
import { crearProyecto, EditarProyectoSchema, NuevoProyectoSchema } from '../core/proyectos.js';
import { correoConfigurado } from '../notifications/mailer.js';
import { loQueFalta, omitirPasadas, tareasEnServidor } from '../workflows/programadas.js';
import { enSimulacion, simulacionGlobal } from '../core/simulacion.js';
import { conAjustes, construirSnapshot, snapshotDe } from '../core/snapshot.js';
import { enviarCorreos, prepararCorreos, TIPOS_CORREO } from '../workflows/correosEquipo.js';
import { leerTablero, responder, resumirSprint } from '../workflows/informes.js';
import { costeDe } from '../agents/consumo.js';
import { iniciarReplan, prepararSeguimiento } from '../workflows/seguimiento.js';
import { crearRutasPlanes } from './planes.js';

const DecisionSchema = z.discriminatedUnion('decision', [
  // `cambio` es el que la persona tenía en pantalla: si otra lo editó mientras tanto, no se aprueba a ciegas.
  // `simulacion`: lo que se mostró a quien aprueba. Si alguien la desactiva entretanto, no se escribe por sorpresa.
  z.object({ decision: z.literal('aprobar'), cambio: z.string(), simulacion: z.boolean().default(false) }),
  z.object({ decision: z.literal('rechazar'), motivo: z.string().trim().max(500).optional() }),
]);

const EdicionSchema = z.object({
  fechaLimite: z.string(),
  responsablesIds: z.array(z.string()),
  columnaId: z.string(),
  comentario: z.string().max(5000),
}).partial();

const CorreosSchema = z.object({
  tipo: z.enum(TIPOS_CORREO),
  /** Lo genera la página una vez por revisión: un doble clic no envía dos veces. */
  envio: z.uuid(),
  nota: z.string().trim().max(2000).default(''),
  destinatarios: z.array(z.object({ clave: z.string(), revision: z.string() })).min(1, 'Elige al menos a una persona.').max(200),
});

const ReplanSchema = z.object({
  /** Días laborables que faltan en cada tarea en marcha, por su clave en el plan. */
  dias: z.record(z.string(), z.number().int().min(1, 'Indica al menos un día.').max(200)).default({}),
});
const AplicarReplanSchema = ReplanSchema.extend({ revision: z.string(), moverEntrega: z.boolean().default(false) });

const DIAS_CONSUMO = 30;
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
      // Fijo: un 401 de Trello o de la IA no significa que la sesión del usuario haya caducado.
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
export function crearApi(repos, { autenticacion, lanzarAuditoria, aprobar = aprobarAccion, planificador = {}, conectorDelPlan = conectorDe }) {
  const api = express.Router();
  const conLimiteIA = crearLimiteIA();
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const verUsuario = (usuario) => usuario && { email: usuario.email, esAdmin: usuario.esAdmin };

  // --- Sesión ---
  api.get('/sesion', async (req, res) => {
    res.json({ usuario: verUsuario(req.usuario), sinUsuarios: await repos.usuarios.contar() === 0 });
  });
  api.post('/sesion', async (req, res) => {
    const { usuario, error } = await autenticacion.iniciar(req, res, req.body ?? {});
    if (error) return res.status(401).json({ error });
    res.json({ usuario: verUsuario(usuario) });
  });
  api.delete('/sesion', async (req, res) => {
    await autenticacion.cerrar(req, res);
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

  api.param('proyectoId', async (req, res, next, id) => {
    req.proyecto = await repos.proyectos.obtener(id);
    if (!req.proyecto) return res.status(404).json({ error: 'Proyecto no encontrado.' });
    next();
  });
  api.param('accionId', async (req, res, next, id) => {
    req.accion = await repos.acciones.obtener(id);
    if (!req.accion) return res.status(404).json({ error: 'Propuesta no encontrada.' });
    next();
  });

  api.param('sprintId', async (req, res, next, id) => {
    req.sprint = await repos.sprints.obtener(id);
    if (req.sprint?.proyectoId !== req.proyecto.id) return res.status(404).json({ error: 'Sprint no encontrado.' });
    next();
  });

  // --- Conectar: usa las credenciales del servidor, así que es solo para administradores ---
  api.get('/conectores', exigirAdmin, async (req, res) => res.json({ conectores: listarConectores(), ia: estadoIA() }));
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
  const verProyecto = async (usuario, proyecto) => {
    const [ultima, auditando, intentos, tareas, plan] = await Promise.all([
      repos.auditorias.ultimaCompletada(proyecto.id),
      repos.auditorias.enCurso(proyecto.id),
      repos.auditorias.listar(proyecto.id),
      repos.tareas.ultimas(proyecto.id),
      repos.planes.deProyecto(proyecto.id),
    ]);
    const gestiona = puedeGestionar(usuario, proyecto.emailGestor);
    const { ajustes } = proyecto;
    return {
      ...proyecto,
      // Los correos del equipo solo los ve quien puede escribirles.
      ajustes: gestiona ? ajustes : {
        ...ajustes,
        equipo: Object.fromEntries(Object.entries(ajustes.equipo).map(([clave, p]) => [clave, { ...p, correo: null }])),
        externos: ajustes.externos.map((p) => ({ ...p, correo: null })),
      },
      simulacion: { activa: enSimulacion(proyecto), global: simulacionGlobal() },
      puedeGestionar: gestiona,
      tienePlan: Boolean(plan),
      auditando,
      tareas: { ultimas: tareas, enServidor: tareasEnServidor(), correo: correoConfigurado(), sinAuditoria: loQueFalta('diaria', proyecto) },
      // El último intento puede haber fallado aunque haya un resultado anterior.
      ultimoIntento: intentos[0] ?? null,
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

  api.get('/proyectos', async (req, res) => {
    res.json({ proyectos: await Promise.all((await repos.proyectos.listar()).map((p) => verProyecto(req.usuario, p))) });
  });
  api.post('/proyectos', exigirAdmin, async (req, res) => {
    const proyecto = await crearProyecto(repos, req.body);
    await omitirPasadas(repos, proyecto);
    res.status(201).json(await verProyecto(req.usuario, proyecto));
  });
  api.get('/proyectos/:proyectoId', async (req, res) => res.json(await verProyecto(req.usuario, req.proyecto)));
  // Cambiar el correo del gestor cambia quién puede aprobar.
  api.put('/proyectos/:proyectoId', exigirAdmin, async (req, res) => {
    res.json(await verProyecto(req.usuario, await repos.proyectos.editar(req.proyecto.id, EditarProyectoSchema.parse(req.body))));
  });

  // Estado actual del tablero, sin IA: columnas (con su estado), tareas y métricas.
  api.get('/proyectos/:proyectoId/snapshot', async (req, res) => {
    const datos = await conectando(conectorDe(req.proyecto).obtenerDatos());
    res.json(snapshotDe(req.proyecto, datos));
  });

  // Actividad del repositorio y su contraste con el tablero, sin IA.
  api.get('/proyectos/:proyectoId/codigo', async (req, res) => {
    if (!tieneCodigo(req.proyecto)) return res.json({ codigo: null });
    const [datos, actividad] = await conectando(Promise.all([
      conectorDe(req.proyecto).obtenerDatos(),
      leerActividad(req.proyecto, { reutilizar: true }),
    ]));
    res.json({ codigo: analizarCodigo(snapshotDe(req.proyecto, datos), actividad, req.proyecto.ajustes) });
  });

  // { "<columnaId>": "pendiente" | "en_curso" | "en_revision" | "hecho" | "por_tarea" }
  api.put('/proyectos/:proyectoId/estados', exigirGestion, async (req, res) => {
    const guardado = await repos.proyectos.guardarMapaEstados(req.proyecto.id, MapaEstadosSchema.parse(req.body));
    res.json(await verProyecto(req.usuario, guardado));
  });

  // Reemplaza todos los ajustes: entrega, zona horaria, equipo, programación, alertas y simulación.
  api.put('/proyectos/:proyectoId/ajustes', exigirGestion, async (req, res) => {
    const guardado = await repos.proyectos.guardarAjustes(req.proyecto.id, AjustesSchema.parse({
      // Omitirla no la desactiva: hay que pedirlo.
      simulacion: req.proyecto.ajustes.simulacion, externos: req.proyecto.ajustes.externos, ...req.body,
    }));
    const horario = ({ ajustes: { programacion, zona } }) => JSON.stringify([programacion, zona]);
    if (horario(guardado) !== horario(req.proyecto)) await omitirPasadas(repos, guardado);
    res.json(await verProyecto(req.usuario, guardado));
  });

  // --- Correos al equipo: cada persona recibe solo sus tareas, y nada sale sin que el gestor lo revise ---
  api.get('/proyectos/:proyectoId/correos', exigirGestion, async (req, res) => {
    const tipo = z.enum(TIPOS_CORREO).parse(req.query.tipo ?? 'tareas');
    const [{ destinatarios, sinPersona }, ultimos] = await Promise.all([
      conectando(prepararCorreos(repos, req.proyecto, tipo)), repos.correos.ultimos(req.proyecto.id),
    ]);
    const porPersona = new Map(ultimos.map(({ persona, ...ultimo }) => [persona, ultimo]));
    res.json({
      destinatarios: destinatarios.map(({ mensaje, ...d }) => ({ ...d, ultimo: porPersona.get(d.clave) ?? null })),
      sinPersona, correo: correoConfigurado(), simulacion: enSimulacion(req.proyecto),
    });
  });
  api.post('/proyectos/:proyectoId/correos', exigirGestion, async (req, res) => {
    const { tipo, envio, nota, destinatarios: elegidos } = CorreosSchema.parse(req.body);
    if (!correoConfigurado()) return res.status(409).json({ error: 'El servidor no tiene correo configurado.' });
    if (enSimulacion(req.proyecto)) return res.status(409).json({ error: 'El proyecto está en modo simulación: no se escribe al equipo.' });
    const { destinatarios } = await conectando(prepararCorreos(repos, req.proyecto, tipo, { nota }));
    const aEnviar = elegidos.map((e) => destinatarios.find((d) => d.clave === e.clave && d.revision === e.revision && d.correo));
    if (aEnviar.includes(undefined)) return res.status(409).json({ error: 'Las tareas o los correos cambiaron mientras los revisabas. Compruébalos otra vez antes de enviar.' });
    res.json(await enviarCorreos(repos, req.proyecto, [...new Set(aEnviar)], { tipo, lote: `envio:${envio}`, usuario: req.usuario }));
  });

  // --- Seguimiento del plan: compara lo previsto con el tablero y propone fechas nuevas ---
  const verSeguimiento = async (req, res, dias) => {
    const [seguimiento, replanes] = await Promise.all([
      conectando(prepararSeguimiento(repos, req.proyecto, { dias, conector: conectorDelPlan(req.proyecto) })), repos.replanes.listar(req.proyecto.id),
    ]);
    if (!seguimiento) return res.status(404).json({ error: 'Este proyecto no se creó desde un plan.' });
    res.json({
      ...seguimiento, simulacion: enSimulacion(req.proyecto),
      // Quién movió las fechas, solo para quien gestiona.
      replanes: replanes.map(({ usuario, ...r }) => ({ ...r, usuario: puedeGestionar(req.usuario, req.proyecto.emailGestor) ? usuario : null })),
    });
  };
  api.get('/proyectos/:proyectoId/seguimiento', (req, res) => verSeguimiento(req, res));
  // Recalcula con los días que indica el gestor. No guarda nada.
  api.post('/proyectos/:proyectoId/seguimiento', exigirGestion, (req, res) => verSeguimiento(req, res, ReplanSchema.parse(req.body).dias));
  api.post('/proyectos/:proyectoId/seguimiento/aplicacion', exigirGestion, async (req, res) => {
    const datos = AplicarReplanSchema.parse(req.body);
    if (enSimulacion(req.proyecto)) return res.status(409).json({ error: 'El proyecto está en modo simulación: no se cambia el tablero.' });
    await iniciarReplan(repos, req.proyecto, { ...datos, usuario: req.usuario, conector: conectorDelPlan(req.proyecto) })
      .catch((error) => { throw error.estadoHttp ? error : new ErrorConexion(error); });
    res.status(202).json({ mensaje: 'Moviendo las fechas.' });
  });

  api.get('/proyectos/:proyectoId/historial', async (req, res) => {
    res.json({ historial: await repos.historial.deProyecto(req.proyecto.id) });
  });

  // --- Informes ---
  // Todo en una lectura: los sprints, los valores para definir uno y el informe del elegido o del proyecto.
  api.get('/proyectos/:proyectoId/informe', async (req, res) => {
    const sprints = await repos.sprints.listar(req.proyecto.id);
    const sprint = req.query.sprint ? sprints.find((s) => s.id === req.query.sprint) : null;
    if (sprint === undefined) return res.status(404).json({ error: 'Sprint no encontrado.' });
    const { snapshot, avisos } = await conectando(leerTablero(req.proyecto));
    res.json({
      sprint, sprints, avisos,
      zona: snapshot.zona,
      informe: construirInforme(snapshot.tareas, sprint, snapshot.zona),
      opciones: {
        columnas: snapshot.columnas.map(({ id, nombre }) => ({ id, nombre })),
        etiquetas: [...new Set(snapshot.tareas.flatMap((t) => t.etiquetas))].sort(),
      },
    });
  });
  api.post('/proyectos/:proyectoId/sprints', exigirGestion, async (req, res) => {
    res.status(201).json(await repos.sprints.crear(req.proyecto.id, SprintSchema.parse(req.body)));
  });
  api.put('/proyectos/:proyectoId/sprints/:sprintId', exigirGestion, async (req, res) => {
    res.json(await repos.sprints.editar(req.sprint.id, SprintSchema.parse(req.body)));
  });
  api.delete('/proyectos/:proyectoId/sprints/:sprintId', exigirGestion, async (req, res) => {
    await repos.sprints.borrar(req.sprint.id);
    res.status(204).end();
  });
  api.post('/proyectos/:proyectoId/sprints/:sprintId/resumen', exigirGestion, async (req, res) => {
    res.json(await conLimiteIA(req.usuario.id, () => resumirSprint(repos, req.proyecto, req.sprint)));
  });

  // --- Conversación: cada usuario ve solo la suya ---
  api.get('/proyectos/:proyectoId/conversacion', async (req, res) => {
    res.json({ mensajes: await repos.mensajes.listar(req.proyecto.id, req.usuario.id) });
  });
  api.post('/proyectos/:proyectoId/conversacion', async (req, res) => {
    const { pregunta } = PreguntaSchema.parse(req.body);
    res.status(201).json(await conLimiteIA(req.usuario.id, () => responder(repos, req.proyecto, req.usuario, pregunta)));
  });
  api.delete('/proyectos/:proyectoId/conversacion', async (req, res) => {
    await repos.mensajes.borrar(req.proyecto.id, req.usuario.id);
    res.status(204).end();
  });

  api.use('/planes', crearRutasPlanes(repos, { conLimiteIA, exigirAdmin, conectando, ...planificador }));

  // --- Consumo de IA de los últimos 30 días ---
  api.get('/consumo', exigirAdmin, async (req, res) => {
    const filas = await repos.consumo.resumir(new Date(Date.now() - DIAS_CONSUMO * 24 * 60 * 60 * 1000).toISOString());
    res.json({ dias: DIAS_CONSUMO, filas: filas.map((f) => ({ ...f, coste: costeDe(f) })) });
  });

  // --- Auditorías ---
  api.get('/proyectos/:proyectoId/auditorias', async (req, res) => {
    res.json({ auditorias: await repos.auditorias.listar(req.proyecto.id) });
  });
  api.post('/proyectos/:proyectoId/auditorias', exigirGestion, async (req, res) => {
    if (await repos.auditorias.enCurso(req.proyecto.id)) {
      return res.status(409).json({ error: 'Ya hay una auditoría en curso.' });
    }
    lanzarAuditoria(req.proyecto);
    res.status(202).json({ mensaje: 'Auditoría iniciada.' });
  });
  api.get('/auditorias/:id', async (req, res) => {
    const auditoria = await repos.auditorias.obtener(req.params.id);
    if (!auditoria) return res.status(404).json({ error: 'Auditoría no encontrada.' });
    res.json(auditoria);
  });

  // --- Propuestas ---
  const verAccion = async (req, id) => {
    const accion = await repos.acciones.obtener(id);
    const [auditoria, proyecto] = await Promise.all([
      repos.auditorias.obtener(accion.auditoriaId), repos.proyectos.obtener(accion.proyectoId),
    ]);
    const { personas, columnas, tareas, zona } = conAjustes(auditoria.snapshot, proyecto.ajustes);
    return {
      ...accion,
      zona,
      simulacion: enSimulacion(proyecto),
      puedeDecidir: puedeGestionar(req.usuario, accion.emailGestor),
      historial: await repos.historial.deAccion(id),
      tareaUrl: tareas.find((t) => t.id === accion.accion.tareaId)?.url ?? null,
      // Valores entre los que el gestor puede elegir al ajustar la propuesta.
      opciones: { personas, columnas: columnas.map(({ id: columnaId, nombre }) => ({ id: columnaId, nombre })) },
    };
  };

  api.get('/acciones', async (req, res) => res.json({ acciones: await repos.acciones.listarPendientes() }));
  api.get('/acciones/:accionId', async (req, res) => res.json(await verAccion(req, req.accion.id)));

  api.put('/acciones/:accionId', exigirGestion, async (req, res) => {
    const [auditoria, proyecto] = await Promise.all([
      repos.auditorias.obtener(req.accion.auditoriaId), repos.proyectos.obtener(req.accion.proyectoId),
    ]);
    const snapshot = conAjustes(auditoria.snapshot, proyecto.ajustes);
    const { capacidades } = conectorDe(proyecto);
    const { accion, motivo } = editarAccion(req.accion.accion, EdicionSchema.parse(req.body), snapshot, capacidades);
    if (motivo) return res.status(400).json({ error: `${motivo}.` });
    const guardada = await repos.acciones.editar(req.accion.id, {
      accion, cambio: describirAccion(accion, snapshot), usuario: req.usuario,
    });
    res.status(guardada ? 200 : 409).json(await verAccion(req, req.accion.id));
  });

  api.post('/acciones/:accionId/decision', exigirGestion, async (req, res) => {
    const datos = DecisionSchema.parse(req.body);
    let resuelta = false;
    if (datos.decision === 'rechazar') resuelta = await rechazarAccion(repos, req.accion, req.usuario, datos.motivo || null);
    else if (datos.cambio === req.accion.cambio) resuelta = await aprobar(repos, req.accion, req.usuario, { simular: datos.simulacion });
    // 409 si ya estaba resuelta o alguien la editó; el cuerpo siempre trae el estado real.
    res.status(resuelta ? 200 : 409).json(await verAccion(req, req.accion.id));
  });

  return api;
}
