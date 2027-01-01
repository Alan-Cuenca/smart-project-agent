import test from 'node:test';
import assert from 'node:assert/strict';
import { ConectorTrello } from '../src/connectors/trello.js';
import { planDesdePlantilla } from '../src/core/plantillas.js';
import { snapshotDe } from '../src/core/snapshot.js';
import { definirTablero, iniciarTablero } from '../src/workflows/crearTablero.js';
import { nuevaBase, nuevosRepos } from './base.js';
import { trelloFalso } from './trelloFalso.js';
import { crearRepositorios } from '../src/db/index.js';

const plan = planDesdePlantilla('software', {
  nombre: 'Tienda', descripcion: 'Vender', inicio: '2027-01-04', entrega: '2027-03-31',
  equipo: [{ clave: 'ana', nombre: 'Ana', rol: 'Desarrollo' }, { clave: 'luis', nombre: 'Luis' }],
});
plan.tareas[0].responsables = ['ana', 'luis'];
plan.tareas[1].nombre = plan.tareas[0].nombre; // Dos tareas distintas pueden llamarse igual.
const opciones = { tipo: 'trello', usuarios: { ana: 'ana_t' }, zona: 'America/Guayaquil', programar: false };
const gestor = { email: 'g@example.com' };
const aprobado = async (repos) => {
  const { id } = await repos.planes.crear({ plan, emailGestor: gestor.email });
  return repos.planes.aprobar(id, { version: 1, usuario: gestor });
};
const contar = ({ t }) => [t.tableros.length, t.listas.length, t.tarjetas.length];
const COMPLETO = [1, 5, 17];
console.error = () => {};

test('crea el tablero y lo conecta como proyecto', async () => {
  const repos = await nuevosRepos();
  const falso = trelloFalso();
  const registro = await aprobado(repos);
  await (await iniciarTablero(repos, registro, opciones, falso.crear)).fin;
  assert.deepEqual(contar(falso), COMPLETO);
  const [tarjeta] = falso.t.tarjetas;
  assert.deepEqual([tarjeta.start, tarjeta.due], ['2027-01-04T14:00:00.000Z', '2027-01-08T04:59:00.000Z']);
  assert.deepEqual(tarjeta.idMembers, ['m2']);
  assert.match(tarjeta.desc, /Responsables: Ana, Luis\nDuración: 4 días laborables/);
  assert.equal(falso.t.tableros[0].prefs_permissionLevel, 'private');

  const final = await repos.planes.obtener(registro.id);
  const proyecto = await repos.proyectos.obtener(final.proyectoId);
  assert.deepEqual([final.creacionEstado, proyecto.emailGestor, proyecto.ajustes.entrega], ['CREADO', gestor.email, '2027-03-31']);
  assert.equal(proyecto.ajustes.programacion.diaria.activa, false);
  const conector = new ConectorTrello(proyecto.fuente.config, { apiKey: 'k', token: 's', cliente: falso.cliente });
  const snapshot = snapshotDe(proyecto, await conector.obtenerDatos(), new Date('2027-01-01'));
  assert.equal(snapshot.metricas.total, 17);
  assert.equal(snapshot.personas.find((p) => p.usuario === 'ana_t').rol, 'Desarrollo');
  assert.equal(await iniciarTablero(repos, registro, opciones, falso.crear), null);
});

test('un corte en cualquier punto no duplica ni pierde nada', async () => {
  const entero = trelloFalso();
  const definicion = definirTablero({ id: 'p', plan }, opciones);
  await entero.crear('trello', definicion, {}, async () => {});
  for (const modo of ['antes', 'despues']) {
    for (let n = 1; n <= entero.total(); n++) {
      // Falla siempre a partir de la n: el proceso se rinde. Después vuelve la conexión y se reanuda.
      let caido = true;
      const falso = trelloFalso((i) => (caido && i >= n ? (i === n ? modo : 'antes') : null));
      let guardado = {};
      const guardar = async (a) => { guardado = structuredClone(a); };
      await assert.rejects(falso.crear('trello', definicion, guardado, guardar));
      caido = false;
      await falso.crear('trello', definicion, guardado, guardar);
      assert.deepEqual(contar(falso), COMPLETO, `${modo} ${n}`);
      assert.equal(new Set(Object.values(guardado.tareas)).size, 17);
    }
  }
});

