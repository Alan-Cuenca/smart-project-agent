import readline from 'node:readline';
import { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';
import { cifrarClave } from './src/auth/claves.js';
import { abrirRepositorios } from './src/db/index.js';

/**
 * Crea un usuario o cambia su contraseña.
 *   npm run usuario -- correo@ejemplo.com [--admin]
 * El primer usuario siempre es administrador.
 */
export async function guardarUsuario(repos, { email, clave, esAdmin = false }) {
  const correo = z.email('El correo no es válido.').parse(email);
  const existente = await repos.usuarios.porEmail(correo);
  return repos.usuarios.guardar({
    email: correo,
    clave: await cifrarClave(clave),
    esAdmin: esAdmin || existente?.esAdmin || await repos.usuarios.contar() === 0,
  });
}

/** Lee varias respuestas sin mostrarlas en pantalla. */
export async function leerOculto(preguntas, entrada = process.stdin, salida = process.stdout) {
  const mudo = new Writable({ write: (_, __, listo) => listo() });
  const rl = readline.createInterface({ input: entrada, output: mudo, terminal: true });
  const cancelado = new Promise((_, rechazar) => {
    rl.on('close', () => rechazar(new Error('Cancelado.')));
  });
  cancelado.catch(() => {});
  try {
    const respuestas = [];
    for (const pregunta of preguntas) {
      salida.write(pregunta);
      respuestas.push(await Promise.race([new Promise((ok) => { rl.question('', ok); }), cancelado]));
      salida.write('\n');
    }
    return respuestas;
  } finally {
    rl.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  dotenv.config({ quiet: true });
  const argumentos = process.argv.slice(2);
  const email = argumentos.find((a) => !a.startsWith('--'));
  let repos;
  try {
    if (!email) throw new Error('Uso: npm run usuario -- correo@ejemplo.com [--admin]');
    // Antes de preguntar: si la base no responde, mejor saberlo ya.
    repos = await abrirRepositorios();
    const [clave, repetida] = await leerOculto(['Contraseña (no se mostrará): ', 'Repítela: ']);
    if (clave !== repetida) throw new Error('Las contraseñas no coinciden.');
    const usuario = await guardarUsuario(repos, {
      email, clave, esAdmin: argumentos.includes('--admin'),
    });
    console.log(`Usuario guardado: ${usuario.email}${usuario.esAdmin ? ' (administrador)' : ''}`);
  } catch (error) {
    console.error(error instanceof z.ZodError ? error.issues[0].message : error.message);
    process.exitCode = 1;
  } finally {
    await repos?.cerrar();
  }
}
