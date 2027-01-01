import fs from 'node:fs';
import pg from 'pg';
import { MIGRACIONES } from './migraciones.js';

/** Clave arbitraria del bloqueo con el que servidor, consola y tareas programadas migran por turnos. */
const BLOQUEO_MIGRACION = 7302146;

const SIN_URL = 'Falta DATABASE_URL. Lo más sencillo es iniciar todo con "docker compose up". Para ejecutarlo con Node, ' +
  'inicia solo la base con "docker compose up -d db" y copia DATABASE_URL de .env.example a tu .env.';

/** Las fechas viajan como texto ISO en toda la aplicación. */
const conFechasIso = (fila) => {
  for (const clave of Object.keys(fila)) if (fila[clave] instanceof Date) fila[clave] = fila[clave].toISOString();
  return fila;
};

/** Une las dos variantes (servidor Postgres y base integrada) en una sola forma de consultar. */
const adaptar = (cliente) => ({
  async consultar(sql, parametros = []) {
    const r = await cliente.query(sql, parametros);
    return { filas: r.rows.map(conFechasIso), cambios: r.rowCount ?? r.affectedRows };
  },
  /** Varias sentencias sin parámetros. */
  ejecutar: (sql) => (cliente.exec ?? cliente.query).call(cliente, sql),
});

/** Certificado de la base: el texto PEM (admite "\n" escritos) o la ruta a su archivo. */
const leerCertificado = (valor) => (valor.includes('BEGIN CERTIFICATE') ? valor.replaceAll('\\n', '\n') : fs.readFileSync(valor, 'utf8'));

/** Opciones de conexión. Fuera del propio equipo o de la red de Docker, siempre cifrada y verificada. */
export function opcionesDeConexion(texto, certificado = process.env.DATABASE_CA) {
  // No se muestra el valor en los errores: incluye la contraseña.
  if (!URL.canParse(texto) || !/^postgres(ql)?:$/.test(new URL(texto).protocol)) {
    throw new Error('DATABASE_URL no es válida. Formato: postgres://usuario:contraseña@servidor:5432/base. ' +
      'Si la contraseña tiene símbolos como @, / o #, escríbelos codificados (%40, %2F, %23).');
  }
  const url = new URL(texto);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !url.hostname.includes('.');
  // En la dirección, `sslmode` tendría prioridad y podría desactivar la verificación.
  for (const p of [...url.searchParams.keys()]) if (p.startsWith('ssl')) url.searchParams.delete(p);
  return {
    connectionString: url.href,
    ssl: local ? false : { rejectUnauthorized: true, ...(certificado && { ca: leerCertificado(certificado) }) },
  };
}

const SIN_CERTIFICADO = 'su certificado no se puede verificar; descárgalo del panel de tu proveedor e indícalo en DATABASE_CA';

function explicar(error) {
  const motivo = {
    ECONNREFUSED: 'no responde; comprueba que esté en marcha',
    ENOTFOUND: 'no se encuentra el servidor; revisa la dirección',
    '28P01': 'el usuario o la contraseña no son correctos',
    '3D000': 'esa base no existe',
    SELF_SIGNED_CERT_IN_CHAIN: SIN_CERTIFICADO,
    UNABLE_TO_VERIFY_LEAF_SIGNATURE: SIN_CERTIFICADO,
  }[error.code] ?? error.message;
  return new Error(`[Base de datos] No se pudo conectar: ${motivo}.`, { cause: error });
}

/** Conecta con un servidor Postgres: el de Docker, Supabase u otro. */
export async function conectar(texto = process.env.DATABASE_URL, extra = {}) {
  if (!texto) throw new Error(SIN_URL);
  // Pocas conexiones: el plan gratuito de Supabase las limita y varias partes comparten la base.
  const pool = new pg.Pool({ ...opcionesDeConexion(texto), max: 5, connectionTimeoutMillis: 10_000, ...extra });
  // Sin esto, perder una conexión inactiva detendría el servidor.
  pool.on('error', (error) => console.error(`[Base de datos] Conexión perdida: ${error.message}`));

  const db = {
    ...adaptar(pool),
    /** Ejecuta `fn` de forma atómica: si lanza un error, no se guarda nada. */
    async transaccion(fn) {
      const cliente = await pool.connect();
      let averia;
      try {
        await cliente.query('BEGIN');
        const resultado = await fn(adaptar(cliente));
        await cliente.query('COMMIT');
        return resultado;
      } catch (error) {
        await cliente.query('ROLLBACK').catch((e) => { averia = e; });
        throw error;
      } finally {
        cliente.release(averia); // Una conexión averiada se descarta.
      }
    },
    cerrar: () => pool.end(),
  };
  try {
    await db.consultar('SELECT 1');
  } catch (error) {
    await pool.end();
    throw explicar(error);
  }
  await migrar(db);
  return db;
}

/** Base integrada y en memoria, para las pruebas y la demostración: no necesita servidor. */
export async function abrirEnMemoria() {
  const { PGlite } = await import('@electric-sql/pglite');
  const base = await PGlite.create();
  const db = {
    ...adaptar(base),
    transaccion: (fn) => base.transaction((tx) => fn(adaptar(tx))),
    cerrar: () => base.close(),
  };
  await migrar(db);
  return db;
}

export const migrar = (db) => db.transaccion(async (tx) => {
  await tx.consultar('SELECT pg_advisory_xact_lock($1)', [BLOQUEO_MIGRACION]);
  await tx.ejecutar(`CREATE TABLE IF NOT EXISTS migraciones (version INTEGER PRIMARY KEY, aplicada_en TIMESTAMPTZ NOT NULL DEFAULT now());
    ALTER TABLE migraciones ENABLE ROW LEVEL SECURITY;`);
  const { filas: [{ version }] } = await tx.consultar('SELECT coalesce(max(version), 0) AS version FROM migraciones');
  for (let v = version; v < MIGRACIONES.length; v++) {
    await tx.ejecutar(MIGRACIONES[v]);
    await tx.consultar('INSERT INTO migraciones (version) VALUES ($1)', [v + 1]);
  }
});
