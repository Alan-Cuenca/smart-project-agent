import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { reiniciarDemo } from '../src/connectors/demo.js';
import { crearLimiteIA } from '../src/rutas/api.js';
import { crearApp } from '../src/app.js';
import { auditarProyecto } from '../src/workflows/index.js';
import { ejecutarPendientes } from '../src/workflows/programadas.js';
import { guardarUsuario, leerOculto } from '../usuario.js';
import { nuevosRepos } from './base.js';

console.log = () => {};
const CLAVE = 'clave de prueba';
const repos = await nuevosRepos();
const auditadas = [];
let servidor;
let base;
const galletas = {};
const carpetaWeb = fs.mkdtempSync(path.join(os.tmpdir(), 'web-'));

const pedir = async (ruta, { method = 'GET', cuerpo, como, cabeceras = {} } = {}) => {
  const headers = { ...cabeceras };
  if (como) headers.cookie = galletas[como];
  let body;
  if (cuerpo !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(cuerpo); }
  const r = await fetch(base + ruta, { method, headers, body, redirect: 'manual' });
  const texto = await r.text();
  return {
    estado: r.status,
    texto,
    cabeceras: r.headers,
    galleta: r.headers.get('set-cookie'),
    json: r.headers.get('content-type')?.includes('json') ? JSON.parse(texto) : null,
  };
};
const entrar = (email, clave = CLAVE) => pedir('/api/sesion', { method: 'POST', cuerpo: { email, clave } });
const decidir = (accion, como, cuerpo, cabeceras) =>
  pedir(`/api/acciones/${accion.id}/decision`, { method: 'POST', como, cuerpo, cabeceras });
const aprobar = (accion, como) => decidir(accion, como, { decision: 'aprobar', cambio: accion.cambio });

