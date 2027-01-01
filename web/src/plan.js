import { aClave, aplicarCambios } from '../../src/core/cambiosPlan.js';
import { PlanSchema } from '../../src/core/plan.js';
import { dia, diaCorto, plural } from './formato.js';

/** Operaciones de la pantalla del plan. Las reglas son las del servidor: aquí solo se preparan y se explican. */

const DIAS_SEMANA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const CAMPOS = {
  nombre: 'Nombre', descripcion: 'Descripción', inicio: 'Inicio', entrega: 'Entrega', diasLaborables: 'Días laborables',
  festivos: 'Festivos', fase: 'Fase', dias: 'Duración', responsables: 'Responsables', dependeDe: 'Espera a',
  noAntesDe: 'No empezar antes de', rol: 'Rol', correo: 'Correo', dedicacion: 'Dedicación', asignable: 'Recibe tareas',
};
const LISTAS = { equipo: 'Persona', fases: 'Fase', tareas: 'Tarea' };

/** Mensajes para quien edita, a partir de un error de `PlanSchema` o de la API. */
export function problemas(error, plan) {
  if (!error.issues) return [error.message];
  return error.issues.map(({ path: [raiz, i, campo], message }) => {
    if (!LISTAS[raiz]) return `${CAMPOS[raiz] ?? 'Plan'}: ${message}`;
    // Los bucles afectan a varias: el mensaje ya las nombra.
    if (i === undefined) return `Las ${raiz} ${message}`;
    const donde = `${LISTAS[raiz]} «${plan?.[raiz]?.[i]?.nombre || i + 1}»`;
    return campo && CAMPOS[campo] ? `${donde}, ${CAMPOS[campo].toLowerCase()}: ${message}` : `${donde}: ${message}`;
  });
}

/** Clave legible que no usa nadie más. Una vez creada no cambia, aunque cambie el nombre. */
export function nuevaClave(nombre, usadas) {
  const raiz = aClave(nombre).slice(0, 36).replace(/-+$/, '') || 'n';
  let clave = raiz;
  for (let n = 2; usadas.includes(clave); n++) clave = `${raiz}-${n}`;
  return clave;
}

const claves = (lista) => lista.map((e) => e.clave);

/** @param {Object} tarea - Sin `clave` si es nueva. */
export const guardarTarea = (plan, tarea) => aplicarCambios(plan, {
  tareasGuardadas: [{ ...tarea, clave: tarea.clave ?? nuevaClave(tarea.nombre, claves(plan.tareas)), noAntesDe: tarea.noAntesDe || '' }],
});
export const guardarFase = (plan, fase) => aplicarCambios(plan, {
  fasesGuardadas: [{ ...fase, clave: fase.clave ?? nuevaClave(fase.nombre, claves(plan.fases)) }],
});
/** Lo que esperaba a lo eliminado pasa a esperar a lo anterior. */
export const eliminarTarea = (plan, clave) => aplicarCambios(plan, { tareasEliminadas: [clave] });
export const eliminarFase = (plan, clave) => aplicarCambios(plan, { fasesEliminadas: [clave] });

/** Datos del proyecto tal como los edita el formulario. `id` distingue las filas del equipo. */
export const aFormulario = (plan) => ({
  nombre: plan.nombre ?? '',
  descripcion: plan.descripcion ?? '',
  inicio: plan.inicio ?? '',
  entrega: plan.entrega ?? '',
  diasLaborables: plan.diasLaborables ?? [1, 2, 3, 4, 5],
  festivos: plan.festivos ?? [],
  equipo: (plan.equipo ?? []).map((p) => ({ ...p, id: p.clave, correo: p.correo ?? '' })),
});

/** Inverso de `aFormulario`. Da una clave a las personas nuevas. */
export function desdeFormulario({ equipo, entrega, festivos, ...datos }) {
  const personas = [];
  for (const { id, ...persona } of equipo) {
    const usadas = [...claves(equipo), ...claves(personas)];
    personas.push({
      ...persona, clave: persona.clave ?? nuevaClave(persona.nombre, usadas),
      correo: persona.correo.trim() || null, dedicacion: Number(persona.dedicacion),
    });
  }
  return { ...datos, entrega: entrega || null, festivos: [...new Set(festivos)].sort(), equipo: personas };
}

