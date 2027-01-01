import test from 'node:test';
import assert from 'node:assert/strict';
import { compararPlanes } from '../src/core/cambiosPlan.js';
import { PlanSchema } from '../src/core/plan.js';
import {
  aFormulario, conDatos, crearEscala, describirCambio, desdeFormulario, eliminarTarea, guardarFase, guardarTarea, nuevaClave, problemas,
} from '../web/src/plan.js';

const plan = PlanSchema.parse({
  nombre: 'Tienda', inicio: '2027-01-04', entrega: '2027-01-29',
  equipo: [{ clave: 'ana', nombre: 'Ana', correo: 'ana@example.com' }, { clave: 'luis', nombre: 'Luis' }],
  fases: [{ clave: 'f', nombre: 'Desarrollo' }],
  tareas: [
    { clave: 'a', nombre: 'A', fase: 'f', dias: 2, responsables: ['ana', 'luis'], noAntesDe: '2027-01-06' },
    { clave: 'b', nombre: 'B', fase: 'f', dias: 1, dependeDe: ['a'] },
    { clave: 'c', nombre: 'C', fase: 'f', dias: 1, dependeDe: ['b'] },
  ],
});
const nueva = { nombre: 'Diseño API', descripcion: '', fase: 'f', dias: 1, responsables: [], dependeDe: [], noAntesDe: '' };

test('las claves nuevas salen del nombre y no se repiten', () => {
  assert.equal(nuevaClave('Diseño API', ['diseno-api']), 'diseno-api-2');
  assert.match(nuevaClave('¿?', []), /^[a-z0-9]/);
  const dos = guardarTarea(guardarTarea(plan, nueva), nueva);
  assert.deepEqual(dos.tareas.slice(3).map((t) => t.clave), ['diseno-api', 'diseno-api-2']);
  assert.equal(guardarFase(plan, { nombre: 'x'.repeat(100), dependeDe: ['f'] }).fases.length, 2);
});

test('editar una tarea puede quitar su fecha y eliminarla conserva el orden', () => {
  assert.equal(guardarTarea(plan, { ...plan.tareas[0], noAntesDe: '' }).tareas[0].noAntesDe, null);
  assert.deepEqual(eliminarTarea(plan, 'b').tareas[1].dependeDe, ['a']);
});

test('los errores nombran lo que hay que corregir', () => {
  const mensajes = (hacer) => { try { hacer(); } catch (e) { return problemas(e, plan); } return []; };
  assert.match(mensajes(() => guardarTarea(plan, { ...plan.tareas[0], dependeDe: ['c'] }))[0], /^Las tareas se esperan unas a otras: .*A/);
  const datos = desdeFormulario({ ...aFormulario(plan), entrega: '2020-01-01' });
  assert.deepEqual(mensajes(() => conDatos(plan, datos)), ['Entrega: es anterior al inicio']);
  const conError = desdeFormulario({ ...aFormulario(plan), equipo: [{ ...aFormulario(plan).equipo[0], correo: 'mal' }] });
  assert.deepEqual(mensajes(() => conDatos({ ...plan, tareas: [] }, conError)), ['Persona «Ana», correo: no es un correo válido']);
  assert.throws(() => conDatos(plan, { ...datos, entrega: null, inicio: '0027-01-04' }));
});

test('el formulario conserva los datos y libera las tareas de quien se va', () => {
  assert.deepEqual(conDatos(plan, desdeFormulario(aFormulario(plan))), plan);
  const f = aFormulario(plan);
  const persona = (id) => ({ id, nombre: 'Eva', rol: '', correo: '', dedicacion: 100, asignable: true });
  const nuevo = conDatos(plan, desdeFormulario({ ...f, equipo: [{ ...f.equipo[0], asignable: false }, persona('1'), persona('2')] }));
  assert.deepEqual(nuevo.equipo.map((p) => p.clave), ['ana', 'eva', 'eva-2']);
  assert.deepEqual(nuevo.tareas[0].responsables, []);
});

test('los cambios se leen con nombres y no con claves', () => {
  const nuevo = guardarTarea(plan, { ...plan.tareas[0], dias: 1, responsables: ['luis'], descripcion: 'x' });
  const { titulo, accion, detalles } = describirCambio(compararPlanes(plan, nuevo)[0], plan, nuevo);
  assert.deepEqual([titulo, accion], ['Tarea «A»', 'Cambiada']);
  assert.deepEqual(detalles, ['Descripción actualizada', 'Duración: 2 días → 1 día', 'Responsables: Ana, Luis → Luis']);
});

test('la escala cubre el plazo completo y usa semanas o meses', () => {
  const semanas = crearEscala('2027-01-04', '2027-01-13'); // 10 días
  assert.deepEqual(semanas.barra('2027-01-04', '2027-01-08'), { left: '0%', width: '50%' });
  assert.equal(semanas.final('2027-01-13'), 100);
  assert.deepEqual(semanas.marcas.map((m) => m.dia), ['2027-01-04', '2027-01-11']);
  const meses = crearEscala('2027-01-04', '2029-12-31');
  assert.ok(meses.porMeses && meses.marcas.length <= 12);
});
