import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { AjustesSchema } from '../src/core/ajustes.js';
import { crearRepositorios } from '../src/db/index.js';
import { enviarInformeSemanal } from '../src/notifications/mailer.js';
import { correoAuditoria, correoSemanal } from '../src/notifications/plantillas.js';
import { auditarProyecto } from '../src/workflows/index.js';
import { ejecutarPendientes, forzarTarea, omitirPasadas, tareasEnServidor } from '../src/workflows/programadas.js';
import { prepararSemana } from '../src/workflows/semanal.js';
import { nuevaBase, nuevosRepos } from './base.js';

console.log = () => {};
console.error = () => {};
const conEntorno = (t, valores) => {
  const antes = Object.fromEntries(Object.keys(valores).map((v) => [v, process.env[v]]));
  const poner = (e) => Object.entries(e).forEach(([v, x]) => { if (x === undefined) delete process.env[v]; else process.env[v] = x; });
  poner(valores);
  t.after(() => poner(antes));
};
const crear = (repos, ajustes = {}, nombre = 'P') => repos.proyectos.crear({
  nombre, emailGestor: 'pm@example.com', fuente: { tipo: 'demo', config: {} },
  ajustes: AjustesSchema.parse({ zona: 'America/Guayaquil', ...ajustes }),
});
/** Tareas que anotan lo que se pidió, en vez de auditar o enviar. */
const espias = (extra = {}) => {
  const hechas = [];
  return {
    hechas,
    auditar: async (_, p) => { hechas.push(`diaria ${p.nombre}`); return {}; },
    enviarInforme: async (p) => { hechas.push(`semanal ${p.nombre}`); },
    ...extra,
  };
};
// El 2026-06-19 es viernes. En Guayaquil, las 08:00 son las 13:00 UTC.
const viernes = (hora) => new Date(`2026-06-19T${hora}:00Z`);

test('cada tarea se hace una vez, a su hora y en la zona del proyecto', async () => {
  const repos = await nuevosRepos();
  await crear(repos);
  const o = espias();
  const en = async (ahora) => { o.hechas.length = 0; await ejecutarPendientes(repos, { ahora, ...o }); return [...o.hechas]; };
  assert.deepEqual(await en(viernes('12:59')), []);
  assert.deepEqual(await en(viernes('13:00')), ['diaria P']);
  assert.deepEqual(await en(viernes('13:01')), []);
  assert.deepEqual(await en(viernes('22:00')), ['semanal P']);
  assert.deepEqual(await en(new Date('2026-06-20T04:59:00Z')), [], 'en Guayaquil sigue siendo viernes');
  assert.deepEqual(await en(new Date('2026-06-20T15:00:00Z')), [], 'sábado');
  assert.deepEqual(await en(new Date('2026-06-22T20:00:00Z')), ['diaria P'], 'el lunes, aunque se encendiera tarde');
});

test('varios procesos a la vez no repiten la tarea', async () => {
  const db = await nuevaBase();
  const [a, b] = [crearRepositorios(db), crearRepositorios(db)];
  await crear(a);
  const o = espias();
  await Promise.all([a, b, a].map((repos) => ejecutarPendientes(repos, { ahora: viernes('14:00'), ...o })));
  assert.deepEqual(o.hechas, ['diaria P']);
});

test('se respeta el horario de cada proyecto', async () => {
  const repos = await nuevosRepos();
  await crear(repos, { programacion: { diaria: { hora: '20:30', dias: [5] }, semanal: { activa: false } } }, 'Noche');
  await crear(repos, { programacion: { diaria: { activa: false }, semanal: { dia: 1 } } }, 'Lunes');
  const o = espias();
  await ejecutarPendientes(repos, { ahora: viernes('23:00'), ...o });
  assert.deepEqual(o.hechas, []);
  await ejecutarPendientes(repos, { ahora: new Date('2026-06-20T01:30:00Z'), ...o });
  assert.deepEqual(o.hechas, ['diaria Noche']);
  for (const malo of [{ diaria: { hora: '24:00' } }, { diaria: { dias: [] } }, { semanal: { dia: 7 } }]) {
    assert.equal(AjustesSchema.safeParse({ programacion: malo }).success, false);
  }
});

