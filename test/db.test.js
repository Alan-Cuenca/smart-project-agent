import test from 'node:test';
import assert from 'node:assert/strict';
import { conectar, migrar, opcionesDeConexion } from '../src/db/conexion.js';
import { crearRepositorios } from '../src/db/index.js';
import { nuevaBase } from './base.js';

const demo = (repos) => repos.proyectos.crear({ nombre: 'P', emailGestor: 'pm@example.com', fuente: { tipo: 'demo', config: {} } });

test('ninguna tabla queda expuesta en la API pública de Supabase', async () => {
  const db = await nuevaBase();
  const { filas } = await db.consultar(
    "SELECT relname, relrowsecurity FROM pg_class WHERE relkind = 'r' AND relnamespace = current_schema()::regnamespace");
  assert.ok(filas.length >= 9);
  assert.deepEqual(filas.filter((f) => !f.relrowsecurity), []);
});

test('migrar de nuevo no cambia nada', async () => {
  const db = await nuevaBase();
  await demo(crearRepositorios(db));
  await Promise.all([migrar(db), migrar(db)]);
  assert.equal((await crearRepositorios(db).proyectos.listar()).length, 1);
});

test('si algo falla a mitad de guardar una auditoría, no queda nada', async () => {
  const db = await nuevaBase();
  const repos = crearRepositorios(db);
  const { id } = await demo(repos);
  const auditoria = await repos.auditorias.iniciar(id);
  const accion = { codigo: 'S1', tareaNombre: 'T', accion: {}, cambio: 'c', antes: 'a', valorPrevio: ['x'], problema: 'p', recomendacion: 'r', justificacion: 'j', impacto: 'BAJO' };
  await assert.rejects(repos.auditorias.completar(auditoria, { snapshot: {}, dictamen: {}, acciones: [accion, { ...accion, codigo: null }] }));
  assert.deepEqual([await repos.acciones.listarPendientes(), (await repos.auditorias.obtener(auditoria)).estado], [[], 'EN_CURSO']);
  const [guardada] = await repos.auditorias.completar(auditoria, { snapshot: {}, dictamen: {}, acciones: [accion] });
  assert.deepEqual([guardada.valorPrevio, guardada.creadoEn], [['x'], new Date(guardada.creadoEn).toISOString()]);
});

test('dos procesos no auditan a la vez el mismo proyecto', async () => {
  const repos = crearRepositorios(await nuevaBase());
  const { id } = await demo(repos);
  const r = await Promise.allSettled([repos.auditorias.iniciar(id), repos.auditorias.iniciar(id), repos.auditorias.iniciar(id)]);
  assert.deepEqual(r.map((x) => x.status).sort(), ['fulfilled', 'rejected', 'rejected']);
});

test('la conexión se cifra y verifica fuera del propio equipo', () => {
  const ssl = (url, ca) => opcionesDeConexion(url, ca).ssl;
  for (const local of ['localhost:5433', '127.0.0.1', 'db:5432']) assert.equal(ssl(`postgres://u:p@${local}/b`), false, local);
  const remota = opcionesDeConexion('postgresql://u:p@x.pooler.supabase.com:6543/b?sslmode=disable&application_name=z');
  assert.deepEqual(remota.ssl, { rejectUnauthorized: true });
  assert.doesNotMatch(remota.connectionString, /sslmode/);
  assert.match(remota.connectionString, /application_name=z/);
  assert.equal(ssl('postgres://u:p@x.com/b', '-----BEGIN CERTIFICATE-----\\nA').ca, '-----BEGIN CERTIFICATE-----\nA');
});

test('una conexión mal configurada explica qué revisar sin mostrar la contraseña', async () => {
  await assert.rejects(conectar(''), /docker compose up/);
  for (const url of ['mysql://u:secreta@h/b', 'secreta']) {
    await assert.rejects(conectar(url), (e) => /DATABASE_URL no es válida/.test(e.message) && !/secreta/.test(e.message));
  }
  await assert.rejects(conectar('postgres://u:secreta@127.0.0.1:1/b'), (e) => /no responde/.test(e.message) && !/secreta/.test(e.message));
});
