import { quitar } from './cambiosPlan.js';
import { calcularCronograma, contarLaborables, primerLaborable } from './cronograma.js';
import { aDia, diasEntre, formatearDia } from './fechas.js';
import { previasDeTareas } from './plan.js';

const maximo = (dias) => dias.filter(Boolean).toSorted().at(-1) ?? null;
/** Fuera de este rango es una errata, y obligaría a recorrer siglos de calendario. */
const diaDe = (fecha, zona) => {
  const dia = fecha && aDia(fecha, zona);
  return dia && dia >= '2000' && dia < '2100' ? dia : null;
};

/** Personas del plan que tienen ahora una tarjeta. El tablero manda, salvo para quien no tiene cuenta en él. */
function crearResponsables({ plan, creacion }, equipo) {
  const usuarios = creacion.usuarios ?? {};
  const porUsuario = new Map(Object.entries(usuarios).map(([clave, usuario]) => [usuario.toLowerCase(), clave]));
  return (tarea, tarjeta) => [
    ...tarea.responsables.filter((c) => !usuarios[c]),
    ...tarjeta.responsables.map(({ id, nombre, usuario }) => {
      const clave = porUsuario.get(usuario?.toLowerCase());
      if (clave && plan.equipo.some((p) => p.clave === clave)) return clave;
      // Se unió después: cuenta con toda su jornada.
      const nueva = `tablero:${id}`;
      if (!equipo.some((p) => p.clave === nueva)) equipo.push({ clave: nueva, nombre, dedicacion: 100 });
      return nueva;
    }),
  ];
}

/**
 * Compara el plan aprobado con el tablero y calcula a qué fechas habría que mover lo que no llega.
 *
 * Parte de las fechas del tablero, para respetar lo que el equipo haya cambiado a mano, y toma del
 * plan lo que el tablero no sabe: qué espera a qué, el calendario y la dedicación. Solo retrasa:
 * adelantar una tarea porque hay hueco cambiaría fechas que nadie ha pedido cambiar.
 *
 * @param {Object} registro - Plan guardado, con los ID de sus tarjetas en `creacion.tareas`.
 * @param {Object} snapshot - Con `completadaEn` en sus tareas.
 * @param {Object<string, number>} [dias] - Días laborables que faltan en las tareas en marcha, por clave.
 */
