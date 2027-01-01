import test from 'node:test';
import assert from 'node:assert/strict';
import { leerActividadGitLab } from '../src/codigo/gitlab.js';
import * as gitlab from '../src/connectors/gitlab.js';
import * as jira from '../src/connectors/jira.js';
import { interpretarPropuesta, yaEstaAplicada } from '../src/core/acciones.js';
import { analizarCodigo } from '../src/core/discrepancias.js';
import { construirSnapshot } from '../src/core/snapshot.js';

delete process.env.GITLAB_URL;
const AHORA = new Date('2026-06-29T12:00:00Z');
const hace = (dias) => new Date(AHORA.getTime() - dias * 24 * 60 * 60 * 1000).toISOString();

/** API falsa: las claves son "método ruta". */
const falso = (rutas) => {
  const llamadas = [];
  const cliente = {
    request: async (p) => {
      llamadas.push(p);
      const r = rutas[`${p.method} ${p.url}`];
      if (r === undefined) throw Object.assign(new Error('x'), { response: { status: 404, data: { message: '404' } } });
      return { data: typeof r === 'function' ? r(p) : r };
    },
  };
  return { llamadas, cliente, token: 'secreto' };
};
const fallo = (status, data) => () => { throw Object.assign(new Error('x'), { response: { status, data } }); };
const escrituras = (f) => f.llamadas.filter((l) => l.method !== 'get').map((l) => [l.method, l.url, l.data]);

// --- GitLab ---
const G = '/projects/g%2Fsub%2Fp';
const WEB = 'https://gitlab.com/g/sub/p';
const issue = (iid, extra) => ({
  iid, title: `Issue ${iid}`, description: null, state: 'opened', labels: [], assignees: [], due_date: null, moved_to_id: null,
  web_url: `${WEB}/-/issues/${iid}`, created_at: hace(9), updated_at: hace(1), closed_at: null, ...extra,
});
const rutasGitLab = (extra) => ({
  [`get ${G}`]: { path_with_namespace: 'g/sub/p', name: 'p', description: null, web_url: WEB, default_branch: 'main' },
  [`get ${G}/issues`]: ({ params }) => [
    issue(1, { labels: ['bug', 'doing'], due_date: '2026-06-28', assignees: [{ id: 7, name: 'Ana', username: 'ana' }] }),
    issue(2, { state: 'closed', closed_at: hace(2) }),
    issue(3, { state: 'closed', moved_to_id: 99 }),
    issue(12),
  ].filter((i) => !params.state || i.state === params.state),
  [`get ${G}/labels`]: [{ name: 'bug' }, { name: 'review' }, { name: 'doing' }],
  [`get ${G}/members/all`]: [{ id: 8, name: 'Luis', username: 'luis', state: 'active' }, { id: 9, name: 'X', username: 'x', state: 'blocked' }],
  ...extra,
});

test('GitLab: reconoce proyectos solo en el servidor configurado', () => {
  for (const v of ['g/sub/p', `${WEB}.git`, `${WEB}/-/issues/3?x=1`, ` ${WEB}/ `]) assert.equal(gitlab.interpretarProyecto(v), 'g/sub/p', v);
  for (const v of [null, 'p', 'g/..', '../x', 'https://gitlab.com.malo.com/g/p', 'https://malo.com/g/p', 'g/p x']) {
    assert.equal(gitlab.interpretarProyecto(v), null, String(v));
  }
});

test('GitLab: las Issues se traducen al modelo común', async () => {
  const f = falso(rutasGitLab());
  const s = construirSnapshot(await new gitlab.ConectorGitLab({ proyecto: WEB }, f).obtenerDatos(), {}, AHORA);
  assert.deepEqual(s.columnas.map((c) => c.nombre), ['Por hacer', 'doing', 'review', 'Cerradas']);
  assert.deepEqual(s.tareas.map((t) => [t.id, t.estado, t.retrasada]), [['1', 'en_curso', true], ['2', 'hecho', false], ['12', 'pendiente', false]]);
  assert.equal(new Date(s.tareas[0].fechaLimite).getDate(), 28, 'el día no se desplaza');
  assert.deepEqual(s.personas.map((p) => p.nombre), ['Luis', 'Ana']);
  assert.ok(f.llamadas.every((l) => l.headers['private-token'] === 'secreto'));
});

