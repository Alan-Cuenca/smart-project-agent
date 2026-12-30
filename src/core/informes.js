import { z } from 'zod';
import { aDia } from './fechas.js';

const DIA_MS = 24 * 60 * 60 * 1000;
const MAX_DIAS_SPRINT = 366;
/** A partir de aquí el gráfico avanza por semanas, para que se pueda leer. */
const MAX_PUNTOS_DIARIOS = 92;

const partes = (dia) => dia.split('-').map(Number);
const sumarDias = (dia, n) => { const [a, m, d] = partes(dia); return aDia(new Date(a, m - 1, d + n)); };
/** Primer instante del día siguiente. */
const finDe = (dia) => { const [a, m, d] = partes(dia); return new Date(a, m - 1, d + 1).getTime(); };
/** Días de calendario entre dos fechas. En UTC, para que un cambio de hora no reste un día. */
const diasEntre = (a, b) => (Date.parse(b) - Date.parse(a)) / DIA_MS;

const DiaSchema = z.iso.date('no es una fecha válida');

/** Qué tareas forman el sprint: cada equipo lo indica de una forma distinta en su tablero. */
export const SprintSchema = z.object({
  nombre: z.string().trim().min(1, 'Escribe un nombre').max(100),
  inicio: DiaSchema,
  fin: DiaSchema,
  alcance: z.discriminatedUnion('tipo', [
    z.object({ tipo: z.literal('fechas') }),
    z.object({ tipo: z.literal('todo') }),
    z.object({ tipo: z.literal('columna'), valor: z.string().min(1, 'Elige una columna') }),
    z.object({ tipo: z.literal('etiqueta'), valor: z.string().min(1, 'Elige una etiqueta') }),
  ]),
}).refine((s) => s.fin >= s.inicio, { path: ['fin'], message: 'El fin no puede ser anterior al inicio.' })
  .refine((s) => diasEntre(s.inicio, s.fin) <= MAX_DIAS_SPRINT, { path: ['fin'], message: 'Un sprint no puede durar más de un año.' });

function enAlcance(tarea, { inicio, fin, alcance }) {
  switch (alcance.tipo) {
    case 'todo': return true;
    case 'columna': return tarea.columna.id === alcance.valor;
    case 'etiqueta': return tarea.etiquetas.includes(alcance.valor);
    default: {
      const dia = tarea.fechaLimite && aDia(tarea.fechaLimite);
      return Boolean(dia) && dia >= inicio && dia <= fin;
    }
  }
}

/**
 * Añade a cada tarea terminada su fecha de cierre, deducida de los cambios del tablero:
 * la última vez que pasó de abierta a hecha. Queda en null si no se conoce.
 */
export function fecharCierres(snapshot, cambios) {
  const hechas = new Set(snapshot.columnas.filter((c) => c.estado === 'hecho').map((c) => c.id));
  const porTarea = Map.groupBy(cambios, (c) => c.tareaId);
  return snapshot.tareas.map((tarea) => {
    if (tarea.estado !== 'hecho') return { ...tarea, completadaEn: null };
    if (tarea.completadaEn) return tarea;
    let marcada = false;
    let enColumna = false;
    let cierre = null;
    for (const c of (porTarea.get(tarea.id) ?? []).toSorted((a, b) => Date.parse(a.fecha) - Date.parse(b.fecha))) {
      const antes = marcada || enColumna;
      if (c.completada !== undefined) marcada = c.completada;
      if (c.columnaId !== undefined) enColumna = hechas.has(c.columnaId);
      if (!antes && (marcada || enColumna)) cierre = c.fecha;
    }
    return { ...tarea, completadaEn: cierre };
  });
}

/** Tareas restantes al final de cada día. Los días futuros llevan `restantes: null`. */
function calcularBurndown(tareas, { inicio, fin }, ahora, conIdeal) {
  const total = diasEntre(inicio, fin);
  const paso = total > MAX_PUNTOS_DIARIOS ? 7 : 1;
  const dias = [];
  for (let i = 0; i < total; i += paso) dias.push(sumarDias(inicio, i));
  dias.push(fin);

  const hoy = aDia(ahora);
  const existentes = (dia) => tareas.filter((t) => !t.creadaEn || Date.parse(t.creadaEn) < finDe(dia));
  const base = existentes(inicio).length || tareas.length;
  return dias.map((dia) => ({
    dia,
    restantes: dia > hoy ? null
      : existentes(dia).filter((t) => !t.completadaEn || Date.parse(t.completadaEn) >= finDe(dia)).length,
    ideal: conIdeal ? base * (total === 0 ? 0 : 1 - diasEntre(inicio, dia) / total) : null,
  }));
}

