import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';

export const CARPETA_WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');

/** Sirve la interfaz compilada. Cualquier ruta de página devuelve index.html y la resuelve React. */
export function crearWeb(carpeta = CARPETA_WEB) {
  const rutas = express.Router();
  const indice = path.join(carpeta, 'index.html');

  rutas.use((req, res, next) => {
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      'Referrer-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
    });
    next();
  });

  // Los archivos de assets/ llevan un hash en el nombre: nunca cambian de contenido.
  rutas.use('/assets', express.static(path.join(carpeta, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
  rutas.use(express.static(carpeta, { index: false }));
  rutas.get('/{*ruta}', (req, res) => {
    if (!fs.existsSync(indice)) {
      return res.status(503).type('text').send('Falta compilar la interfaz: ejecuta "npm run build".');
    }
    res.set('Cache-Control', 'no-cache').sendFile(indice);
  });
  return rutas;
}
