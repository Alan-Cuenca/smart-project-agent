import test from 'node:test';
import assert from 'node:assert/strict';
import { ConectorGitHub, esquemaConfig, interpretarRepositorio, listarTableros } from '../src/connectors/github.js';
import { leerActividadGitHub } from '../src/codigo/github.js';
import { leerActividad, tieneCodigo } from '../src/codigo/index.js';
import { analizarCodigo, buscarDiscrepancias, resumirActividad } from '../src/core/discrepancias.js';
import { construirSnapshot } from '../src/core/snapshot.js';
import { contextoPara } from '../src/agents/contexto.js';
import { auditarProyecto } from '../src/workflows/index.js';
import { nuevosRepos } from './base.js';

console.log = () => {};
const AHORA = new Date('2026-06-29T12:00:00Z');
const hace = (dias) => new Date(AHORA.getTime() - dias * 24 * 60 * 60 * 1000).toISOString();

/** GitHub falso: `rutas` va de la dirección a su respuesta (o una función que la calcula). */
const githubFalso = (rutas) => {
  const llamadas = [];
  const cliente = {
    request: async (peticion) => {
      llamadas.push(peticion);
      const r = rutas[peticion.url];
      if (r === undefined) throw Object.assign(new Error('x'), { response: { status: 404, data: { message: 'Not Found' } } });
      return { data: typeof r === 'function' ? r(peticion) : r };
    },
  };
  return { llamadas, cliente, token: 'secreto' };
};
const fallo = (status, headers) => () => {
  throw Object.assign(new Error('x'), { response: { status, headers, data: { message: 'no' } }, config: { token: 'secreto' } });
};

const issue = (number, extra = {}) => ({
  number, title: `Issue ${number}`, body: null, state: 'open', state_reason: null, labels: [], assignees: [],
  milestone: null, html_url: `https://github.com/a/b/issues/${number}`, updated_at: hace(1), ...extra,
});
const etiquetas = (...n) => n.map((name) => ({ name }));
const rutasIssues = (issues) => ({
  '/repos/a/b': { full_name: 'a/b', name: 'b', description: null, html_url: 'https://github.com/a/b', default_branch: 'main' },
  '/repos/a/b/issues': issues,
  '/repos/a/b/labels': etiquetas('bug', 'review', 'in progress'),
  '/repos/a/b/assignees': [{ login: 'ana' }, { login: 'luis' }],
});

test('reconoce repositorios de GitHub y rechaza lo demás', () => {
  for (const v of ['a/b.js', 'https://github.com/a/b.js', ' https://www.github.com/a/b.js.git ', 'http://github.com/a/b.js/issues?q=1']) {
    assert.equal(interpretarRepositorio(v), 'a/b.js', v);
  }
  for (const v of [null, '', 'a', 'a/..', '../b', 'https://gitlab.com/a/b', 'a/b c', '../../user']) {
    assert.equal(interpretarRepositorio(v), null, String(v));
  }
  assert.throws(() => esquemaConfig.parse({ repositorio: 'https://malo.com/a/b' }), /usuario\/repositorio/);
  assert.equal(tieneCodigo({ fuente: { tipo: 'trello' }, repositorioUrl: 'https://bitbucket.org/a/b' }), false);
  assert.equal(tieneCodigo({ fuente: { tipo: 'trello' }, repositorioUrl: 'https://gitlab.com/a/b' }), true);
  assert.equal(tieneCodigo({ fuente: { tipo: 'trello' }, repositorioUrl: null }), false);
  assert.equal(tieneCodigo({ fuente: { tipo: 'github', config: { repositorio: 'a/b' } }, repositorioUrl: null }), true);
});