test('el fallo de un proyecto no detiene a los demás y se reintenta más tarde, con un máximo', async () => {
  const db = await nuevaBase();
  const repos = crearRepositorios(db);
  const mal = await crear(repos, {}, 'Mal');
  await crear(repos, {}, 'Bien');
  const intentos = [];
  const o = { ahora: viernes('13:00'), auditar: async (_, p) => { intentos.push(p.nombre); if (p.nombre === 'Mal') throw new Error('IA saturada'); return {}; } };
  assert.deepEqual(await ejecutarPendientes(repos, o), { hechas: 1, fallidas: 1 });
  assert.deepEqual((await repos.tareas.ultimas(mal.id)).map((t) => [t.estado, t.detalle, t.dia]), [['FALLIDA', 'IA saturada', '2026-06-19']]);
  await ejecutarPendientes(repos, o);
  assert.equal(intentos.length, 2, 'todavía no toca reintentar');
  for (let i = 0; i < 4; i++) {
    await db.consultar("UPDATE tareas_programadas SET desde = desde - interval '1 hour'");
    await ejecutarPendientes(repos, o);
  }
  assert.deepEqual(intentos, ['Mal', 'Bien', 'Mal', 'Mal']);
});

test('si solo falla el correo no se repite la auditoría', async () => {
  const db = await nuevaBase();
  const repos = crearRepositorios(db);
  const { id } = await crear(repos);
  let veces = 0;
  const o = { ahora: viernes('13:00'), auditar: async () => { veces++; return { errorCorreo: 'SMTP' }; } };
  assert.equal((await ejecutarPendientes(repos, o)).fallidas, 1);
  await db.consultar("UPDATE tareas_programadas SET desde = desde - interval '1 hour'");
  await ejecutarPendientes(repos, o);
  assert.equal(veces, 1);
  assert.match((await repos.tareas.ultimas(id))[0].detalle, /se completó.*SMTP/);
});

test('guardar una hora que ya pasó no lanza la tarea hasta el día siguiente', async () => {
  const repos = await nuevosRepos();
  await omitirPasadas(repos, await crear(repos), viernes('15:00'));
  const o = espias();
  await ejecutarPendientes(repos, { ahora: viernes('15:01'), ...o });
  assert.deepEqual(o.hechas, []);
  await ejecutarPendientes(repos, { ahora: viernes('22:00'), ...o });
  assert.deepEqual(o.hechas, ['semanal P'], 'la que aún no había pasado sí se hace');
});

test('forzar una tarea ignora la hora y lo ya hecho, pero no los proyectos que la desactivaron', async () => {
  const repos = await nuevosRepos();
  await crear(repos);
  await crear(repos, { programacion: { diaria: { activa: false } } }, 'Sin diaria');
  const o = { ahora: viernes('06:00'), ...espias() };
  await forzarTarea(repos, 'diaria', o);
  await forzarTarea(repos, 'diaria', o);
  assert.deepEqual(o.hechas, ['diaria P', 'diaria P']);
});

test('sin lo necesario en el servidor la tarea no se intenta', async (t) => {
  conEntorno(t, { SMTP_HOST: undefined, SMTP_USER: undefined, IA_PROVEEDOR: undefined, GEMINI_API_KEY: undefined, ANTHROPIC_API_KEY: undefined, OPENAI_API_KEY: undefined, OPENAI_BASE_URL: undefined });
  const repos = await nuevosRepos();
  await repos.proyectos.crear({ nombre: 'Real', emailGestor: 'pm@example.com', fuente: { tipo: 'trello', config: { tableroId: 'abc' } } });
  assert.deepEqual(await ejecutarPendientes(repos, { ahora: viernes('23:30') }), { hechas: 0, fallidas: 0 });
  assert.deepEqual(await ejecutarPendientes(repos, { ahora: viernes('23:30'), exigir: true }), { hechas: 0, fallidas: 2 });
  const [{ id }] = await repos.proyectos.listar();
  assert.match((await repos.tareas.ultimas(id)).find((x) => x.tarea === 'semanal').detalle, /SMTP/);
  await assert.rejects(forzarTarea(repos, 'semanal'), /SMTP/);
  await assert.rejects(forzarTarea(repos, 'diaria'), /IA/);
});

test('se pueden desactivar en el servidor, también con los nombres anteriores', (t) => {
  conEntorno(t, { TAREAS_PROGRAMADAS: undefined, CRON_AUDITORIA_DIARIA: undefined, CRON_REPORTE_SEMANAL: undefined });
  assert.equal(tareasEnServidor(), true);
  process.env.TAREAS_PROGRAMADAS = 'no';
  assert.equal(tareasEnServidor(), false);
  delete process.env.TAREAS_PROGRAMADAS;
  Object.assign(process.env, { CRON_AUDITORIA_DIARIA: 'off', CRON_REPORTE_SEMANAL: 'off' });
  assert.equal(tareasEnServidor(), false);
});

