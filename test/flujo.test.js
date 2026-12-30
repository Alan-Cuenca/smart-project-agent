import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { abrirBaseDatos, crearRepositorios } from '../src/db/index.js';
import { crearProyecto, importarConfigAnterior, resolverProyecto } from '../src/core/proyectos.js';
import { rechazarAccion } from '../src/core/decisiones.js';
import { auditarProyecto } from '../src/workflows/index.js';
import { ejecutarReportesSemanales } from '../src/workflows/cron.js';
import { generarHtmlAprobacion } from '../src/notifications/mailer.js';
import { conLimite } from '../src/agents/modelo.js';
import * as simulados from '../src/agents/simulados.js';

console.log = () => {};
const nuevosRepos = () => crearRepositorios(abrirBaseDatos(':memory:'));
const demo = (repos, nombre = 'Demo') =>
  crearProyecto(repos, { nombre, emailGestor: 'pm@example.com', fuente: { tipo: 'demo' } });

test('una auditoría nueva sustituye las propuestas sin decidir de la anterior', async () => {
  const repos = nuevosRepos();
  const proyecto = demo(repos);
  const a = await auditarProyecto(repos, proyecto);
  const b = await auditarProyecto(repos, proyecto);
  assert.equal(a.acciones[0].codigo, b.acciones[0].codigo);
  assert.notEqual(a.acciones[0].id, b.acciones[0].id);
  assert.deepEqual(repos.acciones.listarPendientes().map((p) => p.id), b.acciones.map((p) => p.id));
  assert.equal(repos.acciones.obtener(a.acciones[0].id).estado, 'OBSOLETA');
});

test('las propuestas sobreviven a un reinicio y se resuelven una sola vez', async (t) => {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'agente-'));
  const ruta = path.join(carpeta, 'sub', 'prueba.db');
  let db = abrirBaseDatos(ruta);
  t.after(() => { db.close(); fs.rmSync(carpeta, { recursive: true }); });
  const { acciones: [accion] } = await auditarProyecto(crearRepositorios(db), demo(crearRepositorios(db)));
  db.close();

  db = abrirBaseDatos(ruta);
  const repos = crearRepositorios(db);
  assert.deepEqual(repos.acciones.obtener(accion.id), accion);
  const usuario = { email: 'pm@example.com' };
  assert.equal(rechazarAccion(repos, accion, usuario, 'no aplica'), true);
  assert.equal(rechazarAccion(repos, accion, usuario), false);
  assert.deepEqual(repos.historial.deAccion(accion.id).map((h) => [h.evento, h.usuario, h.detalle]),
    [['PROPUESTA', null, accion.cambio], ['RECHAZADA', 'pm@example.com', 'no aplica']]);
});

test('descarta lo que la IA inventa y registra el motivo', async () => {
  const repos = nuevosRepos();
  const agentes = {
    ...simulados,
    evaluarAprobacion: async (...args) => {
      const dictamen = await simulados.evaluarAprobacion(...args);
      dictamen.actionItems.push({ itemCode: 'SOL-99', taskId: 'inventada', actionType: 'COMENTAR', comment: 'x' });
      return dictamen;
    },
  };
  const r = await auditarProyecto(repos, demo(repos), { agentes });
  assert.equal(r.acciones.length, 3);
  assert.equal(repos.auditorias.obtener(r.auditoriaId).dictamen.descartadas[0].codigo, 'SOL-99');
});

test('una auditoría fallida queda registrada', async () => {
  const repos = nuevosRepos();
  const proyecto = demo(repos);
  const conector = { tipo: 'x', capacidades: [], obtenerDatos: async () => { throw new Error('sin conexión'); } };
  await assert.rejects(auditarProyecto(repos, proyecto, { conector }), /sin conexión/);
  const [auditoria] = repos.auditorias.listar(proyecto.id);
  assert.deepEqual([auditoria.estado, auditoria.error], ['FALLIDA', 'sin conexión']);
});