export function calcularSeguimiento({ registro, snapshot, dias = {}, ahora = new Date() }) {
  const { plan, creacion } = registro;
  const { zona } = snapshot;
  const hoy = aDia(ahora, zona);
  const entrega = snapshot.entrega?.dia ?? null;
  const previsto = new Map(calcularCronograma(plan).tareas.map((t) => [t.clave, t]));
  const tarjetas = new Map(snapshot.tareas.map((t) => [t.id, t]));
  const tarjetaDe = (clave) => tarjetas.get(creacion.tareas[clave]);
  const equipo = [...plan.equipo];
  const responsablesDe = crearResponsables(registro, equipo);

  // Lo terminado ya no hace esperar a nadie. Lo que se quitó del tablero, tampoco, pero lo que
  // esperaba a través de ello sigue esperando a lo anterior.
  const hechas = new Set(plan.tareas.filter((t) => tarjetaDe(t.clave)?.estado === 'hecho').map((t) => t.clave));
  const quitadas = new Set(plan.tareas.filter((t) => !tarjetaDe(t.clave)).map((t) => t.clave));
  const abiertas = quitar(
    plan.tareas.filter((t) => !hechas.has(t.clave)).map((t) => ({ ...t, dependeDe: t.dependeDe.filter((c) => !hechas.has(c)) })),
    quitadas
  );
  const previas = previasDeTareas({ ...plan, tareas: abiertas });

  const situacion = new Map();
  const pendientes = abiertas.map((t) => {
    const tarjeta = tarjetaDe(t.clave);
    const { inicio: inicioPlan, diasLaborables } = previsto.get(t.clave);
    const fin = diaDe(tarjeta.fechaLimite, zona);
    const inicio = diaDe(tarjeta.fechaInicio, zona);
    const desde = inicio ?? inicioPlan;
    const completa = fin && fin >= desde ? Math.max(1, contarLaborables(plan, desde, fin)) : diasLaborables;
    const atrasada = Boolean(fin) && fin < hoy;
    // Que haya llegado su fecha no basta: si aún espera a otra, no ha podido empezar.
    const enMarcha = previas.get(t.clave).length === 0 && (desde <= hoy || ['en_curso', 'en_revision'].includes(tarjeta.estado));
    let faltan = completa;
    if (enMarcha) {
      // El tablero no dice cuánto queda de una tarea atrasada: se supone la mitad, y el gestor lo corrige.
      const estimado = atrasada ? Math.ceil(completa / 2) : fin && Math.max(1, contarLaborables(plan, hoy, fin));
      faltan = dias[t.clave] ?? estimado ?? completa;
    }
    situacion.set(t.clave, { inicio, fin, atrasada, enMarcha, faltan, supuesto: enMarcha && atrasada && dias[t.clave] === undefined });
    return { ...t, responsables: responsablesDe(t, tarjeta), duracion: faltan, noAntesDe: enMarcha || desde < hoy ? null : desde };
  });
  const calculado = new Map(calcularCronograma({ ...plan, equipo, tareas: pendientes, inicio: hoy, entrega: null }).tareas.map((t) => [t.clave, t]));

  const primerDia = primerLaborable(plan, hoy);

  const personas = new Map(equipo.map((p) => [p.clave, p.nombre]));
  const responsables = new Map(pendientes.map((t) => [t.clave, t.responsables.map((c) => personas.get(c))]));
  const tareas = plan.tareas.map(({ clave, nombre, fase }) => {
    const { inicio, fin } = previsto.get(clave);
    const tarjeta = tarjetaDe(clave);
    const comun = { clave, nombre: tarjeta?.nombre ?? nombre, fase, url: tarjeta?.url ?? null, plan: { inicio, fin } };
    if (quitadas.has(clave)) return { ...comun, estado: 'quitada', actual: null, propuesta: null, fin: null, desvio: null };
    if (hechas.has(clave)) {
      const dia = diaDe(tarjeta.completadaEn, zona);
      return {
        ...comun, estado: 'hecha', responsables: tarjeta.responsables.map((r) => r.nombre),
        actual: { inicio: diaDe(tarjeta.fechaInicio, zona), fin: dia }, propuesta: null, fin: dia, desvio: dia && diasEntre(fin, dia),
      };
    }
    const s = situacion.get(clave);
    const nuevo = calculado.get(clave);
    const propuesta = !s.fin || nuevo.fin > s.fin
      // Lo que ya empezó conserva su inicio, salvo que su responsable deba terminar antes otra tarea.
      ? { inicio: s.enMarcha && s.inicio && nuevo.inicio <= primerDia ? s.inicio : maximo([s.inicio, nuevo.inicio]), fin: nuevo.fin } : null;
    const final = propuesta?.fin ?? s.fin;
    return {
      ...comun, estado: s.atrasada ? 'atrasada' : s.enMarcha ? 'en_marcha' : 'pendiente', responsables: responsables.get(clave),
      actual: { inicio: s.inicio, fin: s.fin }, propuesta, fin: final, desvio: diasEntre(fin, final),
      ...(s.enMarcha && { faltan: s.faltan, supuesto: s.supuesto }),
    };
  });

  const vigentes = tareas.filter((t) => t.estado !== 'quitada');
  const finPlan = maximo([...previsto.values()].map((t) => t.fin));
  const fin = maximo(vigentes.map((t) => t.fin));
  const conocidas = new Set(Object.values(creacion.tareas));
  return {
    hoy, tareas,
    fases: plan.fases.map(({ clave, nombre }) => ({ clave, nombre })),
    resumen: {
      hechas: hechas.size, total: vigentes.length,
      /** Las que el plan daba por terminadas antes de hoy. */
      previstas: vigentes.filter((t) => t.plan.fin < hoy).length,
      finPlan, fin, desvio: fin && diasEntre(finPlan, fin),
      entrega, diasFueraDePlazo: entrega && fin > entrega ? diasEntre(entrega, fin) : 0,
      cambios: tareas.filter((t) => t.propuesta).length,
      quitadas: quitadas.size,
      /** Tarjetas creadas después: no están en el plan, así que no se mueven. */
      anadidas: snapshot.tareas.filter((t) => !conocidas.has(t.id) && t.estado !== 'hecho').length,
    },
  };
}

/** Una frase para el informe semanal. */
export function describirSeguimiento({ fin, desvio, cambios }) {
  if (!fin) return null;
  const dias = Math.abs(desvio);
  const final = `terminaría el ${formatearDia(fin)}${desvio === 0 ? ', como estaba previsto' : `, ${dias} ${dias === 1 ? 'día' : 'días'} ${desvio > 0 ? 'después' : 'antes'} de lo previsto`}`;
  return `Comparado con el plan, el proyecto ${final}.${cambios ? ` En la pestaña Plan puedes revisar y mover ${cambios === 1 ? 'la fecha de una tarea' : `las fechas de ${cambios} tareas`}.` : ''}`;
}