test('GitLab: cada acción cambia solo su campo', async () => {
  const f = falso({
    [`get ${G}/issues/1`]: issue(1, { labels: ['bug', 'doing'] }),
    [`put ${G}/issues/1`]: { assignees: [{ id: 7 }] },
    [`post ${G}/issues/1/notes`]: {},
  });
  const c = new gitlab.ConectorGitLab({ proyecto: 'g/sub/p' }, f);
  const aplicar = (accion) => c.aplicarAccion({ tareaId: '1', ...accion });
  await aplicar({ tipo: 'CAMBIAR_FECHA', fechaLimite: new Date(2026, 6, 4, 23, 59).toISOString() });
  await aplicar({ tipo: 'REASIGNAR', responsablesIds: ['7'] });
  await aplicar({ tipo: 'MOVER', columnaId: 'etiqueta:review' });
  await aplicar({ tipo: 'MOVER', columnaId: 'cerrada' });
  await aplicar({ tipo: 'COMENTAR', comentario: 'hola' });
  assert.deepEqual(escrituras(f).map(([, , d]) => d), [
    { due_date: '2026-07-04' }, { assignee_ids: [7] }, { labels: 'bug,review' }, { labels: 'bug', state_event: 'close' }, { body: 'hola' },
  ]);
  await assert.rejects(aplicar({ tipo: 'REASIGNAR', responsablesIds: ['7', '8'] }), /un solo responsable/);
});

const mr = (iid, extra) => ({
  iid, title: `Cambio ${iid}`, description: '', source_branch: `r${iid}`, sha: `s${iid}`, state: 'opened', draft: false,
  author: { name: 'Ana' }, updated_at: hace(1), merged_at: null, web_url: `${WEB}/-/merge_requests/${iid}`, ...extra,
});
const commit = (id, extra) => ({
  id, message: `m ${id}`, author_name: 'Ana', committed_date: hace(1), web_url: `${WEB}/-/commit/${id}`, parent_ids: ['0'], ...extra,
});

test('GitLab: la actividad se compara con el tablero', async () => {
  const rutas = rutasGitLab({
    [`get ${G}/repository/commits`]: ({ params }) => (params.ref_name
      ? [commit('c3'), commit('c1')] : [commit('c1'), commit('c2', { parent_ids: ['0', '1'] })]),
    [`get ${G}/repository/branches`]: [
      { name: 'main', default: true, commit: { id: 'c1', committed_date: hace(1) } },
      { name: '12-titulo', default: false, commit: { id: 'c3', committed_date: hace(1) } },
      { name: 'vieja', default: false, commit: { id: 'c0', committed_date: hace(90) } },
    ],
    [`get ${G}/merge_requests`]: [mr(4, { state: 'merged', merged_at: hace(1), description: 'Closes #1' }), mr(5)],
  });
  const actividad = await leerActividadGitLab('g/sub/p', { ...falso(rutas), ahora: AHORA });
  assert.deepEqual(actividad.commits.map((c) => [c.sha, c.rama]), [['c1', 'main'], ['c3', '12-titulo']]);

  const s = construirSnapshot(await new gitlab.ConectorGitLab({ proyecto: 'g/sub/p' }, falso(rutas)).obtenerDatos(), {}, AHORA);
  const codigo = analizarCodigo(s, actividad, undefined, AHORA);
  assert.deepEqual(codigo.discrepancias.map((d) => [d.tipo, d.tareaId]),
    [['FUSIONADA_SIN_CERRAR', '1'], ['PENDIENTE_CON_CODIGO', '12'], ['PR_SIN_TAREA', null]]);
  assert.match(codigo.discrepancias[0].mensaje, /^MR !4 /);
  assert.deepEqual([codigo.repositorio.siglas, codigo.prsAbiertos[0].nombre], ['MR', 'MR !5']);
});

