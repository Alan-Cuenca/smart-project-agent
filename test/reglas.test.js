import test from 'node:test';
import assert from 'node:assert/strict';
import { AjustesSchema } from '../src/core/ajustes.js';
import { interpretarPropuesta } from '../src/core/acciones.js';
import { alertasDelCodigo } from '../src/core/alertas.js';
import { analizarCodigo } from '../src/core/discrepancias.js';
import { aDia, enZona, finDe, instanteEn } from '../src/core/fechas.js';
import { TIPOS_ACCION } from '../src/core/modelo.js';
import { construirSnapshot } from '../src/core/snapshot.js';
import { aTexto, contextoPara, reglasDelProyecto } from '../src/agents/contexto.js';
import { evaluarAprobacion } from '../src/agents/simulados.js';

const ZONA = 'America/Guayaquil'; // UTC-5, sin horario de verano.
const AHORA = new Date('2026-06-15T17:00:00Z');
const en = (dias) => new Date(AHORA.getTime() + dias * 86400000).toISOString();
const PERSONAS = [{ id: 'p1', nombre: 'Ana', usuario: 'AnaDev' }, { id: 'p2', nombre: 'Rita', usuario: 'rita' }];

const crear = (tareas, ajustes = {}, columnas = [{ id: 'c1', nombre: 'Por hacer' }, { id: 'c2', nombre: 'Hecho' }], ahora = AHORA) =>
  construirSnapshot({
    tablero: { id: 'b', nombre: 'T' }, columnas, personas: PERSONAS,
    tareas: tareas.map((t, i) => ({ id: `t${i + 1}`, nombre: `Tarea ${i + 1}`, columnaId: 'c1', responsablesIds: ['p1'], ...t })),
  }, {}, ahora, AjustesSchema.parse({ zona: ZONA, ...ajustes }));
const codigos = ({ alertas }) => alertas.map((a) => `${a.severidad} ${a.codigo}`);

test('las fechas se cuentan en la zona del proyecto, también con horario de verano', () => {
  assert.equal(aDia('2026-06-16T03:00:00Z', ZONA), '2026-06-15');
  assert.equal(aDia('2026-06-16T03:00:00Z', 'Europe/Madrid'), '2026-06-16');
  assert.equal(instanteEn('2026-06-15', '23:59', ZONA).toISOString(), '2026-06-16T04:59:00.000Z');
  // El 29 de marzo de 2026 dura 23 horas en Madrid; el 25 de octubre, 25.
  const horas = (dia) => (finDe(dia, 'Europe/Madrid') - instanteEn(dia, '00:00', 'Europe/Madrid')) / 3600000;
  assert.deepEqual([horas('2026-03-28'), horas('2026-03-29'), horas('2026-10-25')], [24, 23, 25]);
});

test('rechaza ajustes no válidos', () => {
  for (const malo of [{ zona: 'Marte/Olimpo' }, { entrega: '31/12/2026' }, { alertas: { horasAviso: 0 } }, { alertas: { desactivadas: ['X'] } }]) {
    assert.equal(AjustesSchema.safeParse(malo).success, false, JSON.stringify(malo));
  }
});

test('sin configuración no aparecen alertas que dependen de ella', () => {
  assert.deepEqual(codigos(crear([{ fechaLimite: en(30) }])), []);
});

test('alerta de lo vencido, lo próximo, lo que no tiene responsable y lo que supera la entrega', () => {
  const s = crear([
    { fechaLimite: en(-1) }, { fechaLimite: en(1) }, { responsablesIds: [] }, { fechaLimite: en(30) },
    { columnaId: 'c2', fechaLimite: en(-5), responsablesIds: [] }, // Terminada: no cuenta para nada.
  ], { entrega: '2026-06-30' });
  assert.deepEqual(codigos(s), ['ALTA TAREAS_VENCIDAS', 'ALTA FUERA_DE_PLAZO', 'MEDIA VENCEN_PRONTO', 'MEDIA SIN_RESPONSABLE']);
  assert.deepEqual(s.alertas.map((a) => a.tareasIds), [['t1'], ['t4'], ['t2'], ['t3']]);
  assert.equal(s.entrega.diasRestantes, 15);
});

test('una tarea que vence el mismo día de la entrega está dentro del plazo', () => {
  const s = crear([
    { fechaLimite: instanteEn('2026-06-30', '23:59', ZONA).toISOString() },
    { fechaLimite: instanteEn('2026-07-01', '00:00', ZONA).toISOString() },
  ], { entrega: '2026-06-30' });
  assert.deepEqual(s.tareas.map((t) => t.fueraDePlazo), [false, true]);
});