test('la auditoría programada escribe si hay propuestas o alertas graves, y calla si todo va bien', async () => {
  const repos = await nuevosRepos();
  const proyecto = await crear(repos);
  const enviar = async (extra, columnas = {}) => {
    const correos = [];
    await auditarProyecto(repos, { ...proyecto, mapaEstados: columnas }, { notificar: true, enviarCorreo: async (_, c) => { correos.push(c); }, ...extra });
    return correos.map((c) => [c.acciones.length > 0, c.alertas.map((a) => a.codigo)]);
  };
  const todoHecho = { c1: 'hecho', c2: 'hecho', c3: 'hecho', c4: 'hecho' };
  const sinCi = { leerActividad: async () => null };
  assert.deepEqual(await enviar({ notificarAlertas: true }), [[true, ['TAREAS_VENCIDAS', 'CI_FALLIDO']]]);
  assert.deepEqual(await enviar({ notificarAlertas: true }, todoHecho), [[false, ['CI_FALLIDO']]]);
  assert.deepEqual(await enviar({}, todoHecho), [], 'una auditoría manual no escribe solo por alertas');
  assert.deepEqual(await enviar({ notificarAlertas: true, ...sinCi }, todoHecho), []);
});

test('los correos escapan el contenido y enlazan cada propuesta', async () => {
  const repos = await nuevosRepos();
  const proyecto = await crear(repos, { entrega: '2099-12-31' }, '<script>P</script>');
  const { acciones, dictamen, snapshot } = await auditarProyecto(repos, proyecto);
  const auditoria = correoAuditoria({ proyecto, dictamen, acciones, alertas: snapshot.alertas, simulacion: true, baseUrl: 'http://x' });
  for (const a of acciones) {
    assert.ok(auditoria.html.includes(`href="http://x/propuestas/${a.id}"`));
    assert.ok(auditoria.texto.includes(`http://x/propuestas/${a.id}`));
  }
  assert.match(auditoria.texto, /simulación/);
  assert.match(auditoria.asunto, /3 propuestas por revisar/);
  const semanal = correoSemanal({ proyecto, semana: await prepararSemana(proyecto), baseUrl: 'http://x' });
  const vacio = correoSemanal({
    proyecto, baseUrl: 'http://x',
    semana: { snapshot: { ...snapshot, entrega: null, alertas: [], personas: [] }, completadas: [], proximas: [], commits: null, avisos: [] },
  });
  for (const c of [auditoria, semanal, vacio]) {
    assert.doesNotMatch(c.html, /<script>|undefined|NaN|\bnull\b|\[object/);
    assert.doesNotMatch(c.texto, /undefined|NaN|\bnull\b|\[object/);
  }
});

test('el informe semanal resume lo hecho, lo próximo y el código sin usar la IA', async () => {
  const semana = await prepararSemana(await crear(await nuevosRepos()));
  assert.deepEqual(semana.completadas.map((t) => t.id), ['t1']);
  assert.deepEqual(semana.proximas.map((t) => t.id), ['t4', 't3', 't5']);
  assert.ok(semana.commits > 0);
  assert.ok(semana.snapshot.alertas.some((a) => a.codigo === 'CI_FALLIDO'));
});

/** Servidor SMTP mínimo: acepta un mensaje y lo devuelve. */
async function servidorCorreo(t) {
  const recibido = Promise.withResolvers();
  const servidor = net.createServer((s) => {
    let datos = null;
    s.on('error', () => {});
    s.write('220 prueba\r\n');
    s.on('data', (trozo) => {
      const texto = trozo.toString();
      if (datos !== null) {
        datos += texto;
        if (datos.endsWith('\r\n.\r\n')) { recibido.resolve(datos); datos = null; s.write('250 ok\r\n'); }
      } else if (texto.startsWith('DATA')) { datos = ''; s.write('354 adelante\r\n'); } else if (texto.startsWith('QUIT')) s.end('221 adiós\r\n');
      else s.write('250 ok\r\n');
    });
  });
  await new Promise((ok) => { servidor.listen(0, '127.0.0.1', ok); });
  t.after(() => servidor.close());
  return { puerto: servidor.address().port, mensaje: recibido.promise };
}

test('el correo llega al gestor por SMTP', async (t) => {
  const { puerto, mensaje } = await servidorCorreo(t);
  conEntorno(t, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(puerto), SMTP_USER: undefined, SMTP_SECURE: undefined, SMTP_FROM: 'agente@example.com' });
  const proyecto = await crear(await nuevosRepos());
  await enviarInformeSemanal(proyecto, await prepararSemana(proyecto));
  const recibido = await mensaje;
  assert.match(recibido, /^To: pm@example\.com$/m);
  assert.match(recibido, /multipart\/alternative/);
});