const resumirTarea = ({ id, nombre, url, estado, responsables, fechaLimite, retrasada, completadaEn }) =>
  ({ id, nombre, url, estado, responsables: responsables.map((r) => r.nombre), fechaLimite, retrasada, completadaEn });

/** Periodo del proyecto completo: desde la primera tarea hasta hoy o hasta el último cierre. */
function periodoDelProyecto(tareas, ahora) {
  const hoy = aDia(ahora);
  const fechas = tareas.flatMap((t) => [t.creadaEn, t.completadaEn]).filter(Boolean).map(aDia).sort();
  const abiertas = tareas.some((t) => t.estado !== 'hecho');
  const cierres = tareas.map((t) => t.completadaEn).filter(Boolean).map(aDia).sort();
  return { inicio: fechas[0] ?? hoy, fin: abiertas ? hoy : cierres.at(-1) ?? hoy, alcance: { tipo: 'todo' } };
}

/**
 * Informe de un sprint o, si no se indica, del proyecto completo. Todo se calcula aquí, sin IA.
 *
 * @param {Object[]} tareasConCierre - Salida de `fecharCierres`.
 * @param {Object|null} sprint
 */
export function construirInforme(tareasConCierre, sprint, ahora = new Date()) {
  const periodo = sprint ?? periodoDelProyecto(tareasConCierre, ahora);
  const { inicio, fin } = periodo;
  const hoy = aDia(ahora);
  const tareas = tareasConCierre.filter((t) => enAlcance(t, periodo));

  // Lo que se cerró después del sprint no se completó en él.
  const hecha = (t) => t.estado === 'hecho' && (!t.completadaEn || Date.parse(t.completadaEn) < finDe(fin));
  const completadas = tareas.filter(hecha);
  const pendientes = tareas.filter((t) => !hecha(t));
  // Sin fecha de cierre no se sabe en qué punto del gráfico restarla.
  const sinFechaCierre = completadas.filter((t) => !t.completadaEn).length;
  const estado = hoy < inicio ? 'futuro' : hoy > fin ? 'terminado' : 'activo';

  const personas = new Map();
  for (const t of tareas) {
    for (const nombre of t.responsables.length ? t.responsables.map((r) => r.nombre) : ['Sin responsable']) {
      const cuenta = personas.get(nombre) ?? { nombre, completadas: 0, pendientes: 0 };
      cuenta[hecha(t) ? 'completadas' : 'pendientes']++;
      personas.set(nombre, cuenta);
    }
  }

  return {
    inicio, fin, estado,
    diasRestantes: estado === 'activo' ? diasEntre(hoy, fin) : null,
    total: tareas.length,
    completadas: completadas.length,
    pendientes: pendientes.length,
    porcentaje: tareas.length ? Math.round((completadas.length / tareas.length) * 100) : 0,
    // Trabajo que apareció con el sprint ya empezado.
    agregadas: sprint ? tareas.filter((t) => t.creadaEn && Date.parse(t.creadaEn) >= finDe(inicio)).length : 0,
    sinFechaCierre,
    porPersona: [...personas.values()].sort((a, b) => b.completadas + b.pendientes - a.completadas - a.pendientes),
    tareasPendientes: pendientes.map(resumirTarea),
    tareasCompletadas: completadas.map(resumirTarea)
      .sort((a, b) => (Date.parse(b.completadaEn) || 0) - (Date.parse(a.completadaEn) || 0)),
    burndown: calcularBurndown(tareas.filter((t) => t.estado !== 'hecho' || t.completadaEn), periodo, ahora, Boolean(sprint)),
    proyeccion: sprint && estado === 'activo' ? proyectar(completadas, pendientes.length, inicio, fin, hoy) : null,
  };
}

/** Si se mantiene el ritmo del sprint, cuándo terminaría. Con menos de tres días o tareas cerradas no hay ritmo que medir. */
function proyectar(completadas, restantes, inicio, fin, hoy) {
  const transcurridos = diasEntre(inicio, hoy) + 1;
  const cerradas = completadas.filter((t) => t.completadaEn && aDia(t.completadaEn) >= inicio).length;
  if (restantes === 0 || cerradas < 3 || transcurridos < 3) return null;
  const termina = sumarDias(hoy, Math.ceil(restantes / (cerradas / transcurridos)));
  return { termina, aTiempo: termina <= fin };
}
