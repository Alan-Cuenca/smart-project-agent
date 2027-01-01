import { once } from 'node:events';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import dotenv from 'dotenv';
import { z } from 'zod';
import { crearAutenticacion, exigirMismoOrigen, usaHttps } from './auth/sesiones.js';
import { importarConfigAnterior } from './core/proyectos.js';
import { simulacionGlobal } from './core/simulacion.js';
import { abrirRepositorios } from './db/index.js';
import { crearApi } from './rutas/api.js';
import { crearWeb } from './rutas/web.js';
import { auditarProyecto } from './workflows/index.js';
import { iniciarTareas, omitirPasadas } from './workflows/programadas.js';

/**
 * Construye la aplicación Express.
 * @param {Object} repos - Repositorios de `src/db`.
 * @param {Object} [opciones] - Sustitutos para las pruebas.
 * @param {Function} [opciones.auditar]
 * @param {Function} [opciones.aprobar]
 * @param {{generar?: Function, ajustar?: Function, crearTablero?: Function, cuenta?: Function}} [opciones.planificador]
 * @param {Function} [opciones.conectorDelPlan] - Conector de un proyecto para seguir su plan.
 * @param {string} [opciones.carpetaWeb]
 */
export function crearApp(repos, { auditar = auditarProyecto, aprobar, planificador, conectorDelPlan, carpetaWeb } = {}) {
  const app = express();
  app.disable('x-powered-by');
  const autenticacion = crearAutenticacion(repos);

  const lanzarAuditoria = (proyecto) => {
    // En segundo plano: el resultado queda en la base, también si falla.
    auditar(repos, proyecto, { notificar: true }).catch((error) => {
      console.error(`[Servidor] Falló la auditoría de "${proyecto.nombre}": ${error.message}`);
    });
  };

  app.use((req, res, next) => {
    if (usaHttps()) res.set('Strict-Transport-Security', 'max-age=31536000');
    // Docker consulta /health cada pocos segundos: registrarlo taparía lo demás.
    if (req.path !== '/health') console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
    next();
  });
  app.use(exigirMismoOrigen);
  // Un plan con muchas tareas supera los 100 kB que se admiten por defecto.
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (req, res) => res.json({ status: 'ok', uptime: process.uptime() }));

  /** Recibe eventos de repositorio. Solo los registra: la actividad se lee de GitHub al abrir el proyecto o auditarlo. */
  app.post('/webhook/repo-update', (req, res) => {
    const { repository, ref, commits } = req.body ?? {};
    const detalles = {
      repository: repository?.name ?? repository ?? null,
      ref: ref ?? null,
      commitsCount: Array.isArray(commits) ? commits.length : 0,
    };
    console.log('[Webhook] Evento de repositorio:', JSON.stringify(detalles));
    res.json({ status: 'received', details: detalles });
  });

  app.use('/api', autenticacion.identificar, crearApi(repos, { autenticacion, lanzarAuditoria, aprobar, planificador, conectorDelPlan }));
  app.use('/api', (req, res) => res.status(404).json({ error: 'No encontrado.' }));
  app.use(crearWeb(carpetaWeb));

  app.use((req, res) => res.status(404).json({ error: 'No encontrado.' }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof z.ZodError) {
      return res.status(400).json({
        error: 'Datos inválidos.',
        detalles: error.issues.map((i) => ({ campo: i.path.join('.'), mensaje: i.message })),
      });
    }
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'El cuerpo no es JSON válido.' });
    console.error('[Servidor] Error:', error.message);
    const estado = error.estadoHttp ?? error.status;
    // Un error imprevisto puede llevar detalles internos, como la consulta a la base: quedan en el registro.
    res.status(estado ?? 500).json({ error: estado ? error.message : 'Error interno del servidor.' });
  });

  return app;
}

const CADA_MINUTO = 60_000;

/** Cierra lo que otro proceso dejó a medias. Se repite porque espera un margen antes de darlo por interrumpido. */
async function recuperarInterrumpidas(repos) {
  try {
    await repos.auditorias.recuperarInterrumpidas();
    const cambios = await repos.acciones.recuperarInterrumpidas();
    if (cambios > 0) console.warn(`[Servidor] ${cambios} cambio(s) quedaron a medias; revísalos en Aprobaciones.`);
  } catch (error) {
    console.error(`[Servidor] No se pudo revisar lo interrumpido: ${error.message}`);
  }
}

async function iniciar() {
  // Render indica la dirección pública del servicio: así no hay que escribirla.
  process.env.APP_BASE_URL ||= process.env.RENDER_EXTERNAL_URL ?? '';
  const repos = await abrirRepositorios();
  const importado = await importarConfigAnterior(repos);
  if (importado) {
    await omitirPasadas(repos, importado);
    console.log(`[Config] Proyecto "${importado.nombre}" importado de la configuración anterior.`);
  }

  const puerto = process.env.PORT || 3000;
  const servidor = crearApp(repos).listen(puerto, process.env.HOST || '127.0.0.1');
  await once(servidor, 'listening');
  console.log(`[Servidor] Escuchando en ${process.env.APP_BASE_URL || `http://localhost:${puerto}`}`);
  if (simulacionGlobal()) console.warn('[Servidor] Modo simulación: ninguna aprobación modificará las aplicaciones.');
  if (await repos.usuarios.contar() === 0) {
    console.log('[Servidor] No hay usuarios. Crea el primero como indica el README.');
  }

  await recuperarInterrumpidas(repos);
  const revision = setInterval(recuperarInterrumpidas, CADA_MINUTO, repos);
  const detenerTareas = iniciarTareas(repos);

  // Docker avisa con SIGTERM: se deja terminar lo que está en marcha, por ejemplo un cambio en el tablero.
  const detener = () => {
    clearInterval(revision);
    detenerTareas();
    servidor.close(async () => { await repos.cerrar(); process.exit(0); });
    servidor.closeIdleConnections();
  };
  process.once('SIGTERM', detener);
  process.once('SIGINT', detener);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  dotenv.config({ quiet: true });
  iniciar().catch((error) => {
    console.error(`[Servidor] No se pudo iniciar. ${error.message}`);
    process.exit(1);
  });
}