test('las Issues se traducen al modelo común', async () => {
  const falso = githubFalso(rutasIssues([
    issue(1, { labels: etiquetas('bug', 'in progress', 'review'), assignees: [{ login: 'ana' }] }),
    issue(2, { milestone: { due_on: '2026-06-20T00:00:00Z' } }),
    issue(3, { state: 'closed', state_reason: 'completed', assignees: [{ login: 'exmiembro' }] }),
    issue(4, { state: 'closed', state_reason: 'not_planned' }),
    issue(5, { pull_request: {} }),
  ]));
  const s = construirSnapshot(await new ConectorGitHub({ repositorio: 'a/b' }, falso).obtenerDatos(), {}, AHORA);
  assert.deepEqual(s.columnas.map((c) => [c.nombre, c.estado]),
    [['Por hacer', 'pendiente'], ['in progress', 'en_curso'], ['review', 'en_revision'], ['Cerradas', 'hecho']]);
  assert.deepEqual(s.tareas.map((t) => [t.id, t.estado, t.retrasada]),
    [['1', 'en_revision', false], ['2', 'pendiente', true], ['3', 'hecho', false]]);
  assert.equal(new Date(s.tareas[1].fechaLimite).getDate(), 20);
  assert.deepEqual(s.personas.map((p) => p.id), ['ana', 'luis', 'exmiembro']);
  assert.ok(falso.llamadas.every((l) => l.headers.authorization === 'Bearer secreto'));
});

test('lee todas las páginas de Issues', async () => {
  const todas = Array.from({ length: 230 }, (_, i) => issue(i + 1));
  const falso = githubFalso({
    ...rutasIssues([]),
    '/repos/a/b/issues': ({ params }) => todas.slice((params.page - 1) * 100, params.page * 100),
  });
  assert.equal((await new ConectorGitHub({ repositorio: 'a/b' }, falso).obtenerDatos()).tareas.length, 230);
});

test('cada acción cambia en GitHub solo lo que le corresponde', async () => {
  const falso = githubFalso({
    '/repos/a/b/issues/7': ({ data }) => ({
      labels: data?.labels ?? etiquetas('bug', 'in progress'),
      assignees: (data?.assignees ?? []).map((login) => ({ login })),
    }),
    '/repos/a/b/issues/7/comments': {},
  });
  const conector = new ConectorGitHub({ repositorio: 'a/b' }, falso);
  await conector.aplicarAccion({ tipo: 'REASIGNAR', tareaId: '7', responsablesIds: ['ana'] });
  await conector.aplicarAccion({ tipo: 'MOVER', tareaId: '7', columnaId: 'etiqueta:review' });
  await conector.aplicarAccion({ tipo: 'MOVER', tareaId: '7', columnaId: 'abierta' });
  await conector.aplicarAccion({ tipo: 'MOVER', tareaId: '7', columnaId: 'cerrada' });
  await conector.aplicarAccion({ tipo: 'COMENTAR', tareaId: '7', comentario: 'hola' });
  assert.deepEqual(falso.llamadas.filter((l) => l.method !== 'get').map((l) => l.data), [
    { assignees: ['ana'] },
    { labels: ['bug', 'review'] },
    { labels: ['bug'] },
    { labels: ['bug'], state: 'closed', state_reason: 'completed' },
    { body: 'hola' },
  ]);
});

test('avisa si GitHub ignora el cambio por falta de permisos', async () => {
  const falso = githubFalso({ '/repos/a/b/issues/7': { labels: [], assignees: [] } });
  const conector = new ConectorGitHub({ repositorio: 'a/b' }, falso);
  await assert.rejects(conector.aplicarAccion({ tipo: 'REASIGNAR', tareaId: '7', responsablesIds: ['ana'] }), /permiso de escritura/);
  await assert.rejects(conector.aplicarAccion({ tipo: 'MOVER', tareaId: '7', columnaId: 'etiqueta:review' }), /permiso de escritura/);
});

