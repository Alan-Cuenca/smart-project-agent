import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import dotenv from 'dotenv';
import { costeDe } from './src/agents/consumo.js';
import { conIA, estadoIA, simulados } from './src/agents/index.js';
import { CRITERIOS, resumir } from './evaluaciones/calificar.js';
import { CASOS, evaluar } from './evaluaciones/evaluador.js';
import { crearInforme } from './evaluaciones/informe.js';

/**
 * Mide la calidad de los agentes con proyectos ficticios.
 *   npm run evaluar                          Con la IA configurada en .env
 *   npm run evaluar -- --reglas              Con las reglas fijas de la demostración: gratis, como referencia
 *   npm run evaluar -- --modelo <nombre>     Con otro modelo del mismo proveedor
 *   npm run evaluar -- --caso atraso         Solo un caso; se puede repetir
 *   npm run evaluar -- --repetir 3 --guardar Repite cada caso y guarda el resultado
 *   npm run evaluar -- --minimo 80           Termina con error si supera menos del 80% de los casos
 */
const VARIABLE_MODELO = { Gemini: 'GEMINI_MODEL', Claude: 'ANTHROPIC_MODEL', 'OpenAI o compatible': 'OPENAI_MODEL' };
const RESULTADOS = new URL('./evaluaciones/resultados/', import.meta.url);

const { values: o } = parseArgs({ options: {
  reglas: { type: 'boolean' }, modelo: { type: 'string' }, caso: { type: 'string', multiple: true },
  repetir: { type: 'string', default: '1' }, guardar: { type: 'boolean' }, minimo: { type: 'string' },
} });

try {
  dotenv.config({ quiet: true });
  // Con respaldos no se sabría a qué modelo pertenece la nota.
  process.env.IA_RESPALDOS = 'ninguno';
  const repeticiones = Number(o.repetir);
  if (!Number.isInteger(repeticiones) || repeticiones < 1 || repeticiones > 20) throw new Error('--repetir debe ser un número entre 1 y 20.');
  const casos = o.caso ? CASOS.filter((c) => o.caso.includes(c.id)) : CASOS;
  if (casos.length === 0) throw new Error(`No hay ningún caso con ese nombre. Opciones: ${CASOS.map((c) => c.id).join(', ')}.`);
  if (o.guardar && o.caso) throw new Error('Para guardar el resultado hay que evaluar todos los casos.');

  let modelo = 'reglas fijas';
  if (!o.reglas) {
    let ia = estadoIA();
    if (ia.disponible && o.modelo) {
      process.env[VARIABLE_MODELO[ia.nombre]] = o.modelo;
      ia = estadoIA();
    }
    if (!ia.disponible) throw new Error(ia.motivo);
    ({ modelo } = ia);
  }

  console.log(`Evaluando ${modelo}: ${casos.length} casos${repeticiones > 1 ? `, ${repeticiones} veces` : ''}.\n`);
  const { log, warn } = console;
  console.log = () => {};
  console.warn = () => {};
  const resultados = await evaluar({
    agentes: o.reglas ? simulados : conIA, casos, repeticiones,
    alTerminar: ({ titulo, notas, error }) => {
      const fallos = notas?.filter((n) => !n.ok) ?? [];
      log(`${!notas ? '?' : fallos.length ? '✗' : '✓'} ${titulo}`);
      if (error) log(`    Sin evaluar: ${error}`);
      for (const f of fallos) log(`    ${CRITERIOS[f.criterio]}: ${f.detalle}`);
    },
  });
  Object.assign(console, { log, warn });

  const resumen = resumir(resultados);
  const costes = resultados.flatMap((r) => r.consultas).map((c) => costeDe({ ...c, entrada: c.entrada ?? 0, salida: c.salida ?? 0 }));
  const coste = costes.length === 0 || costes.includes(null) ? null : costes.reduce((a, b) => a + b, 0);
  console.log(`\nCasos superados: ${resumen.superados} de ${resumen.evaluados}${resumen.sinEvaluar ? ` (${resumen.sinEvaluar} sin evaluar)` : ''}`);
  for (const [c, { ok, total }] of Object.entries(resumen.criterios)) console.log(`  ${CRITERIOS[c]}: ${ok}/${total}`);
  if (resumen.consultas) {
    console.log(`${resumen.consultas} consultas, ${resumen.entrada} tokens de entrada y ${resumen.salida} de salida${coste === null ? '' : `, ${coste.toFixed(4)} US$`}.`);
  }

  if (o.guardar) {
    if (resumen.evaluados === 0) throw new Error('No se guarda: no se pudo evaluar ningún caso.');
    // Uno por modelo: el historial ya lo lleva Git.
    await mkdir(RESULTADOS, { recursive: true });
    const archivo = `${modelo.replace(/[^\w.-]+/g, '-')}.json`;
    await writeFile(new URL(archivo, RESULTADOS), `${JSON.stringify({ modelo, fecha: new Date().toISOString(), repeticiones, coste, resumen, resultados }, null, 2)}\n`);
    const guardadas = await Promise.all((await readdir(RESULTADOS)).filter((a) => a.endsWith('.json')).map(async (a) => JSON.parse(await readFile(new URL(a, RESULTADOS), 'utf8'))));
    guardadas.sort((a, b) => b.resumen.superados / b.resumen.evaluados - a.resumen.superados / a.resumen.evaluados);
    await writeFile(new URL('../RESULTADOS.md', RESULTADOS), crearInforme(guardadas));
    console.log('Guardado en evaluaciones/RESULTADOS.md');
  }
  // Una evaluación incompleta no demuestra que se llegue al mínimo.
  if (o.minimo && (resumen.sinEvaluar > 0 || (resumen.superados / resumen.evaluados) * 100 < Number(o.minimo))) process.exitCode = 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
// Una consulta que superó su límite puede seguir abierta y retener el proceso.
process.exit();
