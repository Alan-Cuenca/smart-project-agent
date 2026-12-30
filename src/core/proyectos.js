import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { MapaEstadosSchema } from './modelo.js';
import { esTipoValido, validarConfigFuente } from '../connectors/index.js';

const RUTA_CONFIG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../project.config.json');

export const NuevoProyectoSchema = z.object({
  nombre: z.string().trim().min(1),
  emailGestor: z.email(),
  repositorioUrl: z.url({ protocol: /^https?$/ }).nullish(),
  fuente: z.object({
    tipo: z.string().refine(esTipoValido, 'conector desconocido'),
    config: z.record(z.string(), z.unknown()).default({}),
  }),
  mapaEstados: MapaEstadosSchema.default({}),
});

/** Lo que se puede cambiar después de conectar. La fuente no: el historial se refiere a ese tablero. */
export const EditarProyectoSchema = NuevoProyectoSchema.pick({ nombre: true, emailGestor: true, repositorioUrl: true });

export function crearProyecto(repos, datos) {
  const proyecto = NuevoProyectoSchema.parse(datos);
  const { tipo, config } = proyecto.fuente;
  return repos.proyectos.crear({
    ...proyecto,
    fuente: { tipo, config: validarConfigFuente(tipo, config) },
  });
}

/**
 * Importa `project.config.json` (formato anterior, un solo proyecto) si la base está vacía.
 * @returns {Object|null} El proyecto importado, o null si no había nada que importar.
 */
export function importarConfigAnterior(repos, ruta = RUTA_CONFIG) {
  if (repos.proyectos.listar().length > 0 || !fs.existsSync(ruta)) return null;
  const config = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  return crearProyecto(repos, {
    nombre: config.projectName,
    emailGestor: config.projectManagerEmail,
    repositorioUrl: config.repositoryUrl || null,
    fuente: { tipo: 'trello', config: { tableroId: config.trelloBoardId } },
  });
}

/** Resuelve qué proyecto usar: el indicado o, si no se indica, el único que haya. */
export function resolverProyecto(repos, id) {
  if (id) {
    const proyecto = repos.proyectos.obtener(id);
    if (!proyecto) throw new Error(`No existe el proyecto "${id}".`);
    return proyecto;
  }
  const proyectos = repos.proyectos.listar();
  if (proyectos.length === 1) return proyectos[0];
  throw new Error(proyectos.length === 0
    ? 'No hay proyectos. Crea uno con POST /api/proyectos o completa project.config.json.'
    : `Hay varios proyectos; indica el ID: ${proyectos.map((p) => `${p.nombre} (${p.id})`).join(', ')}`);
}
