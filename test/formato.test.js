import test from 'node:test';
import assert from 'node:assert/strict';
import { aCampoFecha, diasHasta, tareasConAtencion } from '../web/src/formato.js';

const AHORA = new Date(2026, 5, 15, 12);
const dia = (n, hora = 23) => new Date(2026, 5, 15 + n, hora).toISOString();

test('los días se cuentan por calendario, no por horas', () => {
  assert.equal(diasHasta(dia(1, 0), AHORA), 1);
  assert.equal(diasHasta(dia(0), AHORA), 0);
  assert.equal(diasHasta(dia(-1), AHORA), -1);
  assert.equal(aCampoFecha(new Date(2026, 0, 5, 23, 59).toISOString()), '2026-01-05');
});

test('reúne las tareas que requieren atención, de más a menos urgente', () => {
  const t = (id, extra) => ({ id, estado: 'en_curso', retrasada: false, fechaLimite: null, responsables: [{}], ...extra });
  const filas = tareasConAtencion([
    t('sin-nadie', { responsables: [] }),
    t('sin-nadie-2', { responsables: [] }),
    t('lejana', { fechaLimite: dia(20) }),
    t('proxima', { fechaLimite: dia(1) }),
    t('hecha', { estado: 'hecho', fechaLimite: dia(-9), responsables: [] }),
    t('vencida', { fechaLimite: dia(-3), retrasada: true, responsables: [] }),
    t('hoy', { fechaLimite: dia(0) }),
  ], AHORA);
  assert.deepEqual(filas.map((f) => [f.tarea.id, f.motivos.map((m) => m.texto).join(', ')]), [
    ['vencida', '3 días de retraso, Sin responsable'],
    ['hoy', 'Vence hoy'],
    ['proxima', 'Vence en 1 día'],
    ['sin-nadie', 'Sin responsable'],
    ['sin-nadie-2', 'Sin responsable'],
  ]);
});