test('GitLab: una sección desactivada no impide leer las demás, y un token inválido pasa a lectura pública', async () => {
  const rutas = rutasGitLab({ [`get ${G}/merge_requests`]: fallo(403, {}), [`get ${G}/repository/commits`]: [commit('c1')], [`get ${G}/repository/branches`]: [] });
  const parcial = await leerActividadGitLab('g/sub/p', { ...falso(rutas), ahora: AHORA });
  assert.equal(parcial.commits.length, 1);
  assert.match(parcial.avisos[0], /merge requests/);

  const f = falso(rutas);
  const proyecto = rutas[`get ${G}`];
  rutas[`get ${G}`] = (p) => (p.headers['private-token'] ? fallo(401, {})() : proyecto);
  assert.match((await leerActividadGitLab('g/sub/p', { ...f, ahora: AHORA })).avisos[0], /GITLAB_TOKEN/);
  await assert.rejects(leerActividadGitLab('g/otro', { ...f, ahora: AHORA }), { status: 404 });
});

test('GitLab: detecta si falló el último pipeline de la rama principal', async () => {
  const con = async (respuesta) => (await leerActividadGitLab('g/sub/p', {
    ...falso(rutasGitLab({
      [`get ${G}/merge_requests`]: [], [`get ${G}/repository/commits`]: [], [`get ${G}/repository/branches`]: [], [`get ${G}/pipelines`]: respuesta,
    })), ahora: AHORA,
  })).ci;
  assert.deepEqual((await con([{ id: 8, status: 'failed', updated_at: hace(1), web_url: 'u' }])).fallidos.map((f) => f.nombre), ['Pipeline #8']);
  assert.deepEqual((await con([{ id: 9, status: 'success' }])).fallidos, []);
  assert.deepEqual((await con([])).fallidos, []);
  assert.equal(await con(fallo(403, {})), null);
});

// --- Jira ---
const J = { url: 'https://x.atlassian.net', email: 'bot@example.com' };
const estado = (id, name, key) => ({ id, name, statusCategory: { key } });
const HACER = estado('1', 'Backlog', 'new');
const CURSO = estado('2', 'Construyendo', 'indeterminate');
const REVISAR = estado('3', 'En revisión', 'indeterminate');
const LISTO = estado('4', 'Entregado', 'done');
const tarea = (n, status, extra) => ({
  key: `ABC-${n}`,
  fields: {
    summary: `T${n}`, description: null, status, assignee: null, duedate: null, labels: [], issuetype: { hierarchyLevel: 0 },
    created: '2026-06-01T09:00:00.000-0500', updated: '2026-06-20T09:00:00.000-0500', resolution: null, resolutiondate: null, ...extra,
  },
});
const ana = { accountId: 'a1', displayName: 'Ana', active: true, accountType: 'atlassian' };
const rutasJira = (extra) => ({
  'get /myself': {},
  'get /project/ABC': { key: 'ABC', name: 'Proyecto', description: '' },
  'get /project/ABC/statuses': [{ statuses: [LISTO, CURSO, HACER] }, { statuses: [HACER, REVISAR] }],
  'get /user/assignable/search': [ana, { accountId: 'app', displayName: 'Bot', active: true, accountType: 'app' }],
  'post /search/jql': ({ data }) => (data.nextPageToken
    ? { issues: [tarea(4, LISTO, { resolution: { name: "Won't Do" } }), tarea(5, CURSO, { issuetype: { hierarchyLevel: 1 } })] }
    : {
      nextPageToken: 'p2',
      issues: [
        tarea(1, CURSO, { assignee: ana, duedate: '2026-06-28' }), tarea(2, REVISAR),
        tarea(3, LISTO, { statuscategorychangedate: '2026-06-10T09:00:00.000-0500' }),
      ],
    }),
  ...extra,
});

test('Jira: acepta claves y enlaces, y nada que altere la consulta', () => {
  const clave = (proyecto) => jira.esquemaConfig.parse({ proyecto }).proyecto;
  for (const v of [' abc ', 'https://x.atlassian.net/browse/ABC-12', 'https://x.atlassian.net/jira/software/projects/ABC/boards/1']) {
    assert.equal(clave(v), 'ABC', v);
  }
  for (const v of ['', 'A', 'ABC" OR project = "X', 'https://x.atlassian.net/', '../ABC']) assert.throws(() => clave(v), v);
});

