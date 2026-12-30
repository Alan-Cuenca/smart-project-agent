import { crearPeticion, rutaDe } from '../connectors/gitlab.js';
import { leerPaginas } from '../connectors/http.js';
import { MAX_RAMAS, reunirCommits, VENTANA_DIAS } from './comun.js';


const SECCIONES = {
  'repository/commits': 'código', 'repository/branches': 'código', merge_requests: 'merge requests', issues: 'Issues',
};

/** Lee la actividad reciente de un proyecto de GitLab, con el mismo formato que `leerActividadGitHub`. */
export async function leerActividadGitLab(proyecto, opciones = {}) {
  const token = opciones.token ?? process.env.GITLAB_TOKEN;
  if (!token) return leer(proyecto, { ...opciones, anonimo: true }, []);
  try {
    return await leer(proyecto, { ...opciones, token }, []);
  } catch (error) {
    if (error.status !== 401) throw error;
    return leer(proyecto, { ...opciones, anonimo: true },
      ['GitLab rechazó el GITLAB_TOKEN del servidor. Se muestra solo la información pública.']);
  }
}

/** Resultado del último pipeline terminado de la rama principal, o null si no se puede leer. */
async function leerCi(peticion, ruta, rama) {
  try {
    const [ultimo] = await peticion('get', `${ruta}/pipelines`, { params: { ref: rama, scope: 'finished', per_page: 1 } });
    return {
      fallidos: ultimo?.status === 'failed'
        ? [{ nombre: `Pipeline #${ultimo.id}`, fecha: ultimo.updated_at, url: ultimo.web_url }] : [],
    };
  } catch {
    return null; // Es habitual que un proyecto público no muestre sus pipelines.
  }
}

async function leer(proyecto, opciones, avisos) {
  const ahora = opciones.ahora ?? new Date();
  const peticion = crearPeticion(opciones);
  const ruta = rutaDe(proyecto);
  const since = new Date(ahora.getTime() - VENTANA_DIAS * 24 * 60 * 60 * 1000).toISOString();

  // Primero, porque un 404 aquí sí significa que el proyecto no existe.
  const datos = await peticion('get', ruta);
  // GitLab permite desactivar o restringir cada sección por separado; sin una se muestran las demás.
  const leerSeccion = async (seccion, ...lectura) => {
    try {
      return await leerPaginas(peticion, `${ruta}/${seccion}`, ...lectura);
    } catch (error) {
      if (![401, 403, 404].includes(error.status)) throw error;
      omitidas.add(SECCIONES[seccion]);
      return { elementos: [], completo: true };
    }
  };
  const omitidas = new Set();
  const [principales, mrs, ramas, issues] = await Promise.all([
    leerSeccion('repository/commits', { since }, 3),
    leerSeccion('merge_requests', { state: 'all', order_by: 'updated_at', sort: 'desc' }, 1),
    leerSeccion('repository/branches', { sort: 'updated_desc' }, 1),
    leerSeccion('issues', { state: 'opened', scope: 'all' }, 1),
  ]);

  if (omitidas.size > 0) avisos.push(`Sin acceso o sin contenido en GitLab: ${[...omitidas].join(', ')}.`);

  const ci = await leerCi(peticion, ruta, datos.default_branch);
  const conocidos = new Set([...principales.elementos.map((c) => c.id), ...mrs.elementos.map((m) => m.sha)]);
  const sueltas = ramas.elementos.filter((r) => !r.default && !conocidos.has(r.commit.id) && Date.parse(r.commit.committed_date) > Date.parse(since));
  const deRamas = await Promise.all(sueltas.slice(0, MAX_RAMAS).map(async (rama) => ({
    rama: rama.name,
    commits: await peticion('get', `${ruta}/repository/commits`, { params: { ref_name: rama.name, since, per_page: 100 } }),
  })));
  if (sueltas.length > MAX_RAMAS) avisos.push(`Solo se leyeron ${MAX_RAMAS} de las ${sueltas.length} ramas recientes sin MR.`);
  if (!principales.completo) avisos.push(`Hay más de ${principales.elementos.length} commits recientes; se cuentan los últimos.`);

  return {
    repositorio: { nombre: datos.path_with_namespace, url: datos.web_url, ramaPrincipal: datos.default_branch, siglas: 'MR' },
    commits: reunirCommits([{ rama: datos.default_branch, commits: principales.elementos }, ...deRamas], (c) => ({
      sha: c.id, mensaje: c.message, autor: c.author_name, correo: c.author_email ?? null, fecha: new Date(c.committed_date).toISOString(), url: c.web_url, padres: c.parent_ids.length,
    })),
    prs: mrs.elementos.map((m) => ({
      numero: m.iid,
      nombre: `MR !${m.iid}`,
      titulo: m.title,
      descripcion: m.description ?? '',
      rama: m.source_branch,
      autor: m.author?.name ?? 'Desconocido',
      esBot: Boolean(m.author?.bot),
      estado: m.state === 'merged' ? 'fusionado' : m.state === 'closed' ? 'cerrado' : 'abierto',
      borrador: Boolean(m.draft),
      actualizado: m.updated_at,
      fusionado: m.merged_at,
      url: m.web_url,
    })),
    issuesAbiertas: issues.elementos.map((i) => ({
      numero: i.iid, titulo: i.title, descripcion: i.description ?? '', url: i.web_url,
    })),
    ci,
    commitsLegibles: !omitidas.has('código'),
    avisos,
    leidoEn: ahora.toISOString(),
  };
}
