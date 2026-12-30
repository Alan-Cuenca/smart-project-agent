import { randomUUID } from 'node:crypto';
import { after } from 'node:test';
import pg from 'pg';
import { abrirEnMemoria, conectar } from '../src/db/conexion.js';
import { crearRepositorios } from '../src/db/index.js';

const abiertas = [];
after(async () => { for (const cerrar of abiertas.reverse()) await cerrar(); });

/**
 * Base vacía para una prueba. Por defecto, integrada y sin servidor. Con TEST_DATABASE_URL
 * usa un Postgres real, en un esquema propio que se borra al terminar.
 */
export async function nuevaBase() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    const db = await abrirEnMemoria();
    abiertas.push(db.cerrar);
    return db;
  }
  const esquema = `prueba_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${esquema}`);
  const db = await conectar(url, { options: `-c search_path=${esquema}` });
  abiertas.push(async () => {
    await db.cerrar();
    await admin.query(`DROP SCHEMA ${esquema} CASCADE`);
    await admin.end();
  });
  return db;
}

export const nuevosRepos = async () => crearRepositorios(await nuevaBase());