test('la entrega vencida es crítica solo si queda trabajo', () => {
  const ajustes = { entrega: '2026-06-14' };
  assert.deepEqual(codigos(crear([{}], ajustes)), ['CRITICA ENTREGA_VENCIDA']);
  assert.deepEqual(codigos(crear([{ columnaId: 'c2' }], ajustes)), []);
  // El propio día de la entrega aún se está a tiempo, aunque en UTC ya sea el siguiente.
  assert.deepEqual(codigos(crear([{}], { entrega: '2026-06-15' }, undefined, new Date('2026-06-16T03:00:00Z'))), []);
});

test('reconoce al equipo por ID o usuario, sin distinguir mayúsculas', () => {
  const s = crear([{ responsablesIds: ['p1', 'p2'] }], { equipo: { '@anadev': { rol: 'Backend' }, p2: { rol: 'Tutora', asignable: false } } });
  assert.deepEqual(s.personas.map((p) => [p.rol, p.asignable]), [['Backend', true], ['Tutora', false]]);
  assert.deepEqual(codigos(s), ['MEDIA REVISOR_ASIGNADO']);
  assert.deepEqual(codigos(crear([{}], { equipo: { p1: { rol: 'Backend' } } })), ['INFO MIEMBRO_SIN_CONFIGURAR']);
});

test('cada alerta se puede desactivar y ajustar', () => {
  assert.deepEqual(codigos(crear([{ responsablesIds: [], fechaLimite: en(-1) }], { alertas: { desactivadas: ['SIN_RESPONSABLE'] } })), ['ALTA TAREAS_VENCIDAS']);
  assert.deepEqual(codigos(crear([{ fechaLimite: en(3) }], { alertas: { horasAviso: 96 } })), ['MEDIA VENCEN_PRONTO']);
});

test('ninguna propuesta supera la entrega ni asigna a quien no recibe tareas', () => {
  const equipo = { p2: { asignable: false } };
  const probar = (s, p) => interpretarPropuesta({ taskId: 't1', ...p }, s, TIPOS_ACCION, AHORA);
  const fecha = (dueDate) => ({ actionType: 'CAMBIAR_FECHA', dueDate });
  const s = crear([{ fechaLimite: en(-1) }], { entrega: '2026-06-30', equipo });
  assert.equal(probar(s, fecha('2026-06-30')).accion.fechaLimite, '2026-07-01T04:59:00.000Z');
  assert.match(probar(s, fecha('2026-07-01')).motivo, /posterior a la entrega/);
  assert.match(probar(s, { actionType: 'REASIGNAR', assigneeIds: ['p2'] }).motivo, /Rita no recibe tareas/);
  assert.match(probar(crear([{}], { entrega: '2026-06-14' }), fecha('2026-06-20')).motivo, /ya pasó/);
});

test('las propuestas simuladas también cumplen las reglas', async () => {
  const s = crear([{ fechaLimite: en(-1) }, { responsablesIds: [] }], { entrega: '2026-06-17', equipo: { p2: { asignable: false } } });
  const { actionItems } = await evaluarAprobacion({ auditSummary: '' }, s);
  assert.deepEqual(actionItems.map((i) => i.assigneeIds ?? aDia(i.dueDate, ZONA)), ['2026-06-17', ['p1']]);
  for (const i of actionItems) assert.ok(interpretarPropuesta(i, s, TIPOS_ACCION, AHORA).accion, i.taskId);
});

const commit = (dias, extra = {}) => ({ sha: String(Math.random()), mensaje: 'fix: x', autor: 'ana', fecha: en(-dias), rama: 'main', url: null, ...extra });
const actividad = (extra) => ({
  repositorio: { nombre: 'r', ramaPrincipal: 'main' }, commits: [commit(0)], prs: [], issuesAbiertas: [], ci: { fallidos: [] }, avisos: [], ...extra,
});
const delCodigo = (s, extra, ajustes = {}) => codigos({ alertas: alertasDelCodigo(s, actividad(extra), AjustesSchema.parse(ajustes), AHORA) });

