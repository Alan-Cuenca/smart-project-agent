import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crearRepositorios } from '../src/db/index.js';
import { crearProyecto, importarConfigAnterior, resolverProyecto } from '../src/core/proyectos.js';
import { rechazarAccion } from '../src/core/decisiones.js';
import { auditarProyecto } from '../src/workflows/index.js';
import { conLimite } from '../src/agents/modelo.js';
import * as simulados from '../src/agents/simulados.js';
import { nuevaBase, nuevosRepos } from './base.js';

console.log = () => {};
const demo = (repos, nombre = 'Demo') =>
  crearProyecto(repos, { nombre, emailGestor: 'pm@example.com', fuente: { tipo: 'demo' } });

test('una auditoría nueva sustituye las propuestas sin decidir de la anterior', async () => {
  const repos = await nuevosRepos();
  const proyecto = await demo(repos);
  const a = await auditarProyecto(repos, proyecto);
  const b = await auditarProyecto(repos, proyecto);
  assert.equal(a.acciones[0].codigo, b.acciones[0].codigo);
  assert.notEqual(a.acciones[0].id, b.acciones[0].id);
  assert.deepEqual((await repos.acciones.listarPendientes()).map((p) => p.id), b.acciones.map((p) => p.id));
  assert.equal((await repos.acciones.obtener(a.acciones[0].id)).estado, 'OBSOLETA');
});

test('las propuestas se conservan completas y se resuelven una sola vez', async () => {
  const db = await nuevaBase();
  const anterior = crearRepositorios(db);
  const { acciones: [accion] } = await auditarProyecto(anterior, await demo(anterior));
  const repos = crearRepositorios(db);
  assert.deepEqual(await repos.acciones.obtener(accion.id), accion);
  const usuario = { email: 'pm@example.com' };
  assert.equal(await rechazarAccion(repos, accion, usuario, 'no aplica'), true);
  assert.equal(await rechazarAccion(repos, accion, usuario), false);
  assert.deepEqual((await repos.historial.deAccion(accion.id)).map((h) => [h.evento, h.usuario, h.detalle]),
    [['PROPUESTA', null, accion.cambio], ['RECHAZADA', 'pm@example.com', 'no aplica']]);
});

test('descarta lo que la IA inventa y registra el motivo', async () => {
  const repos = await nuevosRepos();
  const agentes = {
    ...simulados,
    evaluarAprobacion: async (...args) => {
      const dictamen = await simulados.evaluarAprobacion(...args);
      dictamen.actionItems.push({ itemCode: 'SOL-99', taskId: 'inventada', actionType: 'COMENTAR', comment: 'x' });
      return dictamen;
    },
  };
  const r = await auditarProyecto(repos, await demo(repos), { agentes });
  assert.equal(r.acciones.length, 3);
  assert.equal((await repos.auditorias.obtener(r.auditoriaId)).dictamen.descartadas[0].codigo, 'SOL-99');
});

test('una auditoría fallida queda registrada', async () => {
  const repos = await nuevosRepos();
  const proyecto = await demo(repos);
  const conector = { tipo: 'x', capacidades: [], obtenerDatos: async () => { throw new Error('sin conexión'); } };
  await assert.rejects(auditarProyecto(repos, proyecto, { conector }), /sin conexión/);
  const [auditoria] = await repos.auditorias.listar(proyecto.id);
  assert.deepEqual([auditoria.estado, auditoria.error], ['FALLIDA', 'sin conexión']);
});

test('si el correo falla, las propuestas se conservan', async (t) => {
  t.mock.method(console, 'error', () => {});
  const repos = await nuevosRepos();
  const r = await auditarProyecto(repos, await demo(repos), {
    notificar: true, enviarCorreo: async () => { throw new Error('SMTP'); },
  });
  assert.deepEqual([r.correoEnviado, r.errorCorreo], [false, 'SMTP']);
  assert.equal((await repos.acciones.listarPendientes()).length, 3);
});