test.before(async () => {
  fs.mkdirSync(path.join(carpetaWeb, 'assets'));
  fs.writeFileSync(path.join(carpetaWeb, 'index.html'), '<div id="raiz"></div>');
  fs.writeFileSync(path.join(carpetaWeb, 'assets', 'a.js'), '1');
  const app = crearApp(repos, { carpetaWeb, auditar: async (_, proyecto) => { auditadas.push(proyecto.id); } });
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${servidor.address().port}`;
  for (const quien of ['admin', 'pm', 'otra']) {
    await guardarUsuario(repos, { email: `${quien}@example.com`, clave: CLAVE });
    galletas[quien] = (await entrar(`${quien}@example.com`)).galleta.split(';')[0];
  }
});
test.after(() => { servidor.close(); fs.rmSync(carpetaWeb, { recursive: true }); });

const proyectoDemo = () => repos.proyectos.crear({
  nombre: 'P', emailGestor: 'pm@example.com', fuente: { tipo: 'demo', config: {} },
});
const propuestas = async () => {
  reiniciarDemo();
  return (await auditarProyecto(repos, await proyectoDemo())).acciones;
};

test('solo el primer usuario es administrador automáticamente', async () => {
  const usuarios = await Promise.all(['admin', 'pm'].map((u) => repos.usuarios.porEmail(`${u}@example.com`)));
  assert.deepEqual(usuarios.map((u) => u.esAdmin), [true, false]);
  assert.doesNotMatch(usuarios[1].clave, new RegExp(CLAVE));
});

test('sin sesión no se accede a los datos', async () => {
  const [accion] = await propuestas();
  for (const ruta of ['/api/proyectos', '/api/acciones', `/api/acciones/${accion.id}`, '/api/conectores']) {
    assert.equal((await pedir(ruta)).estado, 401, ruta);
  }
  assert.equal((await aprobar(accion)).estado, 401);
  assert.equal((await repos.acciones.obtener(accion.id)).estado, 'PENDIENTE');
  assert.deepEqual((await pedir('/api/sesion')).json, { usuario: null, sinUsuarios: false });
});

test('inicio y cierre de sesión', async () => {
  const bien = await entrar('PM@example.com');
  assert.deepEqual(bien.json, { usuario: { email: 'pm@example.com', esAdmin: false } });
  assert.match(bien.galleta, /HttpOnly/);
  assert.match(bien.galleta, /SameSite=Lax/);

  const cabeceras = { cookie: bien.galleta.split(';')[0] };
  assert.equal((await pedir('/api/sesion', { cabeceras })).json.usuario.email, 'pm@example.com');
  assert.equal((await pedir('/api/sesion', { method: 'DELETE', cabeceras })).estado, 204);
  assert.equal((await pedir('/api/proyectos', { cabeceras })).estado, 401);
});

test('cambiar la contraseña cierra las sesiones abiertas', async () => {
  await guardarUsuario(repos, { email: 'temporal@example.com', clave: CLAVE });
  const cookie = (await entrar('temporal@example.com')).galleta.split(';')[0];
  await guardarUsuario(repos, { email: 'temporal@example.com', clave: 'otra clave nueva' });
  assert.equal((await pedir('/api/proyectos', { cabeceras: { cookie } })).estado, 401);
  assert.equal((await entrar('temporal@example.com')).estado, 401);
  await assert.rejects(guardarUsuario(repos, { email: 'x@example.com', clave: 'corta' }), /entre 10/);
});

test('bloquea la cuenta tras cinco intentos fallidos, también simultáneos', async () => {
  const intentos = await Promise.all(Array.from({ length: 7 }, () => entrar('victima@example.com', 'incorrecta')));
  assert.equal(intentos.filter((r) => /Demasiados intentos/.test(r.texto)).length, 2);
});

test('rechaza escrituras enviadas desde otro sitio', async () => {
  const [accion] = await propuestas();
  const enviar = (cabeceras) => decidir(accion, 'pm', { decision: 'rechazar' }, cabeceras);
  assert.equal((await enviar({ origin: 'https://malo.com' })).estado, 403);
  assert.equal((await enviar({ origin: 'null' })).estado, 403);
  assert.equal((await enviar({ 'sec-fetch-site': 'cross-site' })).estado, 403);
  assert.equal((await repos.acciones.obtener(accion.id)).estado, 'PENDIENTE');
  assert.equal((await enviar({ origin: base })).estado, 200);
});

test('abrir la propuesta no decide; aprobar la aplica una vez', async () => {
  const [accion] = await propuestas();
  const vista = await pedir(`/api/acciones/${accion.id}`, { como: 'pm' });
  assert.equal(vista.json.puedeDecidir, true);
  assert.equal(vista.json.opciones.personas.length, 3);
  assert.equal((await repos.acciones.obtener(accion.id)).estado, 'PENDIENTE');

  assert.equal((await decidir(accion, 'pm', { decision: 'x' })).estado, 400);
  assert.equal((await aprobar(accion, 'pm')).json.estado, 'APLICADA');
  const otra = await decidir(accion, 'pm', { decision: 'rechazar' });
  assert.deepEqual([otra.estado, otra.json.estado], [409, 'APLICADA']);
});

test('el gestor puede ajustar una propuesta y nadie aprueba a ciegas la versión anterior', async () => {
  const accion = (await propuestas()).find((a) => a.accion.tipo === 'REASIGNAR');
  const ruta = `/api/acciones/${accion.id}`;
  const ajustar = (como, cuerpo) => pedir(ruta, { method: 'PUT', como, cuerpo });

  assert.equal((await ajustar('otra', { responsablesIds: ['p2'] })).estado, 403);
  assert.equal((await ajustar('pm', { responsablesIds: [] })).estado, 400);
  assert.equal((await ajustar('pm', { responsablesIds: ['inventada'] })).estado, 400);
  assert.equal((await ajustar('pm', { fechaLimite: '2030-01-01' })).estado, 400);

  const ajustada = await ajustar('pm', { responsablesIds: ['p2'], tipo: 'COMENTAR', tareaId: 't1' });
  assert.deepEqual(ajustada.json.accion, { tipo: 'REASIGNAR', tareaId: accion.accion.tareaId, responsablesIds: ['p2'] });
  assert.equal(ajustada.json.cambio, 'Responsables: Persona B');
  assert.equal(ajustada.json.historial.at(-1).evento, 'EDITADA');

  assert.equal(ajustada.json.historial[0].detalle, accion.cambio, 'conserva lo que propuso el agente');

  const aCiegas = await aprobar(accion, 'pm');
  assert.deepEqual([aCiegas.estado, aCiegas.json.estado], [409, 'PENDIENTE']);
  assert.equal((await aprobar(ajustada.json, 'pm')).json.estado, 'APLICADA');
  assert.equal((await ajustar('pm', { responsablesIds: ['p1'] })).estado, 409);
});

test('quien no gestiona el proyecto puede ver, pero no cambiar nada', async () => {
  const [accion] = await propuestas();
  assert.equal((await pedir(`/api/acciones/${accion.id}`, { como: 'otra' })).json.puedeDecidir, false);
  assert.equal((await aprobar(accion, 'otra')).estado, 403);
  const ruta = `/api/proyectos/${accion.proyectoId}`;
  assert.equal((await pedir(`${ruta}/auditorias`, { como: 'otra', method: 'POST' })).estado, 403);
  assert.equal((await pedir(`${ruta}/estados`, { como: 'otra', method: 'PUT', cuerpo: {} })).estado, 403);
  // Conectar tableros y cambiar el gestor queda para administradores, ni siquiera para el gestor.
  for (const [method, r] of [['POST', '/api/proyectos'], ['PUT', ruta], ['GET', '/api/conectores'],
    ['GET', '/api/conectores/trello/tableros'], ['POST', '/api/conexiones/probar']]) {
    assert.equal((await pedir(r, { como: 'pm', method, cuerpo: method === 'GET' ? undefined : {} })).estado, 403, r);
  }
  assert.equal((await repos.acciones.obtener(accion.id)).estado, 'PENDIENTE');
});

test('conectar, configurar y auditar un proyecto', async () => {
  reiniciarDemo();
  const admin = (method, ruta, cuerpo) => pedir(ruta, { como: 'admin', method, cuerpo });
  const cantidad = (await repos.proyectos.listar()).length;
  const prueba = await admin('POST', '/api/conexiones/probar', { tipo: 'demo' });
  assert.deepEqual([prueba.json.columnas.length, prueba.json.metricas.total], [4, 6]);
  assert.equal((await repos.proyectos.listar()).length, cantidad, 'probar no guarda nada');

  const creado = await admin('POST', '/api/proyectos', { nombre: 'Q', emailGestor: 'pm@example.com', fuente: { tipo: 'demo' } });
  assert.equal(creado.estado, 201);
  assert.equal(creado.json.ultimaAuditoria, null);
  const ruta = `/api/proyectos/${creado.json.id}`;
  const completadas = async () => (await admin('GET', `${ruta}/snapshot`)).json.metricas.completadas;
  assert.equal(await completadas(), 1);
  const estados = (cuerpo) => pedir(`${ruta}/estados`, { como: 'pm', method: 'PUT', cuerpo });
  assert.equal((await estados({ c3: 'hecho' })).estado, 200);
  assert.equal(await completadas(), 2);
  assert.equal((await estados({ c3: 'otro' })).estado, 400);
  assert.equal((await estados({ c3: 'por_tarea', c4: 'por_tarea' })).estado, 200);
  assert.equal(await completadas(), 0);

  const { codigo } = (await admin('GET', `${ruta}/codigo`)).json;
  assert.ok(codigo.discrepancias.some((d) => d.tipo === 'PR_SIN_TAREA' || d.tipo === 'PR_ESTANCADO'));
  assert.equal(codigo.repositorio.nombre, 'demo/tienda');

  const editado = await admin('PUT', ruta, { nombre: 'Q2', emailGestor: 'otra@example.com', repositorioUrl: null, fuente: { tipo: 'trello' } });
  assert.deepEqual([editado.json.nombre, editado.json.emailGestor, editado.json.fuente.tipo], ['Q2', 'otra@example.com', 'demo']);

  auditadas.length = 0;
  assert.equal((await admin('POST', `${ruta}/auditorias`)).estado, 202);
  assert.deepEqual(auditadas, [creado.json.id]);
  const abierta = await repos.auditorias.iniciar(creado.json.id);
  assert.equal((await admin('POST', `${ruta}/auditorias`)).estado, 409);
  assert.equal((await admin('GET', ruta)).json.auditando, true);
  assert.equal(await repos.auditorias.recuperarInterrumpidas(), 0, 'puede ser de otro proceso');
  assert.equal(await repos.auditorias.recuperarInterrumpidas(0), 1);
  assert.equal((await repos.auditorias.obtener(abierta)).estado, 'FALLIDA');

  const { acciones: [accion] } = await auditarProyecto(repos, await repos.proyectos.obtener(creado.json.id));
  const { ultimaAuditoria } = (await admin('GET', ruta)).json;
  assert.ok(ultimaAuditoria.riesgo);
  assert.ok(ultimaAuditoria.discrepancias > 0);
  await decidir(accion, 'admin', { decision: 'rechazar', motivo: 'no' });
  assert.equal((await admin('GET', `${ruta}/historial`)).json.historial[0].detalle, 'no');

  const malo = await admin('POST', '/api/proyectos', { nombre: '', emailGestor: 'x', fuente: { tipo: 'nada' } });
  assert.deepEqual(malo.json.detalles.map((d) => d.campo), ['nombre', 'emailGestor', 'fuente.tipo']);
});

test('sprints e informes: todos los ven, solo el gestor los cambia', async () => {
  reiniciarDemo();
  const ruta = `/api/proyectos/${(await proyectoDemo()).id}`;
  const cuerpo = { nombre: 'S1', inicio: '2026-06-01', fin: '2026-06-14', alcance: { tipo: 'todo' } };
  assert.equal((await pedir(`${ruta}/sprints`, { como: 'otra', method: 'POST', cuerpo })).estado, 403);
  assert.equal((await pedir(`${ruta}/sprints`, { como: 'pm', method: 'POST', cuerpo: { ...cuerpo, fin: '2026-01-01' } })).estado, 400);
  const { json: sprint } = await pedir(`${ruta}/sprints`, { como: 'pm', method: 'POST', cuerpo });

  const general = (await pedir(`${ruta}/informe`, { como: 'otra' })).json;
  assert.deepEqual([general.sprint, general.sprints.length, general.informe.completadas], [null, 1, 1]);
  assert.equal((await pedir(`${ruta}/informe?sprint=${sprint.id}`, { como: 'otra' })).json.informe.fin, '2026-06-14');
  assert.equal((await pedir(`${ruta}/informe?sprint=nada`, { como: 'otra' })).estado, 404);

  const deSprint = `${ruta}/sprints/${sprint.id}`;
  assert.equal((await pedir(`${deSprint}/resumen`, { como: 'otra', method: 'POST' })).estado, 403);
  assert.match((await pedir(`${deSprint}/resumen`, { como: 'pm', method: 'POST' })).json.resumen, /0 de 6/, 'lo cerrado después del sprint no cuenta');
  // Un sprint no se alcanza a través de otro proyecto.
  const ajeno = `/api/proyectos/${(await proyectoDemo()).id}/sprints/${sprint.id}`;
  assert.equal((await pedir(ajeno, { como: 'pm', method: 'DELETE' })).estado, 404);
  assert.equal((await pedir(deSprint, { como: 'pm', method: 'PUT', cuerpo: { ...cuerpo, nombre: 'S2' } })).json.nombre, 'S2');
  assert.equal((await pedir(deSprint, { como: 'pm', method: 'DELETE' })).estado, 204);
});

test('las consultas a la IA no se solapan y un fallo externo no parece una sesión caducada', async () => {
  const limite = crearLimiteIA();
  let terminar;
  const primera = limite('u', () => new Promise((ok) => { terminar = ok; }));
  await assert.rejects(limite('u', async () => 1), { estadoHttp: 409 });
  assert.equal(await limite('otro', async () => 1), 1);
  terminar(2);
  assert.equal(await primera, 2);
  await assert.rejects(limite('u', async () => { throw Object.assign(new Error('x'), { status: 401 }); }), { estadoHttp: 502 });
  assert.equal(await limite('u', async () => 3), 3);
});

test('un error imprevisto no muestra detalles internos', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(repos.acciones, 'listarPendientes', async () => { throw new Error('SELECT secreto FROM tabla'); });
  const r = await pedir('/api/acciones', { como: 'pm' });
  assert.deepEqual([r.estado, r.json.error], [500, 'Error interno del servidor.']);
});

test('la conversación es privada y tiene límites', async () => {
  const ruta = `/api/proyectos/${(await proyectoDemo()).id}/conversacion`;
  const preguntar = (como, pregunta) => pedir(ruta, { como, method: 'POST', cuerpo: { pregunta } });
  assert.equal((await pedir(ruta)).estado, 401);
  assert.equal((await preguntar('otra', '  ')).estado, 400);
  assert.match((await preguntar('otra', '¿Qué está retrasado?')).json.respuesta, /retrasadas: 1/);
  assert.equal((await pedir(ruta, { como: 'otra' })).json.mensajes.length, 1);
  assert.equal((await pedir(ruta, { como: 'pm' })).json.mensajes.length, 0);

  let ultima;
  for (let i = 0; i < 20; i++) ultima = await preguntar('otra', 'x');
  assert.equal(ultima.estado, 429);

  assert.equal((await pedir(ruta, { como: 'otra', method: 'DELETE' })).estado, 204);
  assert.equal((await pedir(ruta, { como: 'otra' })).json.mensajes.length, 0);
});

test('sirve la interfaz en cualquier página, con cabeceras seguras', async () => {
  const pagina = await pedir('/propuestas/123');
  assert.deepEqual([pagina.estado, pagina.texto], [200, '<div id="raiz"></div>']);
  assert.match(pagina.cabeceras.get('content-security-policy'), /default-src 'self'/);
  assert.match((await pedir('/assets/a.js')).cabeceras.get('cache-control'), /immutable/);
  assert.equal((await pedir('/assets/no-existe.js')).estado, 404);
  assert.equal((await pedir('/api/no-existe', { como: 'pm' })).estado, 404);
});

test('la contraseña se lee sin mostrarse', async () => {
  const entrada = new PassThrough();
  const salida = new PassThrough();
  const lectura = leerOculto(['A: ', 'B: '], entrada, salida);
  entrada.write('secreto uno\r');
  await new Promise(setImmediate);
  entrada.write('secreto dos\r');
  assert.deepEqual(await lectura, ['secreto uno', 'secreto dos']);
  assert.equal(salida.read().toString(), 'A: \nB: \n');
});

test('el gestor configura plazo, equipo y alertas, y se aplican a las propuestas ya creadas', async () => {
  const [accion] = (await propuestas()).filter((a) => a.accion.tipo === 'REASIGNAR');
  const { proyectoId } = await repos.acciones.obtener(accion.id);
  const ruta = `/api/proyectos/${proyectoId}/ajustes`;
  const [asignada] = accion.accion.responsablesIds;
  const ajustes = {
    entrega: '2099-12-31', zona: 'America/Guayaquil',
    equipo: { [asignada]: { rol: 'Tutoría', asignable: false } }, alertas: { desactivadas: ['CI_FALLIDO'] },
  };
  assert.equal((await pedir(ruta, { method: 'PUT', como: 'otra', cuerpo: ajustes })).estado, 403);
  assert.equal((await pedir(ruta, { method: 'PUT', como: 'pm', cuerpo: { zona: 'No/Existe' } })).estado, 400);

  const guardado = await pedir(ruta, { method: 'PUT', como: 'pm', cuerpo: ajustes });
  assert.equal(guardado.estado, 200);
  assert.deepEqual([guardado.json.ajustes.entrega, guardado.json.ajustes.alertas.horasAviso], ['2099-12-31', 48]);
  const { json } = await pedir(`/api/proyectos/${proyectoId}/snapshot`, { como: 'pm' });
  assert.equal(json.entrega.dia, '2099-12-31');
  assert.equal(json.personas.find((p) => p.id === asignada).rol, 'Tutoría');
  const { codigo } = (await pedir(`/api/proyectos/${proyectoId}/codigo`, { como: 'pm' })).json;
  assert.ok(!codigo?.alertas.some((a) => a.codigo === 'CI_FALLIDO'));

  // La propuesta es anterior al cambio, pero manda la configuración actual.
  const detalle = await pedir(`/api/acciones/${accion.id}`, { como: 'pm' });
  assert.equal(detalle.json.opciones.personas.find((p) => p.id === asignada).asignable, false);
  const edicion = await pedir(`/api/acciones/${accion.id}`, { method: 'PUT', como: 'pm', cuerpo: { responsablesIds: [asignada] } });
  assert.equal(edicion.estado, 400);
  assert.match((await aprobar(accion, 'pm')).json.detalle, /no recibe tareas/);
});

test('la simulación se activa por proyecto, se muestra y no se apaga por omisión', async () => {
  const [accion] = await propuestas();
  const { proyectoId } = await repos.acciones.obtener(accion.id);
  const guardar = (cuerpo) => pedir(`/api/proyectos/${proyectoId}/ajustes`, { method: 'PUT', como: 'pm', cuerpo });
  assert.deepEqual((await guardar({ simulacion: true })).json.simulacion, { activa: true, global: false });
  assert.equal((await guardar({ entrega: '2099-12-31' })).json.simulacion.activa, true);
  assert.equal((await pedir(`/api/acciones/${accion.id}`, { como: 'pm' })).json.simulacion, true);
  assert.equal((await guardar({ simulacion: false })).json.simulacion.activa, false);
  // Se aprobó viendo «simulación», aunque ya no esté activa.
  const r = await decidir(accion, 'pm', { decision: 'aprobar', cambio: accion.cambio, simulacion: true });
  assert.deepEqual([r.estado, r.json.estado], [200, 'SIMULADA']);
});

test('el horario se configura por proyecto y se ve el resultado de cada tarea', async () => {
  const proyecto = await proyectoDemo();
  const ruta = `/api/proyectos/${proyecto.id}`;
  const programacion = { diaria: { hora: '00:00', dias: [0, 1, 2, 3, 4, 5, 6] }, semanal: { activa: false } };
  const r = await pedir(`${ruta}/ajustes`, { method: 'PUT', como: 'pm', cuerpo: { programacion } });
  assert.deepEqual([r.estado, r.json.ajustes.programacion.diaria.hora, r.json.ajustes.programacion.semanal.activa], [200, '00:00', false]);
  // La hora de hoy ya había pasado al guardarla.
  let auditada = false;
  await ejecutarPendientes(repos, { auditar: async (_, p) => { if (p.id === proyecto.id) auditada = true; return {}; }, enviarInforme: async () => {} });
  assert.equal(auditada, false);
  assert.deepEqual((await pedir(ruta, { como: 'pm' })).json.tareas.ultimas, []);
  await repos.tareas.reservar(proyecto.id, 'semanal', '2026-01-02');
  await repos.tareas.terminar(proyecto.id, 'semanal', '2026-01-02', { estado: 'FALLIDA', detalle: 'x' });
  assert.deepEqual((await pedir(ruta, { como: 'pm' })).json.tareas.ultimas.map((t) => [t.tarea, t.estado, t.detalle]), [['semanal', 'FALLIDA', 'x']]);
});

test('detrás de un proxy, el límite de intentos es de cada visitante', async (t) => {
  process.env.CABECERA_IP = 'x-ip-real';
  t.after(() => { delete process.env.CABECERA_IP; });
  const probar = async (ip) => (await pedir('/api/sesion', {
    method: 'POST', cabeceras: { 'x-ip-real': ip }, cuerpo: { email: 'pm@example.com', clave: 'incorrecta' },
  })).texto;
  for (let i = 0; i < 5; i++) await probar('203.0.113.1');
  assert.match(await probar('203.0.113.1'), /Demasiados intentos/);
  assert.doesNotMatch(await probar('203.0.113.2'), /Demasiados intentos/);
});

test('con dirección pública https, la sesión solo viaja cifrada', async (t) => {
  const antes = process.env.APP_BASE_URL;
  t.after(() => { if (antes === undefined) delete process.env.APP_BASE_URL; else process.env.APP_BASE_URL = antes; });
  process.env.APP_BASE_URL = 'https://ejemplo.test';
  const r = await entrar('pm@example.com');
  assert.match(r.galleta, /Secure/);
  assert.match(r.cabeceras.get('strict-transport-security'), /max-age/);
  delete process.env.APP_BASE_URL;
  assert.equal((await pedir('/health')).cabeceras.get('strict-transport-security'), null);
});
