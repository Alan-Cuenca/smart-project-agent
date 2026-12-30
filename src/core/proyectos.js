import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { AjustesSchema } from './ajustes.js';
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
  ajustes: AjustesSchema.prefault({}),
});

/** Lo que se puede cambiar después de conectar. La fuente no: el historial se refiere a ese tablero. */
export const EditarProyectoSchema = NuevoProyectoSchema.pick({ nombre: true, emailGestor: true, repositorioUrl: true });

export async function crearProyecto(repos, datos) {
  const proyecto = NuevoProyectoSchema.parse(datos);
  const { tipo, config } = proyecto.fuente;
  return repos.proyectos.crear({
    ...proyecto,
    fuente: { tipo, config: validarConfigFuente(tipo, config) },
  });
}

/** Valores del archivo de ejemplo de la versión anterior: con ellos se auditaría un tablero que no existe. */
const DE_EJEMPLO = ['65b1234567890abcdef12345', 'pm@example.com'];
const CAMPOS_ANTERIORES = { nombre: 'projectName', emailGestor: 'projectManagerEmail', repositorioUrl: 'repository', entrega: 'deadline', zona: 'timezone', equipo: 'team' };

/** Lee la configuración anterior de PROJECT_CONFIG_JSON o, si no está, de project.config.json. */
function leerConfigAnterior(ruta) {
  const texto = process.env.PROJECT_CONFIG_JSON?.trim();
  const origen = texto ? 'PROJECT_CONFIG_JSON' : 'project.config.json';
  if (!texto && !fs.existsSync(ruta)) return null;
  let config;
  try {
    // Al pegar una línea larga en un panel suelen colarse saltos en medio de un texto, que rompen el JSON.
    config = JSON.parse((texto || fs.readFileSync(ruta, 'utf8')).replace(/^\uFEFF/, '').replace(/[\r\n\t]+/g, ''));
  } catch {
    // Sin el detalle, que puede citar parte del contenido.
    throw new Error(`${origen} no es un JSON válido. Pega el contenido completo, desde { hasta }.`);
  }
  const faltan = ['projectName', 'trelloBoardId', 'projectManagerEmail'].filter((c) => !String(config?.[c] ?? '').trim());
  if (faltan.length > 0) throw new Error(`${origen}: falta ${faltan.join(', ')}.`);
  if (DE_EJEMPLO.some((v) => v === config.trelloBoardId || v === config.projectManagerEmail)) {
    throw new Error(`${origen} todavía tiene los valores de ejemplo.`);
  }
  return { config, origen };
}

/**
 * Importa la configuración de la versión anterior, de un solo proyecto, si la base está vacía.
 * @returns {Promise<Object|null>} El proyecto importado, o null si no había nada que importar.
 */
export async function importarConfigAnterior(repos, ruta = RUTA_CONFIG) {
  if ((await repos.proyectos.listar()).length > 0) return null;
  const leida = leerConfigAnterior(ruta);
  if (!leida) return null;
  const { config, origen } = leida;
  const { repository: repo } = config;
  const team = Array.isArray(config.team) ? config.team : [];
  try {
    return await crearProyecto(repos, {
      nombre: config.projectName,
      emailGestor: config.projectManagerEmail,
      repositorioUrl: config.repositoryUrl || (repo?.owner && repo.name ? `https://github.com/${repo.owner}/${repo.name}` : null),
      fuente: { tipo: 'trello', config: { tableroId: config.trelloBoardId } },
      ajustes: {
        entrega: config.deadline?.slice(0, 10) || null,
        zona: config.timezone || null,
        equipo: Object.fromEntries(team.filter((m) => m?.trelloUsername)
          .map((m) => [`@${m.trelloUsername.toLowerCase()}`, { rol: m.role ?? '', asignable: m.assignable !== false, git: m.gitEmails ?? [] }])),
      },
    });
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error;
    const problemas = error.issues.map(({ path: [raiz, campo], message }) => {
      const clave = raiz === 'ajustes' ? campo : raiz;
      return `${CAMPOS_ANTERIORES[clave] ?? clave} (${message})`;
    });
    throw new Error(`${origen}: revisa ${[...new Set(problemas)].join(', ')}.`);
  }
}

/** Resuelve qué proyecto usar: el indicado o, si no se indica, el único que haya. */
export async function resolverProyecto(repos, id) {
  if (id) {
    const proyecto = await repos.proyectos.obtener(id);
    if (!proyecto) throw new Error(`No existe el proyecto "${id}".`);
    return proyecto;
  }
  const proyectos = await repos.proyectos.listar();
  if (proyectos.length === 1) return proyectos[0];
  throw new Error(proyectos.length === 0
    ? 'No hay proyectos. Conecta uno desde la interfaz o completa project.config.json.'
    : `Hay varios proyectos; indica el ID: ${proyectos.map((p) => `${p.nombre} (${p.id})`).join(', ')}`);
}
