import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derivar = promisify(scrypt);
const LARGO = 32;
// Parámetros recomendados por OWASP; se guardan con la clave para poder subirlos después.
const COSTO = { N: 2 ** 15, r: 8, p: 3 };
const MEMORIA = 64 * 1024 * 1024;

export const LARGO_MINIMO = 10;
export const LARGO_MAXIMO = 200;

export async function cifrarClave(clave) {
  if (clave.length < LARGO_MINIMO || clave.length > LARGO_MAXIMO) {
    throw new Error(`La contraseña debe tener entre ${LARGO_MINIMO} y ${LARGO_MAXIMO} caracteres.`);
  }
  const sal = randomBytes(16);
  const hash = await derivar(clave, sal, LARGO, { ...COSTO, maxmem: MEMORIA });
  return ['scrypt', COSTO.N, COSTO.r, COSTO.p, sal.toString('base64'), hash.toString('base64')].join('$');
}

// Para gastar el mismo tiempo cuando el usuario no existe y no revelar qué correos están registrados.
const CLAVE_FICTICIA = ['scrypt', COSTO.N, COSTO.r, COSTO.p,
  randomBytes(16).toString('base64'), randomBytes(LARGO).toString('base64')].join('$');

export async function verificarClave(clave, guardada) {
  const [, N, r, p, sal, hash] = (guardada ?? CLAVE_FICTICIA).split('$');
  const obtenido = await derivar(clave, Buffer.from(sal, 'base64'), LARGO, {
    N: Number(N), r: Number(r), p: Number(p), maxmem: MEMORIA,
  });
  return timingSafeEqual(obtenido, Buffer.from(hash, 'base64')) && Boolean(guardada);
}
