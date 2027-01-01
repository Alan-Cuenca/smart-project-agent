import { CRITERIOS } from './calificar.js';

const numero = (n) => Math.round(n).toLocaleString('es');
const porcentaje = ({ ok, total }) => `${Math.round((ok / total) * 100)}% (${ok}/${total})`;
const celda = (texto) => texto.replaceAll('|', '\\|').replace(/\s+/g, ' ');

/** Compara las evaluaciones guardadas: una columna por modelo. */
export function crearInforme(evaluaciones) {
  const fila = (titulo, valor) => `| ${titulo} | ${evaluaciones.map(valor).join(' | ')} |`;
  const criterio = (c) => (e) => (e.resumen.criterios[c] ? porcentaje(e.resumen.criterios[c]) : '—');
  return [
    '# Resultados de las evaluaciones', '',
    'Generado con `npm run evaluar -- --guardar`. Los casos y los criterios están en [casos.js](casos.js) y [calificar.js](calificar.js).', '',
    fila('', (e) => e.modelo), `|---|${evaluaciones.map(() => '---').join('|')}|`,
    fila('**Casos superados**', (e) => `**${e.resumen.evaluados ? porcentaje({ ok: e.resumen.superados, total: e.resumen.evaluados }) : '—'}**`),
    ...Object.entries(CRITERIOS).map(([c, titulo]) => fila(titulo, criterio(c))),
    fila('Tokens de entrada y salida', (e) => (e.resumen.consultas ? `${numero(e.resumen.entrada)} / ${numero(e.resumen.salida)}` : 'No usa IA')),
    fila('Coste', (e) => (e.coste === null ? (e.resumen.consultas ? 'Sin precio' : '—') : `${e.coste.toFixed(4)} US$`)),
    fila('Mediana por consulta', (e) => (e.resumen.msPorConsulta === null ? '—' : `${(e.resumen.msPorConsulta / 1000).toFixed(1)} s`)),
    fila('Sin evaluar', (e) => e.resumen.sinEvaluar),
    fila('Fecha y repeticiones', (e) => `${e.fecha.slice(0, 10)}, ${e.repeticiones}`), '',
    'Un caso se supera si cumple todos sus criterios. Son pocos casos: una diferencia pequeña entre dos modelos no significa que uno sea mejor, y un 100% solo dice que no cayó en estos problemas.', '',
    ...evaluaciones.flatMap((e) => {
      const fallos = e.resultados.filter((r) => r.notas?.some((n) => !n.ok));
      return [`## ${e.modelo}`, '', ...(fallos.length === 0 ? ['Sin fallos.'] : [
        '| Caso | Intento | Qué falló |', '|---|---|---|',
        ...fallos.map((r) => `| ${celda(r.titulo)} | ${r.intento} | ${celda(r.notas.filter((n) => !n.ok).map((n) => `${CRITERIOS[n.criterio]}: ${n.detalle}`).join('. '))} |`),
      ]), ''];
    }),
  ].join('\n');
}