test('importa la configuración anterior una sola vez', async (t) => {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'agente-'));
  t.after(() => fs.rmSync(carpeta, { recursive: true }));
  const ruta = path.join(carpeta, 'project.config.json');
  fs.writeFileSync(ruta, JSON.stringify({
    projectName: 'Viejo', projectManagerEmail: 'gestora@example.com', trelloBoardId: 'abc123',
    repository: { owner: 'a', name: 'b', branch: 'main' }, deadline: '2026-12-31', timezone: 'America/Guayaquil',
    team: [{ name: 'Ana', trelloUsername: 'AnaDev', gitEmails: ['ana@example.com'], role: 'Backend' }, { name: 'Rita', trelloUsername: 'rita', assignable: false }],
  }));
  const repos = await nuevosRepos();
  await assert.rejects(resolverProyecto(repos), /No hay proyectos/);
  const importado = await importarConfigAnterior(repos, ruta);
  assert.deepEqual(importado.fuente, { tipo: 'trello', config: { tableroId: 'abc123' } });
  assert.equal(importado.repositorioUrl, 'https://github.com/a/b');
  assert.deepEqual([importado.ajustes.entrega, importado.ajustes.zona], ['2026-12-31', 'America/Guayaquil']);
  assert.deepEqual(importado.ajustes.equipo, {
    '@anadev': { rol: 'Backend', asignable: true, git: ['ana@example.com'], correo: null }, '@rita': { rol: '', asignable: false, git: [], correo: null },
  });
  assert.equal(await importarConfigAnterior(repos, ruta), null);
  assert.equal((await resolverProyecto(repos)).nombre, 'Viejo');
  await demo(repos);
  await assert.rejects(resolverProyecto(repos), /varios proyectos/);
});

test('la configuración anterior también llega por variable de entorno, y sus errores se explican', async (t) => {
  t.after(() => { delete process.env.PROJECT_CONFIG_JSON; });
  const repos = await nuevosRepos();
  const importar = (config) => {
    process.env.PROJECT_CONFIG_JSON = typeof config === 'string' ? config : JSON.stringify(config);
    return importarConfigAnterior(repos, 'no-existe.json');
  };
  const buena = { projectName: 'Mi proyecto', projectManagerEmail: 'ana@example.com', trelloBoardId: 'abc123' };
  await assert.rejects(importar('{"projectName": "secreto'), (e) => /PROJECT_CONFIG_JSON no es un JSON/.test(e.message) && !/secreto/.test(e.message));
  await assert.rejects(importar('null'), /falta projectName/);
  await assert.rejects(importar({ ...buena, trelloBoardId: ' ' }), /falta trelloBoardId/);
  await assert.rejects(importar({ ...buena, projectManagerEmail: 'pm@example.com' }), /valores de ejemplo/);
  await assert.rejects(importar({ ...buena, projectManagerEmail: 'ana', timezone: 'Marte' }), /revisa projectManagerEmail \(.*timezone \(/);
  assert.equal((await repos.proyectos.listar()).length, 0);
  // Un salto de línea colado al pegar no debe impedir la importación.
  assert.equal((await importar(`\uFEFF${JSON.stringify(buena, null, 2).replace('Mi proyecto', 'Mi pro\r\nyecto')}`)).nombre, 'Mi proyecto');
  assert.equal(await importar('esto ya no se lee'), null);
});

test('sin tareas abiertas no consulta a los agentes', async () => {
  const repos = await nuevosRepos();
  const conector = {
    tipo: 'x', capacidades: ['COMENTAR'],
    obtenerDatos: async () => ({
      tablero: { id: 'b', nombre: 'B' }, columnas: [{ id: 'f', nombre: 'Fase 1' }], personas: [],
      tareas: [{ id: 't', nombre: 'T', columnaId: 'f', completadaEnOrigen: true }],
    }),
  };
  const prohibido = async () => { throw new Error('no debía llamarse'); };
  const agentes = { analizarPlanificacion: prohibido, revisarPropuesta: prohibido, evaluarAprobacion: prohibido };
  const r = await auditarProyecto(repos, await demo(repos), { conector, agentes });
  assert.equal(r.acciones.length, 0);
  assert.match(r.dictamen.executiveSummary, /Tareas completadas: 1 de 1/);
});

test('un agente que no responde se corta al llegar al límite', async () => {
  await assert.rejects(conLimite(() => new Promise(() => {}), 10), /tardó demasiado/);
  assert.equal(await conLimite(async () => 'ok', 1000), 'ok');
});
