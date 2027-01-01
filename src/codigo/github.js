import { crearPeticion } from '../connectors/github.js';
import { leerPaginas } from '../connectors/http.js';
import { MAX_RAMAS, reunirCommits, VENTANA_DIAS } from './comun.js';

const DIA = 24 * 60 * 60 * 1000;

const siVacio = (error) => {
  if (error.status === 409) return { elementos: [], completo: true }; // Repositorio sin commits.
  throw error;
};

/**
 * Lee la actividad reciente de un repositorio de GitHub.
 * Sin token, o con uno que GitHub rechaza, funciona solo con repositorios públicos.
 *
 * @param {string} repositorio - "usuario/repo"
 * @param {Object} [opciones] - `token` o `cliente` alternativos (pruebas) y `ahora`.
 */
export async function leerActividadGitHub(repositorio, opciones = {}) {
  const token = opciones.token ?? process.env.GITHUB_TOKEN;
  if (!token) {
    return leer(repositorio, { ...opciones, anonimo: true }, 'Sin GITHUB_TOKEN no se leen los commits de ramas sin PR.');
  }
  try {
    return await leer(repositorio, { ...opciones, token }, null);
  } catch (error) {
    if (error.status !== 401) throw error;
    return leer(repositorio, { ...opciones, anonimo: true },
      'GitHub rechazó el GITHUB_TOKEN del servidor. Se muestra solo la información pública, sin los commits de ramas sin PR.');
  }
}

const FALLOS_CI = ['failure', 'timed_out', 'startup_failure'];

/** Flujos de la rama principal cuya última ejecución terminada falló, o null si no se pueden leer. */
async function leerCi(peticion, ruta, rama) {
  try {
    const { workflow_runs: ejecuciones } = await peticion('get', `${ruta}/actions/runs`,
      { params: { branch: rama, status: 'completed', per_page: 50 } });
    // Llegan de la más reciente a la más antigua: la primera de cada flujo es la que cuenta.
    const ultimas = [...Map.groupBy(ejecuciones, (e) => e.workflow_id).values()].map(([ultima]) => ultima);
    return {
      fallidos: ultimas.filter((e) => FALLOS_CI.includes(e.conclusion))
        .map((e) => ({ nombre: e.name, fecha: e.created_at, url: e.html_url })),
    };
  } catch {
    return null; // El CI solo complementa: sin él, el resto de la lectura sigue siendo útil.
  }
}

async function leer(repositorio, opciones, aviso) {
  const ahora = opciones.ahora ?? new Date();
  const peticion = crearPeticion(opciones);
  const ruta = `/repos/${repositorio}`;
  const since = new Date(ahora.getTime() - VENTANA_DIAS * DIA).toISOString();
  const avisos = aviso ? [aviso] : [];

  const [repo, principales, prs, ramas, issues] = await Promise.all([
    peticion('get', ruta),
    leerPaginas(peticion, `${ruta}/commits`, { since }, 3).catch(siVacio),
    leerPaginas(peticion, `${ruta}/pulls`, { state: 'all', sort: 'updated', direction: 'desc' }, 1),
    leerPaginas(peticion, `${ruta}/branches`, {}, 1),
    leerPaginas(peticion, `${ruta}/issues`, { state: 'open' }, 1),
  ]);

  const ci = await leerCi(peticion, ruta, repo.default_branch);
  if (!ci) avisos.push('No se pudo leer el resultado de CI. El GITHUB_TOKEN necesita el permiso «Actions: lectura».');

  // Los commits de una rama con PR ya están representados por él.
  const conocidos = new Set([...principales.elementos.map((c) => c.sha), ...prs.elementos.map((p) => p.head.sha)]);
  const sueltas = ramas.elementos.filter((r) => r.name !== repo.default_branch && !conocidos.has(r.commit.sha));
  const consultadas = opciones.anonimo ? [] : sueltas.slice(0, MAX_RAMAS);
  const deRamas = await Promise.all(consultadas.map(async (rama) => ({
    rama: rama.name,
    commits: await peticion('get', `${ruta}/commits`, { params: { sha: rama.name, since, per_page: 100 } }),
  })));
  if (!opciones.anonimo && sueltas.length > MAX_RAMAS) {
    avisos.push(`Solo se leyeron ${MAX_RAMAS} de las ${sueltas.length} ramas sin PR.`);
  }
  if (!principales.completo) avisos.push(`Hay más de ${principales.elementos.length} commits recientes; se cuentan los últimos.`);

  return {
    repositorio: { nombre: repo.full_name, url: repo.html_url, ramaPrincipal: repo.default_branch },
    commits: reunirCommits([{ rama: repo.default_branch, commits: principales.elementos }, ...deRamas], (c) => ({
      sha: c.sha,
      mensaje: c.commit.message,
      autor: c.author?.login ?? c.commit.author?.name ?? 'Desconocido',
      correo: c.commit.author?.email ?? null,
      fecha: c.commit.committer?.date ?? c.commit.author?.date,
      url: c.html_url,
      padres: c.parents.length,
    })),
    prs: prs.elementos.map((p) => ({
      numero: p.number,
      titulo: p.title,
      descripcion: p.body ?? '',
      rama: p.head.ref,
      autor: p.user?.login ?? 'Desconocido',
      esBot: p.user?.type === 'Bot',
      estado: p.merged_at ? 'fusionado' : p.state === 'open' ? 'abierto' : 'cerrado',
      borrador: Boolean(p.draft),
      actualizado: p.updated_at,
      fusionado: p.merged_at,
      url: p.html_url,
    })),
    issuesAbiertas: issues.elementos.filter((i) => !i.pull_request).map((i) => ({
      numero: i.number, titulo: i.title, descripcion: i.body ?? '', url: i.html_url,
    })),
    ci,
    avisos,
    leidoEn: ahora.toISOString(),
  };
}
