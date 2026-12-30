import { AJUSTES_POR_DEFECTO, ajustesDePersona } from './ajustes.js';
import { alertasDelCodigo, ordenarAlertas } from './alertas.js';

const DIA = 24 * 60 * 60 * 1000;
const DIAS_PR_ESTANCADO = 7;
const DIAS_SIN_MOVIMIENTO = 14;
/** Un PR que menciona más tareas es una lista de cambios (una versión), no el trabajo de cada una. */
const MAX_TAREAS_POR_PR = 5;

const VACIAS = new Set(['para', 'con', 'del', 'los', 'las', 'una', 'uno', 'por', 'que', 'the', 'and', 'for', 'from', 'with',
  'feat', 'feature', 'fix', 'chore', 'docs', 'test', 'refactor', 'merge']);

const palabras = (texto) => new Set(
  (texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((p) => !VACIAS.has(p))
);

const escaparPatron = (texto) => texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Busca la referencia entera: "#1" no debe aparecer dentro de "#12". */
const contiene = (texto, referencia) =>
  // La comprobación simple evita compilar un patrón por cada par de tarea y commit.
  texto.toLowerCase().includes(referencia.toLowerCase()) &&
  new RegExp(`(?<![A-Za-z0-9])${escaparPatron(referencia)}(?![A-Za-z0-9])`, 'i').test(texto);

function mencionaTarea(pieza, tarea) {
  if (tarea.referencias.some((r) => contiene(pieza.texto, r))) return true;
  // GitHub nombra las ramas de una Issue "12-titulo"; también es habitual "feat/12-titulo".
  const numero = tarea.referencias.map((r) => /^#(\d+)$/.exec(r)?.[1]).find(Boolean);
  if (numero && pieza.rama?.includes(numero) && new RegExp(`(^|/)(issue-?)?${numero}([-_]|$)`, 'i').test(pieza.rama)) return true;
  // O al revés: la tarea enlaza el PR.
  return Boolean(pieza.url) && [tarea.descripcion, ...tarea.enlaces].some((t) => contiene(t, pieza.url));
}

/** Nombres muy parecidos: al menos dos palabras en común que cubran casi todo el nombre de la tarea. */
function seParece(otras, deTarea) {
  const comunes = [...deTarea].filter((p) => otras.has(p)).length;
  return comunes >= 2 && comunes / deTarea.size >= 0.75;
}

/**
 * Relaciona cada tarea con su código. Solo recurre al parecido de nombres con los PR
 * que no mencionan ninguna tarea.
 */
function relacionar(tareas, actividad) {
  const relaciones = new Map(tareas.map((t) => [t.id, { prs: [], commits: [], porNombre: false }]));
  const prsConTarea = new Set();
  const palabrasDe = new Map(tareas.map((t) => [t.id, palabras(t.nombre)]));

  for (const pr of actividad.prs.filter((p) => !p.esBot)) {
    const pieza = { texto: `${pr.titulo}\n${pr.descripcion}\n${pr.rama}`, rama: pr.rama, url: pr.url };
    let relacionadas = tareas.filter((t) => mencionaTarea(pieza, t));
    const porNombre = relacionadas.length === 0;
    if (porNombre) {
      const delPr = palabras(`${pr.titulo} ${pr.rama}`);
      relacionadas = tareas.filter((t) => seParece(delPr, palabrasDe.get(t.id)));
    }
    if (relacionadas.length > 0) prsConTarea.add(pr.numero);
    if (relacionadas.length > MAX_TAREAS_POR_PR) continue;
    for (const tarea of relacionadas) {
      const relacion = relaciones.get(tarea.id);
      relacion.prs.push(pr);
      relacion.porNombre ||= porNombre;
    }
  }
  for (const commit of actividad.commits) {
    const pieza = { texto: `${commit.mensaje}\n${commit.rama}`, rama: commit.rama, url: commit.url };
    for (const tarea of tareas) if (mencionaTarea(pieza, tarea)) relaciones.get(tarea.id).commits.push(commit);
  }
  return { relaciones, prsConTarea };
}

const nombrePr = (pr) => pr.nombre ?? `PR #${pr.numero}`;
const evidenciaPr = (pr) => ({ texto: `${nombrePr(pr)}: ${pr.titulo}`, url: pr.url });

/**
 * Compara lo que dice el tablero con lo que muestra el código. Son reglas fijas, sin IA.
 *
 * @param {Object} snapshot - Salida de `construirSnapshot`.
 * @param {Object} actividad - Salida de `leerActividad`.
 * @returns {{discrepancias: Object[], tareasRelacionadas: number}}
 */
export function buscarDiscrepancias(snapshot, actividad, ahora = new Date()) {
  const { relaciones, prsConTarea } = relacionar(snapshot.tareas, actividad);
  const diasDesde = (fecha) => Math.floor((ahora - new Date(fecha)) / DIA);
  const deTareas = [];

  for (const tarea of snapshot.tareas) {
    const { prs, commits, porNombre } = relaciones.get(tarea.id);
    const abierto = prs.find((p) => p.estado === 'abierto');
    const fusionado = prs.find((p) => p.estado === 'fusionado');
    const anotar = (tipo, mensaje, evidencia = null) => deTareas.push({
      tipo, mensaje, evidencia, porNombre: porNombre && evidencia !== null,
      tareaId: tarea.id, tareaNombre: tarea.nombre, tareaUrl: tarea.url,
    });

    if (tarea.estado === 'hecho') {
      if (abierto) anotar('HECHA_SIN_FUSIONAR', `Figura como hecha, pero ${nombrePr(abierto)} sigue abierto.`, evidenciaPr(abierto));
      continue;
    }
    if (fusionado && !abierto) {
      anotar('FUSIONADA_SIN_CERRAR', `${nombrePr(fusionado)} ya se fusionó, pero la tarea sigue en «${tarea.columna.nombre}».`,
        evidenciaPr(fusionado));
      continue;
    }
    if (tarea.estado === 'pendiente' && (abierto || commits.length > 0)) {
      const [commit] = commits;
      anotar('PENDIENTE_CON_CODIGO', `Está en «${tarea.columna.nombre}», pero ya hay código en marcha.`,
        abierto ? evidenciaPr(abierto) : { texto: commit.mensaje.split('\n')[0], url: commit.url });
      continue;
    }
    const fechas = [tarea.ultimaActividad, ...prs.map((p) => p.actualizado), ...commits.map((c) => c.fecha)].filter(Boolean);
    if (['en_curso', 'en_revision'].includes(tarea.estado) && fechas.length > 0) {
      const dias = Math.min(...fechas.map(diasDesde));
      if (dias >= DIAS_SIN_MOVIMIENTO) {
        anotar('SIN_MOVIMIENTO', `Está en «${tarea.columna.nombre}», pero no se mueve desde hace ${dias} días.`);
      }
    }
  }

  const sueltas = [];
  const sinTarea = (tipo, mensaje, evidencia) => sueltas.push({
    tipo, mensaje, evidencia, porNombre: false, tareaId: null, tareaNombre: null, tareaUrl: null,
  });
  for (const pr of actividad.prs.filter((p) => p.estado === 'abierto' && !p.esBot)) {
    const dias = diasDesde(pr.actualizado);
    if (!pr.borrador && dias >= DIAS_PR_ESTANCADO) {
      sinTarea('PR_ESTANCADO', `${nombrePr(pr)} lleva ${dias} días abierto sin cambios.`, evidenciaPr(pr));
    } else if (!prsConTarea.has(pr.numero)) {
      sinTarea('PR_SIN_TAREA', `${nombrePr(pr)} no corresponde a ninguna tarea del tablero.`, evidenciaPr(pr));
    }
  }
  // Si las propias Issues son las tareas, no puede faltar ninguna.
  const urls = new Set(snapshot.tareas.map((t) => t.url));
  for (const issue of actividad.issuesAbiertas.filter((i) => !urls.has(i.url))) {
    const pieza = { texto: `${issue.titulo}\n${issue.descripcion}`, url: issue.url };
    if (snapshot.tareas.some((t) => mencionaTarea(pieza, t) || seParece(palabras(issue.titulo), palabras(t.nombre)))) continue;
    sinTarea('ISSUE_SIN_TAREA', `La Issue #${issue.numero} está abierta y no aparece en el tablero.`,
      { texto: issue.titulo, url: issue.url });
  }

  return {
    discrepancias: [...deTareas, ...sueltas],
    tareasRelacionadas: [...relaciones.values()].filter((r) => r.prs.length + r.commits.length > 0).length,
  };
}

/** Cifras de actividad para la interfaz y los agentes. Las semanas van de la más antigua a la actual. */
export function resumirActividad(actividad, ahora = new Date()) {
  const semanas = [3, 2, 1, 0].map((n) => {
    const fin = ahora.getTime() - n * 7 * DIA;
    const inicio = fin - 7 * DIA;
    return {
      inicio: new Date(inicio + DIA).toISOString(),
      fin: new Date(fin).toISOString(),
      commits: actividad.commits.filter((c) => Date.parse(c.fecha) > inicio && Date.parse(c.fecha) <= fin).length,
    };
  });
  const personas = Map.groupBy(actividad.commits, (c) => c.autor);
  const desde = ahora.getTime() - 28 * DIA;
  return {
    repositorio: actividad.repositorio,
    commits: actividad.commits.length,
    semanas,
    personas: [...personas].map(([nombre, lista]) => ({ nombre, commits: lista.length })).sort((a, b) => b.commits - a.commits),
    prsAbiertos: actividad.prs.filter((p) => p.estado === 'abierto')
      .map((p) => ({
        numero: p.numero, nombre: nombrePr(p), titulo: p.titulo, autor: p.autor,
        actualizado: p.actualizado, borrador: p.borrador, url: p.url,
      })),
    prsFusionados: actividad.prs.filter((p) => p.fusionado && Date.parse(p.fusionado) > desde).length,
    // Ejecuciones de CI que fallan ahora; null si no se pudieron leer.
    ci: actividad.ci ?? null,
    avisos: actividad.avisos,
    leidoEn: actividad.leidoEn,
  };
}

/** Cambia el autor de cada commit y PR por la persona del tablero, si Ajustes dice que es la misma. */
function conAutores(actividad, personas, equipo) {
  const nombres = new Map(personas.flatMap((p) =>
    (ajustesDePersona(equipo, p)?.git ?? []).map((identidad) => [identidad.toLowerCase(), p.nombre])));
  const nombreDe = (...identidades) => identidades.map((i) => i && nombres.get(i.toLowerCase())).find(Boolean);
  return {
    ...actividad,
    commits: actividad.commits.map(({ correo, ...c }) => ({ ...c, autor: nombreDe(c.autor, correo) ?? c.autor })),
    prs: actividad.prs.map((p) => ({ ...p, autor: nombreDe(p.autor) ?? p.autor })),
  };
}

/** Une ambos resultados: es lo que se guarda en la auditoría y lo que devuelve la API. */
export function analizarCodigo(snapshot, lectura, ajustes = AJUSTES_POR_DEFECTO, ahora = new Date()) {
  const actividad = conAutores(lectura, snapshot.personas, ajustes.equipo);
  return {
    ...resumirActividad(actividad, ahora),
    ...buscarDiscrepancias(snapshot, actividad, ahora),
    alertas: alertasDelCodigo(snapshot, actividad, ajustes, ahora),
  };
}

/** Añade al snapshot el análisis del código y reúne las alertas de ambos. */
export const conCodigo = (snapshot, codigo) =>
  ({ ...snapshot, codigo, alertas: ordenarAlertas([...snapshot.alertas, ...(codigo?.alertas ?? [])]) });
