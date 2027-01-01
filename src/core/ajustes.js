import { z } from 'zod';
import { esZonaValida } from './fechas.js';

export const CODIGOS_ALERTA = [
  'ENTREGA_VENCIDA', 'TAREAS_VENCIDAS', 'FUERA_DE_PLAZO', 'CI_FALLIDO', 'VENCEN_PRONTO', 'SIN_RESPONSABLE',
  'REVISOR_ASIGNADO', 'FUNCIONALIDADES_EN_FASE_DE_PRUEBAS', 'REPOSITORIO_INACTIVO', 'CONCENTRACION_DE_COMMITS',
  'MIEMBRO_SIN_CONFIGURAR',
];

const Hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'no es una hora válida (HH:MM)');
/** 0 es domingo, como en JavaScript. */
const Dia = z.number().int().min(0).max(6);

/** Reglas de cada proyecto, iguales para cualquier aplicación. Todo es opcional. */
export const AjustesSchema = z.object({
  /** Último día para entregar el proyecto. */
  entrega: z.iso.date('no es una fecha válida').nullable().default(null),
  /** null: la zona del servidor. */
  zona: z.string().refine(esZonaValida, 'no es una zona horaria válida').nullable().default(null),
  /** Aprobar comprueba los cambios sin enviarlos a la aplicación. */
  simulacion: z.boolean().default(false),
  /** Por ID de persona o por "@usuario", para poder configurarlo antes de leer el tablero. */
  equipo: z.record(z.string(), z.object({
    rol: z.string().trim().max(60).default(''),
    // false para quien participa pero no ejecuta tareas, como un revisor.
    asignable: z.boolean().default(true),
    // Usuarios o correos con los que firma sus commits, para atribuírselos.
    git: z.array(z.string().trim().min(1).max(200)).max(10).default([]),
    /** Para avisarle de sus tareas. Nunca se envía a la IA. */
    correo: z.email('no es un correo válido').nullable().default(null),
  })).default({}),
  /** Personas del plan sin cuenta en el tablero: solo se les puede avisar por correo. */
  externos: z.array(z.object({
    clave: z.string().min(1).max(40),
    nombre: z.string().trim().min(1).max(100),
    rol: z.string().trim().max(60).default(''),
    correo: z.email('no es un correo válido').nullable().default(null),
  })).max(50).default([]),
  /** En la zona del proyecto. */
  programacion: z.object({
    diaria: z.object({
      activa: z.boolean().default(true),
      hora: Hora.default('08:00'),
      dias: z.array(Dia).min(1, 'elige al menos un día').default([1, 2, 3, 4, 5]),
    }).prefault({}),
    semanal: z.object({
      activa: z.boolean().default(true),
      hora: Hora.default('17:00'),
      dia: Dia.default(5),
    }).prefault({}),
    /** Pendientes a cada persona del equipo. Desactivado: escribe a terceros. */
    equipo: z.object({
      activa: z.boolean().default(false),
      hora: Hora.default('08:00'),
      dia: Dia.default(1),
    }).prefault({}),
  }).prefault({}),
  alertas: z.object({
    desactivadas: z.array(z.enum(CODIGOS_ALERTA)).default([]),
    horasAviso: z.number().int().min(1).max(336).default(48),
    // No más que las semanas de actividad que se leen del repositorio.
    diasInactividad: z.number().int().min(1).max(28).default(3),
  }).prefault({}),
});

export const AJUSTES_POR_DEFECTO = AjustesSchema.parse({});

/** Configuración de una persona del tablero, o undefined si no tiene. */
export const ajustesDePersona = (equipo, persona) =>
  equipo[persona.id] ?? (persona.usuario ? equipo[`@${persona.usuario.toLowerCase()}`] : undefined);
