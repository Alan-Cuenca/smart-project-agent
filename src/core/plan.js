import { z } from 'zod';

/**
 * Plan de un proyecto: qué hay que hacer, en qué fases, quién y qué depende de qué.
 * No guarda fechas de las tareas: se calculan siempre (`cronograma.js`), para que nunca
 * contradigan las dependencias.
 */

/** Identifica cada elemento dentro del plan. Legible, porque también la escribe la IA. */
const Clave = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'usa solo minúsculas, números y guiones');
// Un año mal escrito obligaría a recorrer siglos de calendario.
const Dia = z.iso.date('no es una fecha válida').refine((d) => d >= '2000' && d < '2100', 'revisa el año');
const texto = (max) => z.string().trim().max(max);

const PersonaSchema = z.object({
  clave: Clave,
  nombre: texto(100).min(1),
  rol: texto(60).default(''),
  /** Para avisarle de sus tareas. Nunca se envía a la IA. */
  correo: z.email('no es un correo válido').nullable().default(null),
  /** Parte de su jornada que dedica al proyecto. */
  dedicacion: z.number().int().min(10).max(100).default(100),
  // false para quien participa pero no ejecuta tareas, como un revisor.
  asignable: z.boolean().default(true),
});

const FaseSchema = z.object({
  clave: Clave,
  nombre: texto(100).min(1),
  /** Fases que deben terminar antes de empezar esta. Sin ninguna, puede solaparse con las demás. */
  dependeDe: z.array(Clave).max(20).default([]),
});

const TareaSchema = z.object({
  clave: Clave,
  nombre: texto(200).min(1),
  descripcion: texto(2000).default(''),
  fase: Clave,
  /** Días laborables con dedicación completa. */
  dias: z.number().int().min(1).max(60),
  responsables: z.array(Clave).max(10).default([]),
  dependeDe: z.array(Clave).max(50).default([]),
  /** Para lo que tiene una fecha impuesta, como una reunión con el cliente. */
  noAntesDe: Dia.nullable().default(null),
});

export const PlanSchema = z.object({
  nombre: texto(120).min(1),
  descripcion: texto(5000).default(''),
  inicio: Dia,
  /** Último día para entregar. null si todavía no hay plazo. */
  entrega: Dia.nullable().default(null),
  /** 0 es domingo, como en JavaScript. */
  diasLaborables: z.array(z.number().int().min(0).max(6)).min(1, 'elige al menos un día').default([1, 2, 3, 4, 5]),
  festivos: z.array(Dia).max(200).default([]),
  equipo: z.array(PersonaSchema).max(50).default([]),
  fases: z.array(FaseSchema).min(1, 'añade al menos una fase').max(20),
  tareas: z.array(TareaSchema).max(200).default([]),
}).superRefine((plan, ctx) => {
  const error = (path, message) => ctx.addIssue({ code: 'custom', path, message });
  if (plan.entrega && plan.entrega < plan.inicio) error(['entrega'], 'es anterior al inicio');

  for (const lista of ['equipo', 'fases', 'tareas']) {
    const vistas = new Set();
    plan[lista].forEach(({ clave }, i) => {
      if (vistas.has(clave)) error([lista, i, 'clave'], `«${clave}» está repetida`);
      vistas.add(clave);
    });
  }

  const fases = new Map(plan.fases.map((f) => [f.clave, f]));
  const tareas = new Map(plan.tareas.map((t) => [t.clave, t]));
  const personas = new Map(plan.equipo.map((p) => [p.clave, p]));
  let completo = true;
  const exigir = (mapa, claves, path, que) => claves.filter((c) => !mapa.has(c)).forEach((c) => {
    completo = false;
    error(path, `no existe ${que} «${c}»`);
  });
  plan.fases.forEach((f, i) => exigir(fases, f.dependeDe, ['fases', i, 'dependeDe'], 'la fase'));
  plan.tareas.forEach((t, i) => {
    exigir(fases, [t.fase], ['tareas', i, 'fase'], 'la fase');
    exigir(tareas, t.dependeDe, ['tareas', i, 'dependeDe'], 'la tarea');
    exigir(personas, t.responsables, ['tareas', i, 'responsables'], 'la persona');
    for (const p of t.responsables.map((c) => personas.get(c)).filter((p) => p?.asignable === false)) {
      error(['tareas', i, 'responsables'], `${p.nombre} no recibe tareas`);
    }
  });
  if (!completo) return;

  const cicloFases = buscarCiclo(new Map(plan.fases.map((f) => [f.clave, f.dependeDe])));
  if (cicloFases) {
    error(['fases'], `se esperan unas a otras: ${cicloFases.map((c) => fases.get(c).nombre).join(' → ')}`);
    return;
  }
  const ciclo = buscarCiclo(previasDeTareas(plan));
  if (ciclo) error(['tareas'], `se esperan unas a otras: ${ciclo.map((c) => tareas.get(c).nombre).join(' → ')}`);
});

/** @returns {string[]|null} Un recorrido que vuelve a su inicio, o null si no hay ninguno. */
function buscarCiclo(previas) {
  const revisadas = new Set();
  const camino = [];
  const visitar = (clave) => {
    if (camino.includes(clave)) return [...camino.slice(camino.indexOf(clave)), clave];
    if (revisadas.has(clave)) return null;
    camino.push(clave);
    for (const previa of previas.get(clave)) {
      const ciclo = visitar(previa);
      if (ciclo) return ciclo;
    }
    camino.pop();
    revisadas.add(clave);
    return null;
  };
  for (const clave of previas.keys()) {
    const ciclo = visitar(clave);
    // Se recorre hacia atrás; al revés se lee en el orden de trabajo.
    if (ciclo) return ciclo.reverse();
  }
  return null;
}

/**
 * Tareas que deben terminar antes de cada una: las suyas y las de las fases previas.
 * @returns {Map<string, string[]>}
 */
export function previasDeTareas({ fases, tareas }) {
  const porFase = Map.groupBy(tareas, (t) => t.fase);
  const dependencias = new Map(fases.map((f) => [f.clave, f.dependeDe]));
  /** También las indirectas: una fase vacía no debe romper la cadena. */
  const anteriores = (clave, vistas = new Set()) => {
    for (const previa of dependencias.get(clave)) {
      if (vistas.has(previa)) continue;
      vistas.add(previa);
      anteriores(previa, vistas);
    }
    return vistas;
  };
  const deFase = new Map(fases.map((f) =>
    [f.clave, [...anteriores(f.clave)].flatMap((c) => (porFase.get(c) ?? []).map((t) => t.clave))]));
  return new Map(tareas.map((t) => [t.clave, [...new Set([...t.dependeDe, ...deFase.get(t.fase)])]]));
}
