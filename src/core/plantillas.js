import { PlanSchema } from './plan.js';

/** [clave, nombre, días, dependencias dentro de la fase] */
const fase = (clave, nombre, dependeDe, tareas) => ({
  fase: { clave, nombre, dependeDe },
  tareas: tareas.map(([id, titulo, dias, previas = []]) => ({ clave: id, nombre: titulo, fase: clave, dias, dependeDe: previas })),
});

/** Puntos de partida. Todo se puede cambiar después: fases, tareas, duraciones y dependencias. */
const PLANTILLAS = {
  software: {
    nombre: 'Proyecto de software',
    descripcion: 'Análisis, diseño, desarrollo, pruebas, y despliegue con manuales. Cada fase empieza al terminar la anterior.',
    partes: [
      fase('analisis', 'Análisis', [], [
        ['requisitos', 'Levantar y documentar los requisitos', 4],
        ['alcance', 'Acordar el alcance con el cliente', 1, ['requisitos']],
      ]),
      fase('diseno', 'Diseño', ['analisis'], [
        ['arquitectura', 'Definir la arquitectura', 2],
        ['datos', 'Diseñar la base de datos', 2, ['arquitectura']],
        ['pantallas', 'Diseñar las pantallas', 4],
      ]),
      fase('desarrollo', 'Desarrollo', ['diseno'], [
        ['entorno', 'Preparar el repositorio y el entorno', 1],
        ['servidor', 'Desarrollar el servidor y la base de datos', 10, ['entorno']],
        ['interfaz', 'Desarrollar la interfaz', 10, ['entorno']],
        ['integracion', 'Integrar la interfaz con el servidor', 3, ['servidor', 'interfaz']],
      ]),
      fase('pruebas', 'Pruebas', ['desarrollo'], [
        ['casos', 'Preparar los casos de prueba', 2],
        ['ejecutar-pruebas', 'Ejecutar las pruebas', 3, ['casos']],
        ['correcciones', 'Corregir los errores encontrados', 3, ['ejecutar-pruebas']],
        ['aceptacion', 'Validar con el cliente', 1, ['correcciones']],
      ]),
      fase('cierre', 'Despliegue y manuales', ['pruebas'], [
        ['despliegue', 'Publicar la aplicación', 1],
        ['manual-usuario', 'Escribir el manual de usuario', 3],
        ['manual-tecnico', 'Escribir el manual técnico', 2],
        ['entrega', 'Entregar y cerrar el proyecto', 1, ['despliegue', 'manual-usuario', 'manual-tecnico']],
      ]),
    ],
  },
  prototipo: {
    nombre: 'Prototipo rápido',
    descripcion: 'Una versión mínima para validar una idea en pocas semanas.',
    partes: [
      fase('definicion', 'Definición', [], [
        ['objetivo', 'Definir qué se quiere comprobar', 1],
        ['boceto', 'Dibujar las pantallas principales', 2, ['objetivo']],
      ]),
      fase('construccion', 'Construcción', ['definicion'], [['prototipo', 'Construir el prototipo', 8]]),
      fase('validacion', 'Validación', ['construccion'], [
        ['probar', 'Probarlo con usuarios', 2],
        ['conclusiones', 'Documentar las conclusiones', 1, ['probar']],
      ]),
    ],
  },
  vacia: {
    nombre: 'Desde cero',
    descripcion: 'Una sola fase sin tareas, para definirlo todo a mano.',
    partes: [fase('fase-1', 'Fase 1', [], [])],
  },
};

export const listarPlantillas = () => Object.entries(PLANTILLAS).map(([id, { nombre, descripcion, partes }]) => ({
  id, nombre, descripcion, fases: partes.map((p) => p.fase.nombre),
}));

/**
 * Plan inicial a partir de una plantilla.
 * @param {string} id
 * @param {Object} datos - Nombre, fechas, equipo y calendario del proyecto.
 */
export function planDesdePlantilla(id, datos) {
  if (!Object.hasOwn(PLANTILLAS, id)) throw new Error(`No existe la plantilla «${id}».`);
  const { partes } = PLANTILLAS[id];
  return PlanSchema.parse({ ...datos, fases: partes.map((p) => p.fase), tareas: partes.flatMap((p) => p.tareas) });
}