test('si el correo falla, las propuestas se conservan', async (t) => {
  t.mock.method(console, 'error', () => {});
  const repos = nuevosRepos();
  const r = await auditarProyecto(repos, demo(repos), {
    notificar: true, enviarCorreo: async () => { throw new Error('SMTP'); },
  });
  assert.equal(r.correoEnviado, false);
  assert.equal(repos.acciones.listarPendientes().length, 3);
});

test('el reporte semanal cubre todos los proyectos aunque uno falle', async (t) => {
  t.mock.method(console, 'error', () => {});
  const repos = nuevosRepos();
  demo(repos, 'Uno');
  demo(repos, 'Dos <b>');
  const alertas = [];
  await ejecutarReportesSemanales(repos, {
    enviarCorreo: async () => {},
    enviarAlerta: async (alerta) => {
      if (alerta.proyecto.nombre === 'Uno') throw new Error('SMTP');
      alertas.push(alerta);
    },
  });
  assert.equal(alertas.length, 1);
  assert.match(alertas[0].html, /Dos &lt;b&gt;/);
  assert.doesNotMatch(alertas[0].html, /undefined|NaN/);
});

test('el correo escapa el contenido y enlaza cada propuesta por su ID', async () => {
  const repos = nuevosRepos();
  const { acciones, dictamen } = await auditarProyecto(repos, demo(repos));
  const html = generarHtmlAprobacion({
    projectName: '<script>', overallRisk: dictamen.overallRisk, executiveSummary: 'ok', acciones, baseUrl: 'http://x',
  });
  assert.doesNotMatch(html, /<script>|undefined/);
  for (const a of acciones) assert.ok(html.includes(`href="http://x/propuestas/${a.id}"`));
});

test('importa la configuración anterior una sola vez', (t) => {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'agente-'));
  t.after(() => fs.rmSync(carpeta, { recursive: true }));
  const ruta = path.join(carpeta, 'project.config.json');
  fs.writeFileSync(ruta, JSON.stringify({
    projectName: 'Viejo', projectManagerEmail: 'pm@example.com', repositoryUrl: 'https://github.com/a/b', trelloBoardId: 'abc123',
  }));
  const repos = nuevosRepos();
  assert.throws(() => resolverProyecto(repos), /No hay proyectos/);
  assert.deepEqual(importarConfigAnterior(repos, ruta).fuente, { tipo: 'trello', config: { tableroId: 'abc123' } });
  assert.equal(importarConfigAnterior(repos, ruta), null);
  assert.equal(resolverProyecto(repos).nombre, 'Viejo');
  demo(repos);
  assert.throws(() => resolverProyecto(repos), /varios proyectos/);
});

test('sin tareas abiertas no consulta a los agentes', async () => {
  const repos = nuevosRepos();
  const conector = {
    tipo: 'x', capacidades: ['COMENTAR'],
    obtenerDatos: async () => ({
      tablero: { id: 'b', nombre: 'B' }, columnas: [{ id: 'f', nombre: 'Fase 1' }], personas: [],
      tareas: [{ id: 't', nombre: 'T', columnaId: 'f', completadaEnOrigen: true }],
    }),
  };
  const prohibido = async () => { throw new Error('no debía llamarse'); };
  const agentes = { analizarPlanificacion: prohibido, revisarPropuesta: prohibido, evaluarAprobacion: prohibido };
  const r = await auditarProyecto(repos, demo(repos), { conector, agentes });
  assert.equal(r.acciones.length, 0);
  assert.match(r.dictamen.executiveSummary, /Tareas completadas: 1 de 1/);
});

test('un agente que no responde se corta al llegar al límite', async () => {
  await assert.rejects(conLimite(new Promise(() => {}), 10), /tardó demasiado/);
  assert.equal(await conLimite(Promise.resolve('ok'), 1000), 'ok');
});
