import { AJUSTES_POR_DEFECTO, ajustesDePersona } from './ajustes.js';
import { aDia, finDe, formatearDia, formatearFecha } from './fechas.js';

const HORA = 60 * 60 * 1000;
const DIA = 24 * HORA;
const MAX_NOMBRES = 3;
const MIN_COMMITS_CONCENTRACION = 10;
const CONCENTRACION = 0.7;
/** Fases en las que, por planificación, no deberían entrar funciones nuevas. */
const FASE_DE_ESTABILIZACION = /prueba|validaci|integraci|despliegue|cierre|capacitaci/i;
const ORDEN = { CRITICA: 0, ALTA: 1, MEDIA: 2, INFO: 3 };

const cuantas = (n, una, varias) => `${n} ${n === 1 ? una : varias}`;
/** Las tareas completas van aparte, en `tareasIds`: el mensaje solo da ejemplos. */
const nombrar = (lista, texto = (t) => t.nombre) => {
  const ejemplos = lista.slice(0, MAX_NOMBRES).map((e) => `«${texto(e)}»`).join(', ');
  return lista.length > MAX_NOMBRES ? `${ejemplos} y ${lista.length - MAX_NOMBRES} más` : ejemplos;
};

const crearLista = ({ desactivadas }) => {
  const alertas = [];
  return {
    alertas,
    alertar: (severidad, codigo, mensaje, tareas = []) => {
      if (!desactivadas.includes(codigo)) alertas.push({ severidad, codigo, mensaje, tareasIds: tareas.map((t) => t.id) });
    },
  };
};

export const ordenarAlertas = (alertas) => alertas.toSorted((a, b) => ORDEN[a.severidad] - ORDEN[b.severidad]);

/** Alertas que se deducen del tablero. Son reglas fijas, sin IA. */
export function alertasDelTablero(snapshot, ajustes = AJUSTES_POR_DEFECTO, ahora = new Date()) {
  const { alertas, alertar } = crearLista(ajustes.alertas);
  const { entrega, personas, zona } = snapshot;
  const abiertas = snapshot.tareas.filter((t) => t.estado !== 'hecho');

  // Si no queda nada pendiente, que la fecha haya pasado no es un problema.
  if (entrega && entrega.diasRestantes < 0 && abiertas.length) {
    alertar('CRITICA', 'ENTREGA_VENCIDA',
      `La entrega era el ${formatearDia(entrega.dia)} y ${abiertas.length === 1 ? 'queda' : 'quedan'} ${cuantas(abiertas.length, 'tarea abierta', 'tareas abiertas')}.`);
  }
  const vencidas = abiertas.filter((t) => t.retrasada);
  if (vencidas.length) {
    alertar('ALTA', 'TAREAS_VENCIDAS', `${cuantas(vencidas.length, 'tarea vencida', 'tareas vencidas')}: ${nombrar(vencidas)}.`, vencidas);
  }
  const tardias = abiertas.filter((t) => t.fueraDePlazo);
  if (tardias.length) {
    alertar('ALTA', 'FUERA_DE_PLAZO',
      `${cuantas(tardias.length, 'tarea vence', 'tareas vencen')} después de la entrega (${formatearDia(entrega.dia)}): ${nombrar(tardias)}.`, tardias);
  }
  const { horasAviso } = ajustes.alertas;
  const proximas = abiertas.filter((t) => t.fechaLimite && !t.retrasada && new Date(t.fechaLimite) - ahora <= horasAviso * HORA);
  if (proximas.length) {
    alertar('MEDIA', 'VENCEN_PRONTO',
      `${cuantas(proximas.length, 'tarea vence', 'tareas vencen')} en las próximas ${horasAviso} horas: ` +
      `${nombrar(proximas, (t) => `${t.nombre} (${formatearFecha(t.fechaLimite, zona)})`)}.`, proximas);
  }
  const sinResponsable = abiertas.filter((t) => t.responsables.length === 0);
  if (sinResponsable.length) {
    alertar('MEDIA', 'SIN_RESPONSABLE',
      `${cuantas(sinResponsable.length, 'tarea abierta', 'tareas abiertas')} sin responsable: ${nombrar(sinResponsable)}.`, sinResponsable);
  }
  const noAsignables = new Set(personas.filter((p) => !p.asignable).map((p) => p.id));
  const malAsignadas = abiertas.filter((t) => t.responsables.some((r) => noAsignables.has(r.id)));
  if (malAsignadas.length) {
    alertar('MEDIA', 'REVISOR_ASIGNADO',
      `${cuantas(malAsignadas.length, 'tarea asignada', 'tareas asignadas')} a personas que no reciben tareas: ${nombrar(malAsignadas)}.`, malAsignadas);
  }
  const sinConfigurar = personas.filter((p) => !ajustesDePersona(ajustes.equipo, p));
  // Quien no ha configurado el equipo no espera que se lo recuerden.
  if (Object.keys(ajustes.equipo).length && sinConfigurar.length) {
    alertar('INFO', 'MIEMBRO_SIN_CONFIGURAR', `Personas del tablero sin rol en Ajustes: ${nombrar(sinConfigurar)}.`);
  }
  return ordenarAlertas(alertas);
}

