import { interpretarRepositorio } from '../connectors/github.js';
import { interpretarProyecto } from '../connectors/gitlab.js';
import { crearActividadDemo } from './demo.js';
import { leerActividadGitHub } from './github.js';
import { leerActividadGitLab } from './gitlab.js';

/**
 * Actividad de código de un proyecto. Para añadir otro servicio, crea un lector
 * que devuelva lo mismo que `leerActividadGitHub` y elígelo en `lectorPara`.
 */
const VIGENCIA_MS = 2 * 60 * 1000;
const recientes = new Map();

const deGitHub = (nombre) => nombre && { clave: `github:${nombre}`, leer: () => leerActividadGitHub(nombre) };
const deGitLab = (nombre) => nombre && { clave: `gitlab:${nombre}`, leer: () => leerActividadGitLab(nombre) };

function lectorPara({ fuente, repositorioUrl }) {
  if (repositorioUrl) {
    // Un enlace de otro servicio no debe confundirse con uno de GitHub.
    return /^https?:\/\/(www\.)?github\.com\//i.test(repositorioUrl)
      ? deGitHub(interpretarRepositorio(repositorioUrl)) : deGitLab(interpretarProyecto(repositorioUrl));
  }
  switch (fuente.tipo) {
    case 'github': return deGitHub(fuente.config.repositorio);
    case 'gitlab': return deGitLab(fuente.config.proyecto);
    case 'demo': return { clave: 'demo', leer: async () => crearActividadDemo() };
    default: return null;
  }
}

export const tieneCodigo = (proyecto) => Boolean(lectorPara(proyecto));

/**
 * @param {Object} proyecto
 * @param {Object} [opciones]
 * @param {boolean} [opciones.reutilizar] - Acepta una lectura de hace menos de dos minutos:
 *   GitHub limita las peticiones, y abrir una página no debería gastarlas todas.
 * @returns {Promise<Object|null>} null si el proyecto no tiene un repositorio compatible.
 */
export async function leerActividad(proyecto, { reutilizar = false } = {}) {
  const lector = lectorPara(proyecto);
  if (!lector) return null;
  const previa = recientes.get(lector.clave);
  if (reutilizar && previa && Date.now() - previa.en < VIGENCIA_MS) return previa.actividad;
  const actividad = await lector.leer();
  recientes.set(lector.clave, { actividad, en: Date.now() });
  return actividad;
}
