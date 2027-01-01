import { PlanSchema } from './plan.js';

const quitarTildes = (texto) => texto.normalize('NFD').replace(/\p{M}/gu, '');

/** La IA no siempre respeta el formato de las claves: "Diseño_BD" pasa a "diseno-bd", también donde se cita. */
export const aClave = (texto) =>
  quitarTildes(String(texto)).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '');

const aClaves = (lista = []) => [...new Set(lista.map(aClave))];

/** Fase y tarea tal como las escribe la IA, con sus claves normalizadas. `previa` completa lo que no indicó. */
const aFase = (f) => ({ clave: aClave(f.clave), nombre: f.nombre, dependeDe: aClaves(f.dependeDe) });
const aTarea = (t, previa) => ({
  clave: aClave(t.clave),
  nombre: t.nombre,
  descripcion: t.descripcion ?? previa?.descripcion ?? '',
  fase: aClave(t.fase),
  dias: Math.max(1, Math.ceil(t.dias)),
  responsables: aClaves(t.responsables),
  dependeDe: aClaves(t.dependeDe),
  // Vacía la quita; sin indicar, se queda como estaba.
  noAntesDe: (t.noAntesDe ?? previa?.noAntesDe) || null,
});

/** Plan con las fases y tareas de la IA sobre los datos del proyecto, que ella no puede cambiar. */
export const conContenido = (plan, { fases, tareas }) =>
  PlanSchema.parse({ ...plan, fases: fases.map(aFase), tareas: tareas.map((t) => aTarea(t)) });

/** Quita elementos y hace que quienes los esperaban pasen a esperar a lo que ellos esperaban. */
export function quitar(lista, eliminadas) {
  const previas = new Map(lista.map((e) => [e.clave, e.dependeDe]));
  const resolver = (claves, vistas = new Set()) => claves.flatMap((c) => {
    if (!eliminadas.has(c)) return [c];
    if (vistas.has(c)) return [];
    vistas.add(c);
    return resolver(previas.get(c) ?? [], vistas);
  });
  return lista.filter((e) => !eliminadas.has(e.clave))
    .map((e) => ({ ...e, dependeDe: [...new Set(resolver(e.dependeDe))].filter((c) => c !== e.clave) }));
}

/** Sustituye los que ya existen en su sitio; los nuevos van tras el último al que esperan, o al final. */
function combinar(lista, guardados) {
  const resultado = [...lista];
  for (const nuevo of guardados) {
    const i = resultado.findIndex((e) => e.clave === nuevo.clave);
    if (i >= 0) { resultado[i] = nuevo; continue; }
    const tras = Math.max(...nuevo.dependeDe.map((c) => resultado.findIndex((e) => e.clave === c)), -1);
    resultado.splice(tras >= 0 ? tras + 1 : resultado.length, 0, nuevo);
  }
  return resultado;
}

/**
 * Aplica solo los cambios que pidió la IA. Lo que no menciona queda intacto: si devolviera
 * el plan entero, podría perder o alterar tareas sin que nadie se lo pidiera.
 */
export function aplicarCambios(plan, cambios) {
  const tareas = new Map(plan.tareas.map((t) => [t.clave, t]));
  const fases = combinar(plan.fases, (cambios.fasesGuardadas ?? []).map(aFase));
  const guardadas = (cambios.tareasGuardadas ?? []).map((t) => aTarea(t, tareas.get(aClave(t.clave))));
  const combinadas = combinar(plan.tareas, guardadas);

  const fasesFuera = new Set(aClaves(cambios.fasesEliminadas));
  const tareasFuera = new Set([
    ...aClaves(cambios.tareasEliminadas),
    // Al quitar una fase se van sus tareas, salvo las que se movieron a otra.
    ...combinadas.filter((t) => fasesFuera.has(t.fase)).map((t) => t.clave),
  ]);
  const fecha = (nueva, actual) => (nueva === undefined ? actual : nueva || null);
  return PlanSchema.parse({
    ...plan,
    inicio: cambios.inicio || plan.inicio,
    entrega: fecha(cambios.entrega, plan.entrega),
    festivos: [...new Set([...plan.festivos, ...(cambios.festivosNuevos ?? [])])].sort(),
    fases: quitar(fases, fasesFuera),
    tareas: quitar(combinadas, tareasFuera),
  });
}

const CAMPOS = {
  proyecto: ['nombre', 'descripcion', 'inicio', 'entrega', 'diasLaborables', 'festivos'],
  fase: ['nombre', 'dependeDe'],
  tarea: ['nombre', 'descripcion', 'fase', 'dias', 'responsables', 'dependeDe', 'noAntesDe'],
  persona: ['nombre', 'rol', 'correo', 'dedicacion', 'asignable'],
};
// El orden de una lista de claves no significa nada.
const comparable = (valor) => JSON.stringify(Array.isArray(valor) ? valor.toSorted() : valor);

/**
 * Qué cambió entre dos versiones. Lo calcula el código, no la IA, para que quien
 * aprueba vea lo que de verdad va a cambiar.
 *
 * @returns {{tipo: 'NUEVO'|'ELIMINADO'|'CAMBIADO', elemento: string, clave: string|null, nombre: string,
 *   campos: {campo: string, antes: *, despues: *}[]}[]}
 */
export function compararPlanes(antes, despues) {
  const camposDe = (elemento, a, b) => CAMPOS[elemento].filter((c) => comparable(a[c]) !== comparable(b[c]))
    .map((campo) => ({ campo, antes: a[campo], despues: b[campo] }));
  const entre = (elemento, listaA, listaB) => {
    const anteriores = new Map(listaA.map((e) => [e.clave, e]));
    const nuevos = new Set(listaB.map((e) => e.clave));
    const linea = (tipo, { clave, nombre }, campos = []) => ({ tipo, elemento, clave, nombre, campos });
    return [
      ...listaA.filter((e) => !nuevos.has(e.clave)).map((e) => linea('ELIMINADO', e)),
      ...listaB.flatMap((e) => {
        const previo = anteriores.get(e.clave);
        if (!previo) return [linea('NUEVO', e)];
        const campos = camposDe(elemento, previo, e);
        return campos.length > 0 ? [linea('CAMBIADO', e, campos)] : [];
      }),
    ];
  };
  const proyecto = camposDe('proyecto', antes, despues);
  return [
    ...(proyecto.length > 0 ? [{ tipo: 'CAMBIADO', elemento: 'proyecto', clave: null, nombre: despues.nombre, campos: proyecto }] : []),
    ...entre('persona', antes.equipo, despues.equipo),
    ...entre('fase', antes.fases, despues.fases),
    ...entre('tarea', antes.tareas, despues.tareas),
  ];
}