test('los errores de GitHub distinguen el límite de peticiones y no filtran el token', async () => {
  const con = (f) => listarTableros(githubFalso({ '/user/repos': f }));
  await assert.rejects(con(fallo(403, { 'x-ratelimit-remaining': '0' })), { status: 429 });
  await assert.rejects(con(fallo(403, {})), (e) => {
    assert.equal(e.status, 403);
    assert.doesNotMatch(JSON.stringify(e) + e.stack, /secreto/);
    return true;
  });
});

const commit = (sha, extra = {}) => ({
  sha, html_url: `https://github.com/a/b/commit/${sha}`, parents: [{}], author: { login: 'ana' },
  commit: { message: `m ${sha}`, author: { name: 'Ana' }, committer: { date: hace(2) } }, ...extra,
});
const rutasActividad = {
  '/repos/a/b': { full_name: 'a/b', html_url: 'https://github.com/a/b', default_branch: 'main' },
  '/repos/a/b/commits': ({ params }) => (params.sha
    ? [commit('nuevo'), commit('c1')]
    : [commit('c1'), commit('fusion', { parents: [{}, {}] })]),
  '/repos/a/b/pulls': [
    { number: 9, title: 'PR', body: null, head: { ref: 'x', sha: 'pr9' }, user: { login: 'ana', type: 'User' }, state: 'closed', merged_at: hace(1), updated_at: hace(1), html_url: 'u' },
  ],
  '/repos/a/b/actions/runs': { workflow_runs: [
    { workflow_id: 1, name: 'Pruebas', conclusion: 'failure', created_at: hace(1), html_url: 'r2' },
    { workflow_id: 2, name: 'Despliegue', conclusion: 'success', created_at: hace(1), html_url: 'r3' },
    { workflow_id: 2, name: 'Despliegue', conclusion: 'failure', created_at: hace(2), html_url: 'r1' },
  ] },
  '/repos/a/b/branches': [['main', 'c1'], ['x', 'pr9'], ['suelta', 'nuevo']].map(([name, sha]) => ({ name, commit: { sha } })),
  '/repos/a/b/issues': [issue(1), issue(9, { pull_request: {} })],
};

test('lee la actividad sin repetir commits ni contar fusiones', async () => {
  const falso = githubFalso(rutasActividad);
  const a = await leerActividadGitHub('a/b', { ...falso, ahora: AHORA });
  assert.deepEqual(a.commits.map((c) => [c.sha, c.rama]), [['c1', 'main'], ['nuevo', 'suelta']]);
  assert.deepEqual(falso.llamadas.filter((l) => l.params?.sha).map((l) => l.params.sha), ['suelta']);
  assert.deepEqual([a.prs[0].estado, a.issuesAbiertas.length, a.avisos], ['fusionado', 1, []]);
  // Solo cuenta la última ejecución de cada flujo.
  assert.deepEqual(a.ci.fallidos.map((e) => e.nombre), ['Pruebas']);
});

test('con un token rechazado lee lo público y lo advierte', async () => {
  const publico = githubFalso(rutasActividad);
  const cliente = {
    request: (p) => (p.headers.authorization ? fallo(401)() : publico.cliente.request(p)),
  };
  const a = await leerActividadGitHub('a/b', { cliente, token: 'secreto', ahora: AHORA });
  assert.deepEqual(a.commits.map((c) => c.sha), ['c1']);
  assert.match(a.avisos[0], /rechazó el GITHUB_TOKEN/);
});

test('sin permiso para leer CI se avisa y se conserva el resto', async () => {
  const a = await leerActividadGitHub('a/b', { ...githubFalso({ ...rutasActividad, '/repos/a/b/actions/runs': fallo(403) }), ahora: AHORA });
  assert.equal(a.ci, null);
  assert.equal(a.commits.length, 2);
  assert.match(a.avisos[0], /CI/);
});

