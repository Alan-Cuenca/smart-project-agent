import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { crearApp } from '../src/app.js';
import { AjustesSchema } from '../src/core/ajustes.js';
import { repartirTareas } from '../src/core/equipo.js';
import { abrirEnvios } from '../src/notifications/mailer.js';
import { avisarPendientes, enviarCorreos, prepararCorreos } from '../src/workflows/correosEquipo.js';
import { ejecutarPendientes, forzarTarea } from '../src/workflows/programadas.js';
import { conectorDe } from '../src/connectors/index.js';
import { snapshotDe } from '../src/core/snapshot.js';
import { guardarUsuario } from '../usuario.js';
import { nuevosRepos } from './base.js';

console.log = () => {};
console.error = () => {};

/** Buzón que anota lo enviado. `fallar(para)` simula un rechazo. */
const buzon = (fallar = () => false) => {
  const enviados = [];
  return {
    enviados,
    abrir: () => ({
      enviar: async (m) => { if (fallar(m.para)) throw new Error('rechazado'); enviados.push(m); },
      cerrar: () => {},
    }),
  };
};

const crear = async (repos, ajustes = {}) => {
  const base = { nombre: 'P', emailGestor: 'pm@example.com', fuente: { tipo: 'demo', config: {} } };
  const personas = (await conectorDe(base).obtenerDatos()).personas;
  const proyecto = await repos.proyectos.crear({
    ...base,
    ajustes: AjustesSchema.parse({
      zona: 'America/Guayaquil',
      equipo: Object.fromEntries(personas.map((p, i) => [p.id, { correo: `p${i}@example.com` }])),
      ...ajustes,
    }),
  });
  return { proyecto, personas };
};
const conTareas = (destinatarios) => destinatarios.filter((d) => d.tareas > 0 && d.correo);

test('cada correo lleva solo las tareas abiertas de esa persona', async () => {
  const repos = await nuevosRepos();
  const { proyecto } = await crear(repos);
  const { tareas } = snapshotDe(proyecto, await conectorDe(proyecto).obtenerDatos(), new Date());
  for (const tipo of ['tareas', 'pendientes']) {
    const { destinatarios, sinPersona } = await prepararCorreos(repos, proyecto, tipo);
    assert.ok(conTareas(destinatarios).length >= 2);
    assert.equal(sinPersona, tareas.filter((t) => t.estado !== 'hecho' && t.responsables.length === 0).length);
    for (const d of conTareas(destinatarios)) {
      const suyas = tareas.filter((t) => t.estado !== 'hecho' && t.responsables.some((r) => r.id === d.clave));
      assert.equal(d.tareas, suyas.length);
      const listadas = d.texto.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2)).sort();
      assert.deepEqual(listadas, suyas.map((t) => t.nombre).sort());
    }
  }
});

test('quien no está en el tablero recibe las tareas que le dio el plan, y una sola vez si se une', () => {
  const tarea = (id, estado = 'pendiente', responsables = []) => ({ id, estado, responsables, fechaLimite: null });
  const ana = { id: 'm1', nombre: 'Ana', usuario: 'ana' };
  const snapshot = { personas: [ana], tareas: [tarea('t1', 'pendiente', [ana]), tarea('t2'), tarea('t3', 'hecho'), tarea('t4')] };
  const registro = {
    plan: { tareas: [{ clave: 'a', responsables: ['ana', 'luis'] }, { clave: 'b', responsables: ['luis'] }, { clave: 'c', responsables: ['luis'] }] },
    creacion: { tareas: { a: 't1', b: 't2', c: 't3' } },
  };
  const ajustes = (correoAna) => AjustesSchema.parse({
    equipo: { '@ana': { correo: correoAna } }, externos: [{ clave: 'luis', nombre: 'Luis', correo: 'luis@example.com' }],
  });
  const r = repartirTareas(snapshot, ajustes('ana@example.com'), registro);
  assert.deepEqual(r.personas.map((p) => [p.nombre, p.correo, p.tareas.map((t) => t.id)]),
    [['Ana', 'ana@example.com', ['t1']], ['Luis', 'luis@example.com', ['t1', 't2']]]);
  assert.equal(r.sinPersona, 1);
  assert.deepEqual(repartirTareas(snapshot, ajustes('Luis@example.com'), registro).personas.map((p) => p.nombre), ['Ana']);
});

