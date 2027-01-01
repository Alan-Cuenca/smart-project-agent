import dotenv from 'dotenv';
import { importarConfigAnterior, resolverProyecto } from './src/core/proyectos.js';
import { abrirEnMemoria } from './src/db/conexion.js';
import { abrirRepositorios, crearRepositorios } from './src/db/index.js';
import { auditarProyecto } from './src/workflows/index.js';

/**
 * Auditoría desde la consola.
 *   npm run test:agent [-- <proyectoId>]   Proyecto real, con IA y correo al gestor.
 *   npm run test:agent -- --sin-correo     Igual, pero sin avisar al gestor.
 *   npm run demo                           Datos ficticios, sin credenciales ni correo.
 */
const argumentos = process.argv.slice(2);
const idProyecto = argumentos.find((a) => !a.startsWith('--'));

try {
  let repos;
  let proyecto;
  let notificar = !argumentos.includes('--sin-correo');
  if (argumentos.includes('--demo')) {
    repos = crearRepositorios(await abrirEnMemoria());
    proyecto = await repos.proyectos.crear({
      nombre: 'Demostración', emailGestor: 'demo@example.com', fuente: { tipo: 'demo', config: {} },
    });
    notificar = false;
  } else {
    dotenv.config({ quiet: true });
    repos = await abrirRepositorios();
    await importarConfigAnterior(repos);
    proyecto = await resolverProyecto(repos, idProyecto);
  }

  const { dictamen, acciones, correoEnviado } = await auditarProyecto(repos, proyecto, { notificar });

  console.log(`\nRiesgo: ${dictamen.overallRisk}\n${dictamen.executiveSummary}\n`);
  for (const a of acciones) console.log(`- [${a.codigo}] ${a.tareaNombre} -> ${a.cambio}`);
  if (notificar && acciones.length > 0) console.log(`\nCorreo al gestor: ${correoEnviado ? 'enviado' : 'no enviado'}`);
} catch (error) {
  console.error(`\nError durante la auditoría: ${error.message}`);
  process.exitCode = 1;
}
// Si un agente superó su límite, su petición puede seguir abierta y retener el proceso.
process.exit();