const esFuncion = (commit) => /^feat(\([^)]*\))?!?:/i.test(commit.mensaje);

/** Primera fase con tareas abiertas y cuándo empezó, según las fechas de sus tareas. */
function faseEnCurso({ columnas, metricas, tareas, zona }) {
  const fase = columnas.find((c) => c.id === metricas.faseActual?.id);
  if (!fase) return null;
  const fechas = tareas.filter((t) => t.columna.id === fase.id).map((t) => t.fechaInicio ?? t.fechaLimite).filter(Boolean)
    .map((f) => aDia(f, zona)).sort();
  return { nombre: fase.nombre, inicio: fechas[0] ?? null };
}

/** Alertas que se deducen de la actividad del repositorio. */
export function alertasDelCodigo(snapshot, actividad, ajustes = AJUSTES_POR_DEFECTO, ahora = new Date()) {
  const { alertas, alertar } = crearLista(ajustes.alertas);
  const { commits, ci, repositorio } = actividad;
  const { abiertas } = snapshot.metricas;

  if (ci?.fallidos.length) {
    alertar('ALTA', 'CI_FALLIDO',
      `La última ejecución de CI en ${repositorio.ramaPrincipal} falló: ${nombrar(ci.fallidos)}. Conviene corregirla antes de seguir integrando.`);
  }
  const fase = faseEnCurso(snapshot);
  if (fase?.inicio && FASE_DE_ESTABILIZACION.test(fase.nombre)) {
    const nuevas = commits.filter((c) => esFuncion(c) && aDia(c.fecha, snapshot.zona) >= fase.inicio);
    if (nuevas.length) {
      alertar('MEDIA', 'FUNCIONALIDADES_EN_FASE_DE_PRUEBAS',
        `${cuantas(nuevas.length, 'commit de función nueva entró', 'commits de funciones nuevas entraron')} durante «${fase.nombre}»: ` +
        `${nombrar(nuevas, (c) => c.mensaje.split('\n')[0])}. Puede retrasar el cierre de las pruebas.`);
    }
  }
  // Sin acceso al código, no ver commits no significa que no los haya.
  if (abiertas && actividad.commitsLegibles !== false) {
    const ultimo = Math.max(...commits.map((c) => Date.parse(c.fecha)));
    const dias = commits.length ? Math.floor((ahora - ultimo) / DIA) : null;
    if (dias === null || dias >= ajustes.alertas.diasInactividad) {
      alertar('MEDIA', 'REPOSITORIO_INACTIVO',
        `Sin commits desde hace ${dias === null ? 'más de 4 semanas' : cuantas(dias, 'día', 'días')}, con ${cuantas(abiertas, 'tarea abierta', 'tareas abiertas')}.`);
    }
  }
  if (commits.length >= MIN_COMMITS_CONCENTRACION) {
    const [[autor, suyos]] = [...Map.groupBy(commits, (c) => c.autor)].sort((a, b) => b[1].length - a[1].length);
    if (suyos.length / commits.length >= CONCENTRACION) {
      alertar('INFO', 'CONCENTRACION_DE_COMMITS',
        `${autor} reúne el ${Math.round((suyos.length / commits.length) * 100)}% de los commits recientes. ` +
        'Conviene que más personas conozcan esa parte del código.');
    }
  }
  return ordenarAlertas(alertas);
}
