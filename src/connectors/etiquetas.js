import { ESTADOS } from '../core/modelo.js';
import { sugerirEstado } from '../core/snapshot.js';

/**
 * Columnas para las Issues de GitHub y GitLab, que solo están abiertas o cerradas:
 * las etiquetas como "in progress" indican el resto de los estados.
 */
export const POR_HACER = 'abierta';
export const CERRADA = 'cerrada';

const PREFIJO = 'etiqueta:';
const estadoDe = (etiqueta) => ESTADOS.indexOf(sugerirEstado(etiqueta));
export const esDeEstado = (etiqueta) => estadoDe(etiqueta) >= 0;

/** @param {string[]} etiquetas - Todas las del repositorio y sus tareas. */
export function columnasDeEtiquetas(etiquetas) {
  const ordenadas = [...new Set(etiquetas)].filter(esDeEstado).sort((a, b) => estadoDe(a) - estadoDe(b));
  return {
    columnas: [
      { id: POR_HACER, nombre: 'Por hacer' },
      ...ordenadas.map((nombre) => ({ id: PREFIJO + nombre, nombre })),
      { id: CERRADA, nombre: 'Cerradas' },
    ],
    /** Con varias etiquetas de estado, cuenta la más avanzada. */
    columnaDe(etiquetasTarea, cerrada) {
      if (cerrada) return CERRADA;
      const etiqueta = ordenadas.findLast((nombre) => etiquetasTarea.includes(nombre));
      return etiqueta ? PREFIJO + etiqueta : POR_HACER;
    },
  };
}

/** Etiquetas que deben quedar al mover una tarea: cambia la de estado y conserva las demás. */
export const etiquetasAlMover = (actuales, columnaId) => [
  ...actuales.filter((e) => !esDeEstado(e)),
  ...(columnaId.startsWith(PREFIJO) ? [columnaId.slice(PREFIJO.length)] : []),
];
