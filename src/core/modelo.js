import { z } from 'zod';

/**
 * Modelo común del sistema. Los agentes, las métricas y la base de datos solo
 * conocen estos conceptos; cada conector traduce su aplicación a este formato.
 */

/** Estados normalizados: cada columna de un tablero se asigna a uno de ellos. */
export const ESTADOS = ['pendiente', 'en_curso', 'en_revision', 'hecho'];

/** Acciones que un conector puede declarar en sus `capacidades`. */
export const TIPOS_ACCION = ['CAMBIAR_FECHA', 'REASIGNAR', 'MOVER', 'COMENTAR'];

/**
 * Lo que devuelve `obtenerDatos()` de cualquier conector de tareas.
 * @see src/connectors/index.js
 */
export const DatosOrigenSchema = z.object({
  tablero: z.object({
    id: z.string(),
    nombre: z.string(),
    descripcion: z.string().default(''),
    url: z.string().nullable().default(null),
  }),
  columnas: z.array(z.object({
    id: z.string(),
    nombre: z.string(),
    // Si la aplicación lo indica; si no, se deduce del nombre.
    estadoSugerido: z.enum(ESTADOS).optional(),
  })),
  personas: z.array(z.object({
    id: z.string(),
    nombre: z.string(),
    usuario: z.string().nullable().default(null),
  })),
  // Jira admite una sola persona por tarea.
  maxResponsables: z.number().int().positive().nullable().default(null),
  tareas: z.array(z.object({
    id: z.string(),
    nombre: z.string(),
    descripcion: z.string().default(''),
    columnaId: z.string(),
    responsablesIds: z.array(z.string()).default([]),
    fechaInicio: z.string().nullable().default(null),
    fechaLimite: z.string().nullable().default(null),
    // La aplicación de origen la marca como terminada, esté en la columna que esté.
    completadaEnOrigen: z.boolean().default(false),
    etiquetas: z.array(z.string()).default([]),
    url: z.string().nullable().default(null),
    ultimaActividad: z.string().nullable().default(null),
    creadaEn: z.string().nullable().default(null),
    completadaEn: z.string().nullable().default(null),
    // Textos que identifican la tarea al mencionarla en un commit, rama o PR.
    referencias: z.array(z.string()).default([]),
    // Enlaces adjuntos a la tarea; uno puede ser su PR.
    enlaces: z.array(z.string()).default([]),
  })),
});

/** Para columnas que agrupan trabajo (fases, sprints): no dicen en qué estado está cada tarea. */
export const POR_TAREA = 'por_tarea';

export const MapaEstadosSchema = z.record(z.string(), z.enum([...ESTADOS, POR_TAREA]));

const base = { tareaId: z.string().min(1) };

/** Acción genérica: qué cambiar, sin decir en qué aplicación. */
export const AccionSchema = z.discriminatedUnion('tipo', [
  z.object({
    ...base,
    tipo: z.literal('CAMBIAR_FECHA'),
    fechaLimite: z.string().refine((f) => !Number.isNaN(Date.parse(f)), 'no es una fecha válida'),
  }),
  z.object({
    ...base,
    tipo: z.literal('REASIGNAR'),
    // Nunca vacía: una lista vacía dejaría la tarea sin responsables.
    responsablesIds: z.array(z.string().min(1)).min(1),
  }),
  z.object({ ...base, tipo: z.literal('MOVER'), columnaId: z.string().min(1) }),
  z.object({ ...base, tipo: z.literal('COMENTAR'), comentario: z.string().trim().min(1) }),
]);