test('el contenido del tablero y el mensaje se escapan en el HTML', async () => {
  const repos = await nuevosRepos();
  const { proyecto } = await crear(repos);
  const { destinatarios } = await prepararCorreos(repos, { ...proyecto, nombre: '<b>P</b>' }, 'tareas', { nota: '<script>x</script>\nsegunda' });
  const { mensaje, texto } = conTareas(destinatarios)[0];
  assert.ok(!/<script>|<b>P/.test(mensaje.html));
  assert.match(mensaje.html, /&lt;script&gt;x&lt;\/script&gt;<br>segunda/);
  assert.match(mensaje.texto, /^Hola, .+:\n\n<script>/);
  assert.ok(!texto.includes('script'), 'lo que se revisa no depende del mensaje');
});

test('repetir un envío solo escribe a quien no lo recibió', async () => {
  const repos = await nuevosRepos();
  const { proyecto } = await crear(repos);
  const lista = conTareas((await prepararCorreos(repos, proyecto, 'tareas')).destinatarios);
  const malo = lista[0].correo;
  let roto = true;
  const b = buzon((para) => roto && para === malo);
  const enviar = () => enviarCorreos(repos, proyecto, lista, { tipo: 'tareas', lote: 'x', abrir: b.abrir });
  const r = await enviar();
  assert.deepEqual([r.enviados, r.fallidos.map((f) => f.nombre)], [lista.length - 1, [lista[0].nombre]]);
  assert.ok(b.enviados.every((m) => m.responderA === 'pm@example.com'));
  roto = false;
  const todos = await Promise.all([enviar(), enviar()]);
  assert.equal(todos[0].enviados + todos[1].enviados, 1);
  assert.deepEqual(b.enviados.map((m) => m.para).sort(), lista.map((d) => d.correo).sort());
  assert.ok((await repos.correos.ultimos(proyecto.id)).every((u) => u.estado === 'ENVIADO'));
});

test('los pendientes semanales solo salen si se activan, nunca en simulación y sin repetirse', async (t) => {
  const lunes = new Date('2026-06-22T13:00:00Z');
  const repos = await nuevosRepos();
  const b = buzon();
  const o = { ahora: lunes, tareas: ['equipo'], abrir: b.abrir };
  const activa = { equipo: { activa: true } };
  await crear(repos);
  const { proyecto } = await crear(repos, { programacion: activa, simulacion: true });
  assert.deepEqual(await ejecutarPendientes(repos, o), { hechas: 0, fallidas: 0 });
  assert.deepEqual(await forzarTarea(repos, 'equipo', o), { hechas: 0, fallidas: 0 });
  assert.equal(b.enviados.length, 0);

  const repos2 = await nuevosRepos();
  const { proyecto: real } = await crear(repos2, { programacion: activa });
  const esperados = conTareas((await prepararCorreos(repos2, real, 'pendientes', { ahora: lunes })).destinatarios).length;
  assert.deepEqual(await ejecutarPendientes(repos2, o), { hechas: 1, fallidas: 0 });
  await ejecutarPendientes(repos2, o);
  await forzarTarea(repos2, 'equipo', o);
  assert.equal(b.enviados.length, esperados);
  await assert.rejects(avisarPendientes(repos2, real, { ahora: new Date('2026-06-29T13:00:00Z'), abrir: buzon(() => true).abrir }), /rechazado/);
  assert.ok(proyecto.ajustes.simulacion);
  t.diagnostic(`${esperados} correos`);
});

/** SMTP mínimo que guarda cada mensaje. */
async function servidorCorreo(t) {
  const mensajes = [];
  const abiertos = new Set();
  const servidor = net.createServer((s) => {
    let datos = null;
    abiertos.add(s);
    s.on('error', () => {});
    s.write('220 prueba\r\n');
    s.on('data', (trozo) => {
      const texto = trozo.toString();
      if (datos !== null) {
        datos += texto;
        if (datos.endsWith('\r\n.\r\n')) { mensajes.push(datos); datos = null; s.write('250 ok\r\n'); }
      } else if (texto.startsWith('DATA')) { datos = ''; s.write('354 adelante\r\n'); } else if (texto.startsWith('QUIT')) s.end('221 fin\r\n');
      else s.write('250 ok\r\n');
    });
  });
  await new Promise((ok) => { servidor.listen(0, '127.0.0.1', ok); });
  t.after(() => { abiertos.forEach((s) => s.destroy()); servidor.close(); });
  return { puerto: servidor.address().port, mensajes, conexiones: () => abiertos.size };
}
const conEntorno = (t, valores) => {
  const antes = Object.fromEntries(Object.keys(valores).map((v) => [v, process.env[v]]));
  const poner = (e) => Object.entries(e).forEach(([v, x]) => { if (x === undefined) delete process.env[v]; else process.env[v] = x; });
  poner(valores);
  t.after(() => poner(antes));
};
const SIN_CORREO = { SMTP_HOST: undefined, SMTP_USER: undefined, SMTP_SECURE: undefined, SMTP_PORT: undefined, MODO_SIMULACION: undefined };