test('Jira: los estados salen de su categoría y no cuentan épicas ni descartes', async () => {
  const f = falso(rutasJira());
  const s = construirSnapshot(await new jira.ConectorJira({ proyecto: 'ABC' }, { ...f, ...J }).obtenerDatos(), {}, AHORA);
  assert.deepEqual(s.columnas.map((c) => [c.nombre, c.estado]),
    [['Backlog', 'pendiente'], ['Construyendo', 'en_curso'], ['En revisión', 'en_revision'], ['Entregado', 'hecho']]);
  assert.deepEqual(s.tareas.map((t) => [t.id, t.estado, t.retrasada]),
    [['ABC-1', 'en_curso', true], ['ABC-2', 'en_revision', false], ['ABC-3', 'hecho', false]]);
  assert.equal(s.tareas[2].completadaEn, '2026-06-10T14:00:00.000Z');
  assert.deepEqual(s.personas.map((p) => p.nombre), ['Ana']);
  assert.equal(s.tareas[0].url, 'https://x.atlassian.net/browse/ABC-1');

  const propuesta = { taskId: 'ABC-1', actionType: 'REASIGNAR', assigneeIds: ['a1', 'a2'] };
  const conDos = { ...s, personas: [...s.personas, { id: 'a2', nombre: 'Luis' }] };
  assert.match(interpretarPropuesta(propuesta, conDos, ['REASIGNAR'], AHORA).motivo, /como máximo 1/);
});

test('Jira: mover ejecuta la transición permitida y explica cuándo no se puede', async () => {
  const f = falso({
    'get /issue/ABC-1/transitions': { transitions: [{ id: '31', to: REVISAR }] },
    'post /issue/ABC-1/transitions': '', 'put /issue/ABC-1': '', 'put /issue/ABC-1/assignee': '', 'post /issue/ABC-1/comment': {},
  });
  const c = new jira.ConectorJira({ proyecto: 'ABC' }, { ...f, ...J });
  const aplicar = (accion) => c.aplicarAccion({ tareaId: 'ABC-1', ...accion });
  await aplicar({ tipo: 'MOVER', columnaId: '3' });
  await aplicar({ tipo: 'CAMBIAR_FECHA', fechaLimite: new Date(2026, 6, 4, 23, 59).toISOString() });
  await aplicar({ tipo: 'REASIGNAR', responsablesIds: ['a1'] });
  await aplicar({ tipo: 'COMENTAR', comentario: 'hola' });
  assert.deepEqual(escrituras(f).map(([, , d]) => d),
    [{ transition: { id: '31' } }, { fields: { duedate: '2026-07-04' } }, { accountId: 'a1' }, { body: 'hola' }]);
  await assert.rejects(aplicar({ tipo: 'MOVER', columnaId: '4' }), /no permite.*En revisión/);
});

test('Jira: explica sus errores sin mostrar credenciales y exige https', async () => {
  const f = falso(rutasJira({ 'get /project/ABC': fallo(400, { errorMessages: ['Clave inválida'], errors: { x: 'dato' } }) }));
  await assert.rejects(new jira.ConectorJira({ proyecto: 'ABC' }, { ...f, ...J }).obtenerDatos(), (e) => {
    assert.match(e.message, /Clave inválida dato/);
    assert.doesNotMatch(JSON.stringify(e) + e.stack, new RegExp(`secreto|${Buffer.from('bot@example.com:secreto').toString('base64')}`));
    return true;
  });
  await assert.rejects(new jira.ConectorJira({ proyecto: 'ABC' }, { ...f, ...J, url: 'http://x' }).obtenerDatos(), /https/);
});

test('Jira: un token caducado da un error en vez de un tablero incompleto', async () => {
  const opciones = { ...falso(rutasJira({ 'get /myself': fallo(401, {}) })), ...J };
  await assert.rejects(new jira.ConectorJira({ proyecto: 'ABC' }, opciones).obtenerDatos(), /JIRA_API_TOKEN/);
  await assert.rejects(jira.listarTableros(opciones), /JIRA_API_TOKEN/);
});

test('una fecha ya aplicada se reconoce aunque la aplicación solo guarde el día', () => {
  const fecha = (h) => new Date(2026, 6, 4, h).toISOString();
  const snapshot = (fechaLimite) => ({ tareas: [{ id: '1', fechaLimite }] });
  const accion = { tipo: 'CAMBIAR_FECHA', tareaId: '1', fechaLimite: fecha(10) };
  assert.equal(yaEstaAplicada(accion, snapshot(fecha(23))), true);
  assert.equal(yaEstaAplicada(accion, snapshot(null)), false);
});