test('un repositorio vacío no es un error', async () => {
  const a = await leerActividadGitHub('a/b', githubFalso({
    ...rutasActividad, '/repos/a/b/commits': fallo(409), '/repos/a/b/branches': [], '/repos/a/b/pulls': [],
  }));
  assert.equal(a.commits.length, 0);
});

// --- Discrepancias ---
const tablero = (tareas) => construirSnapshot({
  tablero: { id: 't', nombre: 'T' }, personas: [],
  columnas: [{ id: 'p', nombre: 'Por hacer' }, { id: 'c', nombre: 'En curso' }, { id: 'h', nombre: 'Hecho' }],
  tareas: tareas.map(([id, columnaId, extra]) => ({ id, nombre: `Tarea ${id}`, columnaId, referencias: [`#${id}`], ...extra })),
}, {}, AHORA);
const pr = (numero, titulo, estado = 'abierto', extra = {}) => ({
  numero, titulo, descripcion: '', rama: 'r', autor: 'ana', esBot: false, estado, borrador: false,
  actualizado: hace(1), fusionado: estado === 'fusionado' ? hace(1) : null, url: `https://github.com/a/b/pull/${numero}`, ...extra,
});
const actividad = (extra) => ({ repositorio: {}, commits: [], prs: [], issuesAbiertas: [], avisos: [], leidoEn: '', ...extra });
const buscar = (tareas, act) => buscarDiscrepancias(tablero(tareas), actividad(act), AHORA).discrepancias
  .map((d) => [d.tipo, d.tareaId]);

test('detecta contradicciones entre el tablero y el código', () => {
  const c = { sha: 's', mensaje: 'avance #3', autor: 'ana', fecha: hace(1), rama: 'main', url: 'u' };
  assert.deepEqual(buscar(
    [['1', 'h'], ['2', 'c'], ['3', 'p'], ['4', 'c', { ultimaActividad: hace(20) }], ['5', 'c', { ultimaActividad: hace(3) }], ['6', 'h'], ['7', 'p']],
    { prs: [pr(101, 'Cierra #1'), pr(102, 'Resuelve #2', 'fusionado'), pr(106, '#6', 'fusionado')], commits: [c] }
  ), [['HECHA_SIN_FUSIONAR', '1'], ['FUSIONADA_SIN_CERRAR', '2'], ['PENDIENTE_CON_CODIGO', '3'], ['SIN_MOVIMIENTO', '4']]);
});

test('una referencia no se confunde con otra que la contiene', () => {
  assert.deepEqual(buscar([['1', 'c']], { prs: [pr(50, 'Ver #12', 'fusionado')] }), []);
  assert.deepEqual(buscar([['1', 'c']], { prs: [pr(50, 'x', 'fusionado', { rama: 'feat/12-algo' })] }), []);
  assert.deepEqual(buscar([['12', 'c']], { prs: [pr(50, 'x', 'fusionado', { rama: 'feat/12-algo' })] }), [['FUSIONADA_SIN_CERRAR', '12']]);
});

test('relaciona por el enlace de la tarea, el del PR o un nombre muy parecido', () => {
  const corto = 'https://trello.com/c/AbC1';
  const uno = (extra, p) => buscarDiscrepancias(tablero([['1', 'c', { referencias: [corto], ...extra }]]),
    actividad({ prs: [p] }), AHORA).discrepancias.map((d) => [d.tipo, d.porNombre]);
  assert.deepEqual(uno({}, pr(5, 'x', 'fusionado', { descripcion: `Tarea: ${corto}/3-nombre` })), [['FUSIONADA_SIN_CERRAR', false]]);
  assert.deepEqual(uno({}, pr(5, 'x', 'fusionado', { descripcion: `${corto}2` })), []);
  assert.deepEqual(uno({ enlaces: ['https://github.com/a/b/pull/5'] }, pr(5, 'x', 'fusionado')), [['FUSIONADA_SIN_CERRAR', false]]);
  assert.deepEqual(uno({ enlaces: ['https://github.com/a/b/pull/55'] }, pr(5, 'x', 'fusionado')), []);
  assert.deepEqual(uno({ nombre: '3.6 Gestión de cotizaciones' }, pr(5, 'feat: gestion cotizaciones', 'fusionado')), [['FUSIONADA_SIN_CERRAR', true]]);
  assert.deepEqual(uno({ nombre: 'Gestión de reservas' }, pr(5, 'feat: gestion cotizaciones', 'fusionado')), []);
});