test('si el servidor de correo no responde, falla enseguida', async (t) => {
  conEntorno(t, { ...SIN_CORREO, SMTP_HOST: '127.0.0.1', SMTP_PORT: '1' });
  const envios = abrirEnvios();
  t.after(() => envios.cerrar());
  await assert.rejects(envios.enviar({ para: 'a@example.com', asunto: 'x', texto: 'x' }), /ECONNREFUSED/);
});

test('el gestor revisa y envía; un cambio a mitad o un doble clic no envían de más', async (t) => {
  conEntorno(t, SIN_CORREO);
  const repos = await nuevosRepos();
  const { proyecto } = await crear(repos);
  const servidor = await new Promise((ok) => { const s = crearApp(repos).listen(0, '127.0.0.1', () => ok(s)); });
  t.after(() => servidor.close());
  const base = `http://127.0.0.1:${servidor.address().port}/api`;
  const galletas = {};
  const pedir = async (ruta, { method = 'GET', cuerpo, como = 'pm' } = {}) => {
    const r = await fetch(base + ruta, { method, headers: { cookie: galletas[como] ?? '', 'content-type': 'application/json' }, body: cuerpo && JSON.stringify(cuerpo) });
    return { estado: r.status, json: await r.json().catch(() => null), galleta: r.headers.get('set-cookie') };
  };
  for (const quien of ['admin', 'pm', 'otra']) {
    await guardarUsuario(repos, { email: `${quien}@example.com`, clave: 'clave de prueba' });
    galletas[quien] = (await pedir('/sesion', { method: 'POST', cuerpo: { email: `${quien}@example.com`, clave: 'clave de prueba' } })).galleta.split(';')[0];
  }
  const ruta = `/proyectos/${proyecto.id}/correos`;
  assert.ok([403, 404].includes((await pedir(ruta, { como: 'otra' })).estado));
  const ajeno = await pedir(`/proyectos/${proyecto.id}`, { como: 'otra' });
  assert.ok(!JSON.stringify(ajeno.json).includes('p0@example.com'), 'los correos del equipo solo los ve quien gestiona');

  const { json } = await pedir(`${ruta}?tipo=tareas`);
  const lista = conTareas(json.destinatarios);
  assert.ok(lista.length >= 2 && !json.correo && !('mensaje' in lista[0]));
  const cuerpo = { tipo: 'tareas', envio: randomUUID(), nota: 'Empezamos', destinatarios: lista.map(({ clave, revision }) => ({ clave, revision })) };
  const enviar = (extra) => pedir(ruta, { method: 'POST', cuerpo: { ...cuerpo, ...extra } });
  assert.equal((await enviar()).estado, 409, 'sin correo configurado');

  const smtp = await servidorCorreo(t);
  Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.puerto) });
  process.env.MODO_SIMULACION = 'true';
  assert.match((await enviar()).json.error, /simulación/);
  delete process.env.MODO_SIMULACION;
  assert.equal((await enviar({ destinatarios: [...cuerpo.destinatarios.slice(1), { ...cuerpo.destinatarios[0], revision: 'vieja' }] })).estado, 409);
  assert.equal(smtp.mensajes.length, 0);

  const respuestas = await Promise.all([enviar(), enviar()]);
  assert.equal(respuestas.reduce((n, r) => n + r.json.enviados, 0), lista.length);
  assert.equal(smtp.mensajes.length, lista.length);
  assert.ok(smtp.conexiones() <= 2, 'una conexión por envío, no por correo');
  assert.match(smtp.mensajes[0], /^Reply-To: pm@example\.com/m);
  assert.ok((await pedir(ruta)).json.destinatarios.filter((d) => d.ultimo).every((d) => d.ultimo.estado === 'ENVIADO'));
});
