import test from 'node:test';
import assert from 'node:assert/strict';
import { ConectorTrello } from '../src/connectors/trello.js';
import { construirInforme, fecharCierres, SprintSchema } from '../src/core/informes.js';
import { construirSnapshot } from '../src/core/snapshot.js';
import { responder, resumirSprint } from '../src/workflows/informes.js';
import { escala, posiciones } from '../web/src/formato.js';
import { nuevosRepos } from './base.js';

const el = (dia, hora = 12) => new Date(2026, 5, dia, hora).toISOString();
const HOY = new Date(2026, 5, 10, 12);
const crear = (tareas, cambios = []) => fecharCierres(construirSnapshot({
  tablero: { id: 't', nombre: 'T' }, personas: [{ id: 'p', nombre: 'Ana' }],
  columnas: [{ id: 'a', nombre: 'Por hacer' }, { id: 'h', nombre: 'Hecho' }],
  tareas: tareas.map(([id, columnaId, extra]) => ({ id, nombre: id, columnaId, creadaEn: el(1), ...extra })),
}, {}, HOY), cambios);
const sprint = (extra) => ({ inicio: '2026-06-01', fin: '2026-06-14', alcance: { tipo: 'todo' }, ...extra });

test('la fecha de cierre es la última vez que la tarea pasó de abierta a hecha', () => {
  const cambios = [
    { tareaId: 'reabierta', fecha: el(7), completada: true },
    { tareaId: 'reabierta', fecha: el(3), completada: true },
    { tareaId: 'reabierta', fecha: el(5), completada: false },
    { tareaId: 'movida', fecha: el(4), columnaId: 'h' },
    { tareaId: 'movida', fecha: el(6), completada: true },
    { tareaId: 'abierta', fecha: el(2), completada: true },
    { tareaId: 'abierta', fecha: el(3), completada: false },
  ];
  const tareas = crear([['reabierta', 'a', { completadaEnOrigen: true }], ['movida', 'h'], ['abierta', 'a'], ['sin-datos', 'h'],
    ['en-origen', 'h', { completadaEn: el(8) }]], cambios);
  assert.deepEqual(tareas.map((t) => t.completadaEn), [el(7), el(4), null, null, el(8)]);
});

test('el burndown resta cada tarea el día en que se cerró y no inventa el futuro', () => {
  const i = construirInforme(crear([
    ['1', 'h', { completadaEn: el(1, 23) }], ['2', 'h', { completadaEn: el(5, 0) }], ['3', 'a'],
    ['4', 'a', { creadaEn: el(4) }], ['5', 'h'],
  ]), sprint(), undefined, HOY);
  assert.deepEqual(i.burndown.map((p) => p.restantes), [2, 2, 2, 3, 2, 2, 2, 2, 2, 2, null, null, null, null]);
  assert.deepEqual([i.burndown[0].ideal, i.burndown.at(-1).ideal], [3, 0]);
  assert.deepEqual([i.total, i.completadas, i.agregadas, i.sinFechaCierre, i.estado, i.diasRestantes], [5, 3, 1, 1, 'activo', 4]);
});

test('lo cerrado después del sprint cuenta como pendiente en él', () => {
  const tareas = crear([['1', 'h', { completadaEn: el(3) }], ['2', 'h', { completadaEn: el(4) }]]);
  const i = construirInforme(tareas, sprint({ fin: '2026-06-03' }), undefined, HOY);
  assert.deepEqual([i.estado, i.completadas, i.pendientes, i.burndown.at(-1).restantes], ['terminado', 1, 1, 1]);
});

test('cada alcance elige sus tareas', () => {
  const tareas = crear([['1', 'a', { fechaLimite: new Date(2026, 5, 14, 23, 59).toISOString() }], ['2', 'a', { fechaLimite: el(15) }],
    ['3', 'h', { etiquetas: ['S1'] }]]);
  const ids = (alcance) => construirInforme(tareas, sprint({ alcance }), undefined, HOY).total;
  assert.deepEqual([ids({ tipo: 'fechas' }), ids({ tipo: 'columna', valor: 'a' }), ids({ tipo: 'etiqueta', valor: 'S1' }), ids({ tipo: 'todo' })],
    [1, 2, 1, 3]);
});

test('proyecta el final según el ritmo, solo si hay con qué medirlo', () => {
  const con = (hechas, abiertas) => construirInforme(crear([
    ...Array.from({ length: hechas }, (_, n) => [`h${n}`, 'h', { completadaEn: el(5) }]),
    ...Array.from({ length: abiertas }, (_, n) => [`a${n}`, 'a']),
  ]), sprint(), undefined, HOY).proyeccion;
  assert.deepEqual(con(5, 2), { termina: '2026-06-14', aTiempo: true });
  assert.deepEqual(con(5, 3), { termina: '2026-06-16', aTiempo: false });
  assert.equal(con(2, 3), null);
  assert.equal(con(3, 0), null);
});