test('un PR de versión no cuenta como el trabajo de cada tarea que enumera', () => {
  const tareas = ['1', '2', '3', '4', '5', '6'].map((id) => [id, 'h']);
  assert.deepEqual(buscar(tareas, { prs: [pr(50, 'release 2.0', 'abierto', { descripcion: '#1 #2 #3 #4 #5 #6' })] }), []);
  assert.deepEqual(buscar(tareas, { prs: [pr(50, 'sube x #1', 'abierto', { esBot: true })] }), []);
});

test('señala PR estancados o sin tarea e Issues ausentes del tablero', () => {
  assert.deepEqual(buscar([['1', 'c']], {
    prs: [pr(50, 'x', 'abierto', { actualizado: hace(9) }), pr(51, 'y'), pr(52, 'bot', 'abierto', { esBot: true }), pr(53, 'z #1'),
      pr(54, 'w #1', 'abierto', { borrador: true, actualizado: hace(30) })],
    issuesAbiertas: [{ numero: 8, titulo: 'Error al pagar', descripcion: '', url: 'u8' }, { numero: 9, titulo: 'ver #1', descripcion: '', url: 'u9' }],
  }), [['PR_ESTANCADO', null], ['PR_SIN_TAREA', null], ['ISSUE_SIN_TAREA', null]]);
});

test('resume los commits por semana y por persona', () => {
  const c = (dias, autor) => ({ sha: `${dias}${autor}`, mensaje: '', autor, fecha: hace(dias), rama: 'main', url: 'u' });
  const r = resumirActividad(actividad({ commits: [c(0, 'ana'), c(6, 'luis'), c(8, 'ana'), c(27, 'ana')], prs: [pr(1, 'x', 'fusionado')] }), AHORA);
  assert.deepEqual(r.semanas.map((s) => s.commits), [1, 0, 1, 2]);
  assert.deepEqual(r.personas, [{ nombre: 'ana', commits: 3 }, { nombre: 'luis', commits: 1 }]);
  assert.equal(r.prsFusionados, 1);
});

test('los agentes reciben las discrepancias y solo las tareas abiertas', () => {
  const snapshot = tablero([['1', 'h'], ['2', 'c', { descripcion: 'x'.repeat(5000) }]]);
  snapshot.codigo = analizarCodigo(snapshot, actividad({ prs: [pr(5, '#2', 'fusionado')] }), undefined, AHORA);
  const contexto = contextoPara(snapshot);
  assert.deepEqual(contexto.tareas.map((t) => t.id), ['2']);
  assert.ok(contexto.tareas[0].descripcion.length < 1000);
  assert.equal(contexto.codigo.discrepancias[0].tipo, 'FUSIONADA_SIN_CERRAR');
  snapshot.codigo = { error: 'x' };
  assert.equal(contextoPara(snapshot).codigo, undefined);
});

test('si el repositorio no se puede leer, la auditoría continúa', async () => {
  const repos = await nuevosRepos();
  const proyecto = await repos.proyectos.crear({ nombre: 'P', emailGestor: 'pm@example.com', fuente: { tipo: 'demo', config: {} } });
  const r = await auditarProyecto(repos, proyecto, { leerActividad: async () => { throw new Error('sin red'); } });
  assert.deepEqual([r.snapshot.codigo, r.acciones.length], [{ error: 'sin red' }, 2]);
  assert.ok((await leerActividad(proyecto)).commits.length > 0);
});