/** Cambia los datos del proyecto. Las tareas de quien ya no está o ya no recibe quedan sin esa persona. */
export function conDatos(plan, datos) {
  const asignables = new Set(datos.equipo.filter((p) => p.asignable).map((p) => p.clave));
  return PlanSchema.parse({
    ...plan, ...datos,
    tareas: plan.tareas.map((t) => ({ ...t, responsables: t.responsables.filter((c) => asignables.has(c)) })),
  });
}

/** Una línea legible por cada cambio de `compararPlanes`. */
export function describirCambio({ tipo, elemento, nombre, campos }, antes, despues) {
  const nombres = (lista) => new Map([...antes[lista], ...despues[lista]].map((e) => [e.clave, e.nombre]));
  const cita = (valores, lista) => valores.map((c) => nombres(lista).get(c) ?? c).join(', ') || 'nadie';
  const valor = (campo, v) => {
    if (campo === 'responsables') return cita(v, 'equipo');
    if (campo === 'dependeDe') return v.length === 0 ? 'nada' : cita(v, elemento === 'fase' ? 'fases' : 'tareas');
    if (campo === 'fase') return cita([v], 'fases');
    if (campo === 'dias') return plural(v, 'día', 'días');
    if (campo === 'dedicacion') return `${v} %`;
    if (campo === 'asignable') return v ? 'sí' : 'no';
    if (['inicio', 'entrega', 'noAntesDe'].includes(campo)) return v ? dia(v) : 'sin fecha';
    if (campo === 'diasLaborables') return v.toSorted().map((d) => DIAS_SEMANA[d]).join(', ');
    if (campo === 'festivos') return v.map(diaCorto).join(', ') || 'ninguno';
    return v || 'vacío';
  };
  const que = { proyecto: 'Proyecto', persona: 'Persona', fase: 'Fase', tarea: 'Tarea' }[elemento];
  return {
    titulo: `${que} «${nombre}»`,
    accion: { NUEVO: 'Nueva', ELIMINADO: 'Eliminada', CAMBIADO: 'Cambiada' }[tipo],
    tono: { NUEVO: 'bien', ELIMINADO: 'mal', CAMBIADO: 'neutro' }[tipo],
    detalles: campos.map(({ campo, antes: a, despues: d }) =>
      (campo === 'descripcion' ? 'Descripción actualizada' : `${CAMPOS[campo]}: ${valor(campo, a)} → ${valor(campo, d)}`)),
  };
}

const MS_DIA = 24 * 60 * 60 * 1000;
const sumar = (d, n) => new Date(Date.parse(d) + n * MS_DIA).toISOString().slice(0, 10);

/**
 * Escala del cronograma: convierte días en porcentajes del ancho.
 * Cada marca es el lunes de una semana o, si son muchas, el primer día de un mes.
 */
export function crearEscala(inicio, fin) {
  const total = (Date.parse(fin) - Date.parse(inicio)) / MS_DIA + 1;
  const x = (d) => ((Date.parse(d) - Date.parse(inicio)) / MS_DIA / total) * 100;
  const porMeses = total > 70;
  const marcas = [];
  for (let d = inicio; d <= fin; d = sumar(d, 1)) {
    if (porMeses ? d.endsWith('-01') : new Date(d).getUTCDay() === 1) marcas.push(d);
  }
  const paso = Math.ceil(marcas.length / 12);
  return {
    porMeses,
    marcas: marcas.filter((_, i) => i % paso === 0).map((d) => ({ dia: d, x: x(d) })),
    /** El último día se incluye entero. */
    barra: (desde, hasta) => ({ left: `${x(desde)}%`, width: `${x(sumar(hasta, 1)) - x(desde)}%` }),
    /** Final de un día, para marcar la entrega. */
    final: (d) => x(sumar(d, 1)),
  };
}
