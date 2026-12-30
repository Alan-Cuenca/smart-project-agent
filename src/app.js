import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import dotenv from 'dotenv';
import { z } from 'zod';
import { crearAutenticacion, exigirMismoOrigen } from './auth/sesiones.js';
import { importarConfigAnterior } from './core/proyectos.js';
import { obtenerRepositorios } from './db/index.js';
import { crearApi } from './rutas/api.js';
import { crearWeb } from './rutas/web.js';
import { inicializarCronSemanal } from './workflows/cron.js';
import { auditarProyecto } from './workflows/index.js';

/**
 * Construye la aplicación Express.
 * @param {Object} repos - Repositorios de `src/db`.
 * @param {Object} [opciones] - Sustitutos para las pruebas.
 * @param {Function} [opciones.auditar]
 * @param {Function} [opciones.aprobar]
 * @param {string} [opciones.carpetaWeb]
 */
export function crearApp(repos, { auditar = auditarProyecto, aprobar, carpetaWeb } = {}) {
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
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
    next();
  });
  app.use(exigirMismoOrigen);
  app.use(express.json());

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

  app.use(autenticacion.identificar);
  app.use('/api', crearApi(repos, { autenticacion, lanzarAuditoria, aprobar }));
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
    res.status(error.estadoHttp ?? error.status ?? 500).json({ error: error.message });
  });

  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  dotenv.config({ quiet: true });
  const repos = obtenerRepositorios();
  const importado = importarConfigAnterior(repos);
  if (importado) console.log(`[Config] Proyecto "${importado.nombre}" importado de project.config.json.`);

  const puerto = process.env.PORT || 3000;
  const host = process.env.HOST || '127.0.0.1';
  crearApp(repos).listen(puerto, host, (error) => {
    if (error) {
      console.error(`[Servidor] No se pudo iniciar: ${error.message}`);
      process.exit(1);
    }
    // Después de ocupar el puerto: antes, podría haber otro servidor aplicando un cambio.
    repos.auditorias.recuperarInterrumpidas();
    const interrumpidas = repos.acciones.recuperarInterrumpidas();
    if (interrumpidas > 0) console.warn(`[Servidor] ${interrumpidas} cambio(s) quedaron a medias; revísalos en /`);

    console.log(`[Servidor] Escuchando en http://${host}:${puerto}`);
    if (repos.usuarios.contar() === 0) {
      console.log('[Servidor] No hay usuarios. Crea el primero con: npm run usuario -- tu@correo.com');
    }
    inicializarCronSemanal(repos);
  });
}