test('el informe del proyecto abarca toda su historia', () => {
  const i = construirInforme(crear([['1', 'h', { creadaEn: new Date(2025, 5, 1).toISOString(), completadaEn: el(2) }]]), null, undefined, HOY);
  assert.deepEqual([i.inicio, i.fin, i.burndown.at(-1)], ['2025-06-01', '2026-06-02', { dia: '2026-06-02', restantes: 0, ideal: null }]);
  assert.ok(i.burndown.length < 60);
  assert.equal(construirInforme([], null, undefined, HOY).burndown.length, 1);
});

test('valida los sprints', () => {
  const bien = { nombre: 'S1', inicio: '2026-06-01', fin: '2026-06-01', alcance: { tipo: 'fechas' } };
  assert.ok(SprintSchema.safeParse(bien).success);
  for (const mal of [{ fin: '2026-05-31' }, { fin: '2028-01-01' }, { inicio: '2026-02-30' }, { nombre: ' ' }, { alcance: { tipo: 'columna' } }]) {
    assert.equal(SprintSchema.safeParse({ ...bien, ...mal }).success, false, JSON.stringify(mal));
  }
});

test('Trello indica cuándo se movió o completó cada tarjeta', async () => {
  const id = 'a'.repeat(24);
  const paginas = [
    Array.from({ length: 1000 }, (_, n) => ({ id: `x${n}`, date: 'd', data: { card: { id: 'c' }, old: { idList: 'l1' }, listAfter: { id: 'l2' } } })),
    [{ id: 'y', date: 'd', data: { card: { id: 'c', dueComplete: true }, old: { dueComplete: false } } }],
  ];
  const pedidas = [];
  const cliente = { request: async ({ params }) => { pedidas.push(params.before); return { data: paginas[pedidas.length - 1] }; } };
  const cambios = await new ConectorTrello({ tableroId: id }, { apiKey: 'k', token: 't', cliente }).obtenerCambios();
  assert.deepEqual([cambios.length, pedidas], [1001, [undefined, 'x999']]);
  assert.deepEqual([cambios[0], cambios.at(-1)],
    [{ tareaId: 'c', fecha: 'd', columnaId: 'l2' }, { tareaId: 'c', fecha: 'd', completada: true }]);
});

test('el agente responde con datos actuales y solo cita tareas que existen', async () => {
  const repos = await nuevosRepos();
  const usuario = await repos.usuarios.guardar({ email: 'a@example.com', clave: 'x', esAdmin: true });
  const otro = await repos.usuarios.guardar({ email: 'b@example.com', clave: 'x', esAdmin: false });
  const proyecto = await repos.proyectos.crear({ nombre: 'P', emailGestor: 'pm@example.com', fuente: { tipo: 'demo', config: {} } });
  const s = await repos.sprints.crear(proyecto.id, { nombre: 'S1', inicio: '2026-06-01', fin: '2026-06-14', alcance: { tipo: 'todo' } });

  const recibidos = [];
  const agentes = {
    responderPregunta: async (datos) => { recibidos.push(datos); return { respuesta: 'ok', tareasCitadas: ['t2', 't2', 'inventada'] }; },
    redactarResumenSprint: async ({ informe }) => `total ${informe.total}`,
  };
  const m = await responder(repos, proyecto, usuario, '¿Qué falta?', agentes);
  assert.deepEqual(m.tareas.map((t) => t.nombre), ['Crear API de pedidos']);
  await responder(repos, proyecto, usuario, '¿Y después?', agentes);
  assert.deepEqual(recibidos[1].previos, [{ pregunta: '¿Qué falta?', respuesta: 'ok' }]);
  assert.equal(recibidos[1].sprints[0].total, 6);
  assert.ok(recibidos[1].snapshot.codigo.commits > 0);
  assert.doesNotMatch(JSON.stringify(recibidos), /@example\.com/, 'no se envían correos a la IA');
  assert.equal((await repos.mensajes.listar(proyecto.id, otro.id)).length, 0);

  assert.equal((await resumirSprint(repos, proyecto, s, agentes)).resumen, 'total 6');
  assert.equal((await repos.sprints.editar(s.id, { ...s, nombre: 'S2' })).resumen, null);

  await assert.rejects(responder(repos, proyecto, usuario, 'x', { responderPregunta: async () => { throw new Error('IA'); } }));
  assert.equal((await repos.mensajes.listar(proyecto.id, usuario.id)).length, 2, 'un fallo no deja mensajes a medias');
});

test('los ejes del gráfico usan marcas enteras y muestran los extremos', () => {
  assert.deepEqual([escala(0), escala(3), escala(35), escala(362)],
    [[0, 1], [0, 1, 2, 3], [0, 10, 20, 30, 40], [0, 100, 200, 300, 400]]);
  assert.deepEqual([posiciones(1, 5), posiciones(3, 5), posiciones(14, 3)], [[0], [0, 1, 2], [0, 7, 13]]);
});
