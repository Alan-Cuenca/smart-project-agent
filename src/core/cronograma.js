import { sumarDias } from './fechas.js';
import { previasDeTareas } from './plan.js';

/**
 * Calendario de trabajo contado en días laborables: el 0 es el primero del proyecto.
 * Así sumar duraciones no obliga a pensar en fines de semana ni festivos.
 */
function crearCalendario({ inicio, diasLaborables, festivos }) {
  const semana = new Set(diasLaborables);
  const libres = new Set(festivos);
  const dias = [];
  let siguiente = inicio;
  const avanzar = () => {
    while (!semana.has(new Date(siguiente).getUTCDay()) || libres.has(siguiente)) siguiente = sumarDias(siguiente, 1);
    dias.push(siguiente);
    siguiente = sumarDias(siguiente, 1);
  };
  const dia = (n) => {
    while (dias.length <= n) avanzar();
    return dias[n];
  };
  /** Primer día laborable que no es anterior a la fecha. */
  const desde = (fecha) => {
    while (dias.length === 0 || dias.at(-1) < fecha) avanzar();
    return dias.findIndex((d) => d >= fecha);
  };
  /** Cuántos días laborables hay hasta la fecha, incluida. */
  const hasta = (fecha) => {
    const n = desde(fecha);
    return dias[n] === fecha ? n + 1 : n;
  };
  return { dia, desde, hasta };
}

/** Días laborables del plan entre dos fechas, ambas incluidas. */
export const contarLaborables = (plan, desde, hasta) => crearCalendario({ ...plan, inicio: desde }).hasta(hasta);

export const primerLaborable = (plan, desde) => crearCalendario({ ...plan, inicio: desde }).dia(0);

/** Orden en que cada tarea va después de todas las que necesita. El plan ya se validó sin ciclos. */
function ordenar(claves, previas) {
  const orden = new Set();
  const visitar = (clave) => {
    if (orden.has(clave)) return;
    previas.get(clave).forEach(visitar);
    orden.add(clave);
  };
  claves.forEach(visitar);
  return [...orden];
}

/** Último día en que puede terminar cada tarea sin retrasar el final. */
function ultimosFines(orden, previas, duracion, final) {
  const limite = new Map(orden.map((c) => [c, final]));
  for (const clave of orden.toReversed()) {
    for (const previa of previas.get(clave)) {
      limite.set(previa, Math.min(limite.get(previa), limite.get(clave) - duracion.get(clave)));
    }
  }
  return limite;
}

/**
 * Calcula las fechas de un plan. Respeta las dependencias, el calendario y que nadie haga
 * dos tareas a la vez. Si no cabe en el plazo no lo recorta: indica cuánto se pasa.
 *
 * @param {Object} plan - Salida de `PlanSchema`. Una tarea puede traer su `duracion` en días laborables,
 *   ya contada la dedicación; se usa al replanificar.
 */
export function calcularCronograma(plan) {
  const calendario = crearCalendario(plan);
  const personas = new Map(plan.equipo.map((p) => [p.clave, p]));
  const tareas = new Map(plan.tareas.map((t) => [t.clave, t]));
  const previas = previasDeTareas(plan);
  const orden = ordenar([...tareas.keys()], previas);

  // Con media jornada se tarda el doble. Si son varios, manda quien menos tiempo tiene.
  const duracion = new Map(plan.tareas.map((t) => {
    const dedicacion = Math.min(100, ...t.responsables.map((c) => personas.get(c).dedicacion));
    return [t.clave, t.duracion ?? Math.ceil((t.dias * 100) / dedicacion)];
  }));
  const minimo = new Map(plan.tareas.map((t) => [t.clave, t.noAntesDe ? calendario.desde(t.noAntesDe) : 0]));

  // Ante dos tareas para la misma persona va primero la que menos espera admite.
  const urgencia = ultimosFines(orden, previas, duracion, 0);
  const posicion = new Map(plan.tareas.map((t, i) => [t.clave, i]));
  const prioridad = (a, b) => (urgencia.get(a) - duracion.get(a)) - (urgencia.get(b) - duracion.get(b))
    || posicion.get(a) - posicion.get(b);

  const inicio = new Map();
  const fin = new Map(); // Exclusivo: el primer día en que ya está libre.
  const ocupacion = new Map(plan.equipo.map((p) => [p.clave, []]));
  const pendientes = new Set(orden);
  while (pendientes.size > 0) {
    const [clave] = [...pendientes].filter((c) => previas.get(c).every((p) => fin.has(p))).sort(prioridad);
    const dura = duracion.get(clave);
    const ocupados = tareas.get(clave).responsables.flatMap((p) => ocupacion.get(p));
    let desde = Math.max(minimo.get(clave), ...previas.get(clave).map((p) => fin.get(p)));
    for (let choque; (choque = ocupados.find((o) => o.inicio < desde + dura && o.fin > desde));) desde = choque.fin;
    inicio.set(clave, desde);
    fin.set(clave, desde + dura);
    tareas.get(clave).responsables.forEach((p) => ocupacion.get(p).push({ clave, inicio: desde, fin: desde + dura }));
    pendientes.delete(clave);
  }

  // La holgura cuenta también que cada persona debe terminar una tarea para empezar la siguiente.
  const esperas = new Map([...previas].map(([c, lista]) => [c, [...lista]]));
  for (const trabajos of ocupacion.values()) {
    trabajos.sort((a, b) => a.inicio - b.inicio);
    trabajos.slice(1).forEach((t, i) => esperas.get(t.clave).push(trabajos[i].clave));
  }
  const total = Math.max(0, ...fin.values());
  const porInicio = [...orden].sort((a, b) => inicio.get(a) - inicio.get(b));
  const limite = ultimosFines(porInicio, esperas, duracion, total);

  const fechas = (claves) => (claves.length === 0 ? { inicio: null, fin: null } : {
    inicio: calendario.dia(Math.min(...claves.map((c) => inicio.get(c)))),
    fin: calendario.dia(Math.max(...claves.map((c) => fin.get(c))) - 1),
  });
  const disponibles = plan.entrega && calendario.hasta(plan.entrega);
  const exceso = plan.entrega ? Math.max(0, total - disponibles) : 0;

  return {
    ...fechas(orden),
    diasLaborables: total,
    cabe: exceso === 0,
    /** Días laborables que faltan para que quepa. */
    diasDeExceso: exceso,
    /** Días laborables libres antes de la entrega; null si no hay plazo. */
    margen: plan.entrega ? Math.max(0, disponibles - total) : null,
    fases: plan.fases.map(({ clave }) => ({ clave, ...fechas(plan.tareas.filter((t) => t.fase === clave).map((t) => t.clave)) })),
    tareas: plan.tareas.map(({ clave }) => {
      const holgura = limite.get(clave) - fin.get(clave);
      return {
        clave, ...fechas([clave]), diasLaborables: duracion.get(clave), holgura,
        /** Si se retrasa, se retrasa todo el proyecto. */
        critica: holgura === 0,
        fueraDePlazo: Boolean(plan.entrega) && fin.get(clave) > disponibles,
      };
    }),
    equipo: plan.equipo.map(({ clave }) => ({
      clave, tareas: ocupacion.get(clave).length, diasLaborables: ocupacion.get(clave).reduce((n, t) => n + t.fin - t.inicio, 0),
    })),
    sinResponsable: plan.tareas.filter((t) => t.responsables.length === 0).map((t) => t.clave),
  };
}