test('alerta del CI fallido, la inactividad y la concentración de commits', () => {
  const s = crear([{}]);
  assert.deepEqual(delCodigo(s, {}), []);
  assert.deepEqual(delCodigo(s, { ci: { fallidos: [{ nombre: 'Pruebas' }] } }), ['ALTA CI_FALLIDO']);
  assert.deepEqual(delCodigo(s, { ci: null }), []);
  assert.deepEqual(delCodigo(s, { commits: [commit(3)] }), ['MEDIA REPOSITORIO_INACTIVO']);
  assert.deepEqual(delCodigo(s, { commits: [commit(3)] }, { alertas: { diasInactividad: 5 } }), []);
  assert.deepEqual(delCodigo(s, { commits: [] }), ['MEDIA REPOSITORIO_INACTIVO']);
  assert.deepEqual(delCodigo(s, { commits: [], commitsLegibles: false }), []);
  assert.deepEqual(delCodigo(crear([{ columnaId: 'c2' }]), { commits: [] }), [], 'proyecto terminado');
  const con = (suyos, otros) => ({ commits: [...Array.from({ length: suyos }, () => commit(0)), ...Array.from({ length: otros }, () => commit(0, { autor: 'luis' }))] });
  assert.deepEqual(delCodigo(s, con(7, 3)), ['INFO CONCENTRACION_DE_COMMITS']);
  assert.deepEqual(delCodigo(s, con(6, 4)), []);
  assert.deepEqual(delCodigo(s, con(9, 0)), []);
});

test('alerta de funciones nuevas cuando la fase actual es de pruebas', () => {
  const fases = [{ id: 'f1', nombre: 'Fase 1: Diseño' }, { id: 'f2', nombre: 'Fase 2: Validación y pruebas' }];
  const tareas = [{ columnaId: 'f1', completadaEnOrigen: true }, { columnaId: 'f2', fechaInicio: en(-5), fechaLimite: en(5) }];
  const s = crear(tareas, {}, fases);
  assert.deepEqual(s.metricas.faseActual, { id: 'f2', nombre: fases[1].nombre });
  const nueva = { mensaje: 'feat(web)!: algo' };
  assert.deepEqual(delCodigo(s, { commits: [commit(1, nueva)] }), ['MEDIA FUNCIONALIDADES_EN_FASE_DE_PRUEBAS']);
  assert.deepEqual(delCodigo(s, { commits: [commit(1), commit(7, nueva), commit(1, { mensaje: 'feature nueva' })] }), []);
  // Con la fase de diseño abierta todavía es normal añadir funciones.
  assert.deepEqual(delCodigo(crear([{ columnaId: 'f1' }, tareas[1]], {}, fases), { commits: [commit(1, nueva)] }), []);
});

test('atribuye los commits por usuario o correo, sin enviar los correos a la IA', () => {
  const ajustes = AjustesSchema.parse({ equipo: { p1: { git: ['Ana@Correo.example', 'ana-gh'] } } });
  const s = crear([{}], ajustes);
  const codigo = analizarCodigo(s, actividad({
    commits: [commit(0, { autor: 'otra', correo: 'ana@correo.example' }), commit(0, { autor: 'ana-gh' }), commit(0, { autor: 'luis', correo: 'luis@correo.example' })],
  }), ajustes, AHORA);
  assert.deepEqual(codigo.personas.map((p) => [p.nombre, p.commits]), [['Ana', 2], ['luis', 1]]);
  assert.doesNotMatch(JSON.stringify(contextoPara({ ...s, codigo })), /correo\.example/i);
});

test('los agentes conocen la entrega y las reglas del equipo', () => {
  assert.match(reglasDelProyecto(crear([{}], { entrega: '2026-06-30' })).join(), /2026-06-30: ninguna fecha/);
  assert.match(reglasDelProyecto(crear([{}], { entrega: '2026-06-01' })).join(), /no propongas cambios de fecha/);
  assert.match(JSON.stringify(contextoPara(crear([{}], { equipo: { p1: { rol: 'Backend' } } }))), /"rol":"Backend"/);
});

test('los agentes leen las fechas en la hora del proyecto, no en UTC', () => {
  assert.equal(enZona('2026-12-28T00:00:00.000Z', ZONA), '2026-12-27T19:00:00-05:00');
  assert.equal(enZona('2026-07-01T00:00:00Z', 'Europe/Madrid'), '2026-07-01T02:00:00+02:00');
  assert.equal(enZona('2026-07-01T00:00:00Z', 'Asia/Kolkata'), '2026-07-01T05:30:00+05:30');
  assert.equal(aTexto({ a: '2026-12-28T00:00:00Z', dia: '2026-12-28', n: [null, 'Entrega 2026-12-28T00:00:00Z'] }, ZONA),
    '{"a":"2026-12-27T19:00:00-05:00","dia":"2026-12-28","n":[null,"Entrega 2026-12-28T00:00:00Z"]}');
});