test('se recupera solo de un fallo suelto y espera si Trello limita las peticiones', async () => {
  const definicion = definirTablero({ id: 'p', plan }, opciones);
  for (const corte of ['despues', 503, 429]) {
    const falso = trelloFalso((i) => (i === 12 ? corte : null));
    await falso.crear('trello', definicion, {}, async () => {});
    assert.deepEqual(contar(falso), COMPLETO, String(corte));
  }
});

test('un usuario que no existe se avisa antes de crear nada y deja corregir el plan', async () => {
  const repos = await nuevosRepos();
  const falso = trelloFalso();
  const registro = await aprobado(repos);
  await (await iniciarTablero(repos, registro, { ...opciones, usuarios: { ana: 'nadie' } }, falso.crear)).fin;
  const tras = await repos.planes.obtener(registro.id);
  assert.deepEqual([tras.creacionEstado, contar(falso)], ['FALLIDA', [0, 0, 0]]);
  assert.match(tras.creacion.error, /No existe el usuario de Trello «nadie»/);
  assert.equal((await repos.planes.guardar(registro.id, { plan, version: 1 })).version, 2);
});

test('con el tablero a medias el plan no cambia; si se borra en Trello se puede empezar de cero', async () => {
  const repos = await nuevosRepos();
  let caido = true;
  const falso = trelloFalso((i) => (caido && i > 15 ? 'antes' : null));
  const registro = await aprobado(repos);
  await (await iniciarTablero(repos, registro, opciones, falso.crear)).fin;
  assert.equal(await repos.planes.guardar(registro.id, { plan, version: 1 }), null);

  caido = false;
  falso.t.tableros[0].closed = true;
  await (await iniciarTablero(repos, registro, opciones, falso.crear)).fin;
  assert.equal((await repos.planes.obtener(registro.id)).creacion.sinTablero, true);
  await (await iniciarTablero(repos, registro, { ...opciones, desdeCero: true }, falso.crear)).fin;
  assert.equal((await repos.planes.obtener(registro.id)).creacionEstado, 'CREADO');
  assert.equal(falso.t.tableros.length, 2);
});

test('dos peticiones a la vez crean un solo tablero', async () => {
  const repos = await nuevosRepos();
  const falso = trelloFalso();
  const registro = await aprobado(repos);
  const iniciados = await Promise.all([1, 2, 3].map(() => iniciarTablero(repos, registro, opciones, falso.crear)));
  assert.equal(iniciados.filter(Boolean).length, 1);
  assert.equal(await repos.planes.borrar(registro.id), false);
  await Promise.all(iniciados.map((i) => i?.fin));
  assert.deepEqual(contar(falso), COMPLETO);
  assert.equal((await repos.proyectos.listar()).length, 1);
});

test('si el proceso se detuvo, otro toma el relevo y el primero no sigue creando', async () => {
  const db = await nuevaBase();
  const repos = crearRepositorios(db);
  const falso = trelloFalso();
  const registro = await aprobado(repos);
  let soltar;
  const parado = await iniciarTablero(repos, registro, opciones, async (tipo, def, avance, guardar) => {
    await new Promise((ok) => { soltar = ok; });
    return falso.crear(tipo, def, avance, guardar);
  });
  await db.consultar("UPDATE planes SET creacion_en = now() - interval '10 minutes'");
  assert.equal((await repos.planes.obtener(registro.id)).creacionEstado, 'FALLIDA');
  await (await iniciarTablero(repos, registro, opciones, falso.crear)).fin;
  soltar();
  await parado.fin;
  assert.equal((await repos.planes.obtener(registro.id)).creacionEstado, 'CREADO');
  assert.deepEqual(contar(falso), COMPLETO);
});
