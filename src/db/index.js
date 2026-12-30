import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const RUTA_POR_DEFECTO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data/agente.db');

// Cada entrada lleva la base de la versión N a la N+1. No editar las ya publicadas: añadir otra.
const MIGRACIONES = [
  `CREATE TABLE proyectos (
     id TEXT PRIMARY KEY,
     nombre TEXT NOT NULL,
     email_gestor TEXT NOT NULL,
     repositorio_url TEXT,
     fuente_tipo TEXT NOT NULL,
     fuente_config TEXT NOT NULL,
     mapa_estados TEXT NOT NULL DEFAULT '{}',
     creado_en TEXT NOT NULL
   ) STRICT;
   CREATE TABLE auditorias (
     id TEXT PRIMARY KEY,
     proyecto_id TEXT NOT NULL REFERENCES proyectos(id),
     estado TEXT NOT NULL CHECK (estado IN ('EN_CURSO', 'COMPLETADA', 'FALLIDA')),
     inicio TEXT NOT NULL,
     fin TEXT,
     snapshot TEXT,
     dictamen TEXT,
     error TEXT
   ) STRICT;
   CREATE INDEX idx_auditorias_proyecto ON auditorias(proyecto_id, inicio);
   CREATE TABLE acciones (
     id TEXT PRIMARY KEY,
     proyecto_id TEXT NOT NULL REFERENCES proyectos(id),
     auditoria_id TEXT NOT NULL REFERENCES auditorias(id),
     codigo TEXT NOT NULL,
     tarea_nombre TEXT NOT NULL,
     accion TEXT NOT NULL,
     cambio TEXT NOT NULL,
     problema TEXT NOT NULL,
     recomendacion TEXT NOT NULL,
     justificacion TEXT NOT NULL,
     impacto TEXT NOT NULL,
     estado TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (estado IN ('PENDIENTE', 'APROBADA', 'RECHAZADA')),
     creado_en TEXT NOT NULL,
     resuelto_en TEXT
   ) STRICT;
   CREATE INDEX idx_acciones_estado ON acciones(estado, proyecto_id);`,

  // Las propuestas anteriores no guardaban el valor previo ni llegaron a aplicarse: se dan por obsoletas.
  `CREATE TABLE acciones_nueva (
     id TEXT PRIMARY KEY,
     proyecto_id TEXT NOT NULL REFERENCES proyectos(id),
     auditoria_id TEXT NOT NULL REFERENCES auditorias(id),
     codigo TEXT NOT NULL,
     tarea_nombre TEXT NOT NULL,
     accion TEXT NOT NULL,
     cambio TEXT NOT NULL,
     antes TEXT NOT NULL,
     valor_previo TEXT NOT NULL,
     problema TEXT NOT NULL,
     recomendacion TEXT NOT NULL,
     justificacion TEXT NOT NULL,
     impacto TEXT NOT NULL,
     estado TEXT NOT NULL DEFAULT 'PENDIENTE'
       CHECK (estado IN ('PENDIENTE', 'EJECUTANDO', 'APLICADA', 'FALLIDA', 'RECHAZADA', 'OBSOLETA')),
     detalle TEXT,
     creado_en TEXT NOT NULL,
     resuelto_en TEXT
   ) STRICT;
   INSERT INTO acciones_nueva
     SELECT id, proyecto_id, auditoria_id, codigo, tarea_nombre, accion, cambio, '', 'null', problema,
       recomendacion, justificacion, impacto,
       CASE estado WHEN 'RECHAZADA' THEN 'RECHAZADA' ELSE 'OBSOLETA' END,
       CASE estado WHEN 'RECHAZADA' THEN NULL ELSE 'Propuesta de una versión anterior; no se aplicó.' END,
       creado_en, resuelto_en
     FROM acciones;
   DROP TABLE acciones;
   ALTER TABLE acciones_nueva RENAME TO acciones;
   CREATE INDEX idx_acciones_estado ON acciones(estado, proyecto_id);

   CREATE TABLE usuarios (
     id TEXT PRIMARY KEY,
     email TEXT NOT NULL UNIQUE,
     clave TEXT NOT NULL,
     es_admin INTEGER NOT NULL DEFAULT 0,
     creado_en TEXT NOT NULL
   ) STRICT;
   CREATE TABLE sesiones (
     token_hash TEXT PRIMARY KEY,
     usuario_id TEXT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
     expira_en TEXT NOT NULL
   ) STRICT;

   CREATE TABLE historial (
     id INTEGER PRIMARY KEY,
     proyecto_id TEXT NOT NULL REFERENCES proyectos(id),
     accion_id TEXT NOT NULL REFERENCES acciones(id),
     usuario_email TEXT,
     evento TEXT NOT NULL,
     detalle TEXT,
     creado_en TEXT NOT NULL
   ) STRICT;
   CREATE INDEX idx_historial_accion ON historial(accion_id);
   CREATE INDEX idx_historial_proyecto ON historial(proyecto_id, id);
   CREATE TRIGGER historial_sin_editar BEFORE UPDATE ON historial
     BEGIN SELECT RAISE(ABORT, 'el historial no se puede modificar'); END;
   CREATE TRIGGER historial_sin_borrar BEFORE DELETE ON historial
     BEGIN SELECT RAISE(ABORT, 'el historial no se puede borrar'); END;`,

  `CREATE TABLE sprints (
     id TEXT PRIMARY KEY,
     proyecto_id TEXT NOT NULL REFERENCES proyectos(id),
     nombre TEXT NOT NULL,
     inicio TEXT NOT NULL,
     fin TEXT NOT NULL,
     alcance TEXT NOT NULL,
     resumen TEXT,
     resumen_en TEXT
   ) STRICT;
   CREATE INDEX idx_sprints_proyecto ON sprints(proyecto_id, inicio);
   CREATE TABLE mensajes (
     id INTEGER PRIMARY KEY,
     proyecto_id TEXT NOT NULL REFERENCES proyectos(id),
     usuario_id TEXT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
     pregunta TEXT NOT NULL,
     respuesta TEXT NOT NULL,
     tareas TEXT NOT NULL,
     creado_en TEXT NOT NULL
   ) STRICT;
   CREATE INDEX idx_mensajes ON mensajes(proyecto_id, usuario_id, id);`,
];

export function abrirBaseDatos(ruta = process.env.DB_PATH || RUTA_POR_DEFECTO) {
  if (ruta !== ':memory:') fs.mkdirSync(path.dirname(ruta), { recursive: true });
  const db = new DatabaseSync(ruta);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
  migrar(db);
  return db;
}

function migrar(db) {
  // IMMEDIATE evita que el servidor y la consola migren a la vez.
  db.exec('BEGIN IMMEDIATE');
  try {
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    MIGRACIONES.slice(version).forEach((sql) => db.exec(sql));
    db.exec(`PRAGMA user_version = ${Math.max(version, MIGRACIONES.length)}`);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

const MARGEN_AUDITORIA_MS = 10 * 60 * 1000;

const ahora = () => new Date().toISOString();
const json = (texto) => (texto === null ? null : JSON.parse(texto));

const aProyecto = (f) => f && {
  id: f.id,
  nombre: f.nombre,
  emailGestor: f.email_gestor,
  repositorioUrl: f.repositorio_url,
  fuente: { tipo: f.fuente_tipo, config: json(f.fuente_config) },
  mapaEstados: json(f.mapa_estados),
  creadoEn: f.creado_en,
};

const aAuditoria = (f) => f && {
  id: f.id,
  proyectoId: f.proyecto_id,
  estado: f.estado,
  inicio: f.inicio,
  fin: f.fin,
  snapshot: json(f.snapshot),
  dictamen: json(f.dictamen),
  error: f.error,
};

const aAccion = (f) => f && {
  id: f.id,
  proyectoId: f.proyecto_id,
  proyectoNombre: f.proyecto_nombre,
  emailGestor: f.email_gestor,
  auditoriaId: f.auditoria_id,
  codigo: f.codigo,
  tareaNombre: f.tarea_nombre,
  accion: json(f.accion),
  cambio: f.cambio,
  antes: f.antes,
  valorPrevio: json(f.valor_previo),
  problema: f.problema,
  recomendacion: f.recomendacion,
  justificacion: f.justificacion,
  impacto: f.impacto,
  estado: f.estado,
  detalle: f.detalle,
  creadoEn: f.creado_en,
  resueltoEn: f.resuelto_en,
};

const SELECT_ACCION =
  'SELECT a.*, p.nombre AS proyecto_nombre, p.email_gestor FROM acciones a JOIN proyectos p ON p.id = a.proyecto_id';

/** Acceso a datos. Es el único módulo que conoce SQL. */
export function crearRepositorios(db) {
  /** Ejecuta `fn` de forma atómica: si lanza un error, no se guarda nada. */
  const enTransaccion = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const resultado = fn();
      db.exec('COMMIT');
      return resultado;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };

  const anotar = (accionId, { evento, usuario = null, detalle = null }) => db.prepare(
    `INSERT INTO historial (proyecto_id, accion_id, usuario_email, evento, detalle, creado_en)
     SELECT proyecto_id, id, ?, ?, ?, ? FROM acciones WHERE id = ?`
  ).run(usuario?.email ?? null, evento, detalle, ahora(), accionId);

  const proyectos = {
    crear({ nombre, emailGestor, repositorioUrl = null, fuente, mapaEstados = {} }) {
      const id = randomUUID();
      db.prepare(
        `INSERT INTO proyectos (id, nombre, email_gestor, repositorio_url, fuente_tipo, fuente_config, mapa_estados, creado_en)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, nombre, emailGestor, repositorioUrl, fuente.tipo, JSON.stringify(fuente.config),
        JSON.stringify(mapaEstados), ahora());
      return proyectos.obtener(id);
    },
    obtener: (id) => aProyecto(db.prepare('SELECT * FROM proyectos WHERE id = ?').get(id)) ?? null,
    listar: () => db.prepare('SELECT * FROM proyectos ORDER BY creado_en, rowid').all().map(aProyecto),
    editar(id, { nombre, emailGestor, repositorioUrl = null }) {
      db.prepare('UPDATE proyectos SET nombre = ?, email_gestor = ?, repositorio_url = ? WHERE id = ?')
        .run(nombre, emailGestor, repositorioUrl, id);
      return proyectos.obtener(id);
    },
    guardarMapaEstados(id, mapaEstados) {
      db.prepare('UPDATE proyectos SET mapa_estados = ? WHERE id = ?').run(JSON.stringify(mapaEstados), id);
      return proyectos.obtener(id);
    },
  };

  const auditorias = {
    iniciar(proyectoId) {
      const id = randomUUID();
      db.prepare("INSERT INTO auditorias (id, proyecto_id, estado, inicio) VALUES (?, ?, 'EN_CURSO', ?)")
        .run(id, proyectoId, ahora());
      return id;
    },
    /** Guarda el resultado y sus acciones juntos: o queda todo, o no queda nada. */
    completar(id, { snapshot, dictamen, acciones: nuevas }) {
      const { proyecto_id: proyectoId } = db.prepare('SELECT proyecto_id FROM auditorias WHERE id = ?').get(id);
      const insertar = db.prepare(
        `INSERT INTO acciones (id, proyecto_id, auditoria_id, codigo, tarea_nombre, accion, cambio, antes,
           valor_previo, problema, recomendacion, justificacion, impacto, creado_en)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const ids = enTransaccion(() => {
        // La auditoría nueva sustituye a lo que quedaba sin decidir de las anteriores.
        const anteriores = db.prepare(
          "SELECT id FROM acciones WHERE proyecto_id = ? AND estado IN ('PENDIENTE', 'FALLIDA')"
        ).all(proyectoId);
        for (const anterior of anteriores) {
          acciones.cambiarEstado(anterior.id, {
            desde: ['PENDIENTE', 'FALLIDA'], a: 'OBSOLETA', detalle: 'Sustituida por una auditoría más reciente.',
          });
        }
        db.prepare("UPDATE auditorias SET estado = 'COMPLETADA', fin = ?, snapshot = ?, dictamen = ? WHERE id = ?")
          .run(ahora(), JSON.stringify(snapshot), JSON.stringify(dictamen), id);
        return nuevas.map((a) => {
          const accionId = randomUUID();
          insertar.run(accionId, proyectoId, id, a.codigo, a.tareaNombre, JSON.stringify(a.accion), a.cambio,
            a.antes, JSON.stringify(a.valorPrevio), a.problema, a.recomendacion, a.justificacion, a.impacto, ahora());
          // El valor original, porque la propuesta se puede ajustar después.
          anotar(accionId, { evento: 'PROPUESTA', detalle: a.cambio });
          return accionId;
        });
      });
      return ids.map(acciones.obtener);
    },
    fallar(id, mensaje) {
      db.prepare("UPDATE auditorias SET estado = 'FALLIDA', fin = ?, error = ? WHERE id = ?").run(ahora(), mensaje, id);
    },
    obtener: (id) => aAuditoria(db.prepare('SELECT * FROM auditorias WHERE id = ?').get(id)) ?? null,
    /** La última que terminó bien, con su snapshot y dictamen. */
    ultimaCompletada: (proyectoId) => aAuditoria(db.prepare(
      "SELECT * FROM auditorias WHERE proyecto_id = ? AND estado = 'COMPLETADA' ORDER BY inicio DESC, rowid DESC LIMIT 1"
    ).get(proyectoId)) ?? null,
    /** Pasado el margen se considera interrumpida, para que no bloquee las siguientes. */
    enCurso: (proyectoId) => db.prepare(
      "SELECT 1 FROM auditorias WHERE proyecto_id = ? AND estado = 'EN_CURSO' AND inicio > ?"
    ).get(proyectoId, new Date(Date.now() - MARGEN_AUDITORIA_MS).toISOString()) !== undefined,
    /** Cierra las que un apagado dejó abiertas. Solo al arrancar el servidor. */
    recuperarInterrumpidas: () => db.prepare(
      "UPDATE auditorias SET estado = 'FALLIDA', fin = ?, error = 'Se interrumpió antes de terminar.' WHERE estado = 'EN_CURSO'"
    ).run(ahora()).changes,
    listar: (proyectoId) => db.prepare(
      'SELECT id, estado, inicio, fin, error FROM auditorias WHERE proyecto_id = ? ORDER BY inicio DESC, rowid DESC'
    ).all(proyectoId),
  };

  const acciones = {
    obtener: (id) => aAccion(db.prepare(`${SELECT_ACCION} WHERE a.id = ?`).get(id)) ?? null,
    /** Las que esperan una decisión: nuevas o cuya aplicación falló. */
    listarPendientes: () => db.prepare(
      `${SELECT_ACCION} WHERE a.estado IN ('PENDIENTE', 'FALLIDA') ORDER BY a.creado_en, a.rowid`
    ).all().map(aAccion),
    /**
     * Cambia el estado solo si sigue siendo uno de `desde`, y lo anota en el historial.
     * Debe llamarse dentro de una transacción; desde fuera usa `transicion`.
     * @returns {boolean} false si otra petición se adelantó.
     */
    cambiarEstado(id, { desde, a, evento = a, usuario, detalle = null }) {
      const { changes } = db.prepare(
        `UPDATE acciones SET estado = ?, detalle = ?, resuelto_en = ?
         WHERE id = ? AND estado IN (${desde.map(() => '?').join(', ')})`
      ).run(a, detalle, a === 'EJECUTANDO' ? null : ahora(), id, ...desde);
      if (changes === 1) anotar(id, { evento, usuario, detalle });
      return changes === 1;
    },
    /** Cambia el contenido de una propuesta sin decidir y lo anota. @returns {boolean} */
    editar: (id, { accion, cambio, usuario }) => enTransaccion(() => {
      const anterior = db.prepare("SELECT cambio FROM acciones WHERE id = ? AND estado IN ('PENDIENTE', 'FALLIDA')").get(id);
      if (!anterior) return false;
      db.prepare('UPDATE acciones SET accion = ?, cambio = ? WHERE id = ?').run(JSON.stringify(accion), cambio, id);
      anotar(id, { evento: 'EDITADA', usuario, detalle: `De "${anterior.cambio}" a "${cambio}"` });
      return true;
    }),
    transicion: (id, cambio) => enTransaccion(() => acciones.cambiarEstado(id, cambio)),
    /** Cierra las ejecuciones que un apagado dejó a medias. Solo al arrancar el servidor. */
    recuperarInterrumpidas: () => enTransaccion(() => {
      const filas = db.prepare("SELECT id FROM acciones WHERE estado = 'EJECUTANDO'").all();
      for (const { id } of filas) {
        acciones.cambiarEstado(id, {
          desde: ['EJECUTANDO'],
          a: 'FALLIDA',
          detalle: 'El servidor se detuvo mientras aplicaba el cambio. Revisa la tarea en el tablero antes de reintentar.',
        });
      }
      return filas.length;
    }),
  };

  const historial = {
    deAccion: (accionId) => db.prepare(
      'SELECT evento, usuario_email AS usuario, detalle, creado_en AS fecha FROM historial WHERE accion_id = ? ORDER BY id'
    ).all(accionId),
    deProyecto: (proyectoId, limite = 200) => db.prepare(
      `SELECT h.evento, h.usuario_email AS usuario, h.detalle, h.creado_en AS fecha,
         a.id AS accionId, a.codigo, a.tarea_nombre AS tarea, a.cambio
       FROM historial h JOIN acciones a ON a.id = h.accion_id
       WHERE h.proyecto_id = ? ORDER BY h.id DESC LIMIT ?`
    ).all(proyectoId, limite),
  };

  const aUsuario = (f) => f && { id: f.id, email: f.email, clave: f.clave, esAdmin: f.es_admin === 1 };

  const usuarios = {
    porEmail: (email) => aUsuario(db.prepare('SELECT * FROM usuarios WHERE email = ?').get(email.toLowerCase())) ?? null,
    contar: () => db.prepare('SELECT count(*) AS n FROM usuarios').get().n,
    /** Crea el usuario o, si ya existe, cambia su contraseña y cierra sus sesiones. */
    guardar: ({ email, clave, esAdmin }) => enTransaccion(() => {
      db.prepare(
        `INSERT INTO usuarios (id, email, clave, es_admin, creado_en) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(email) DO UPDATE SET clave = excluded.clave, es_admin = excluded.es_admin`
      ).run(randomUUID(), email.toLowerCase(), clave, esAdmin ? 1 : 0, ahora());
      const usuario = usuarios.porEmail(email);
      db.prepare('DELETE FROM sesiones WHERE usuario_id = ?').run(usuario.id);
      return usuario;
    }),
  };

  const sesiones = {
    crear({ tokenHash, usuarioId, expiraEn }) {
      db.prepare('DELETE FROM sesiones WHERE expira_en <= ?').run(ahora());
      db.prepare('INSERT INTO sesiones (token_hash, usuario_id, expira_en) VALUES (?, ?, ?)')
        .run(tokenHash, usuarioId, expiraEn);
    },
    usuario: (tokenHash) => aUsuario(db.prepare(
      'SELECT u.* FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id WHERE s.token_hash = ? AND s.expira_en > ?'
    ).get(tokenHash, ahora())) ?? null,
    borrar: (tokenHash) => db.prepare('DELETE FROM sesiones WHERE token_hash = ?').run(tokenHash),
  };

  const aSprint = (f) => f && {
    id: f.id, proyectoId: f.proyecto_id, nombre: f.nombre, inicio: f.inicio, fin: f.fin,
    alcance: json(f.alcance), resumen: f.resumen, resumenEn: f.resumen_en,
  };

  const sprints = {
    obtener: (id) => aSprint(db.prepare('SELECT * FROM sprints WHERE id = ?').get(id)) ?? null,
    listar: (proyectoId) => db.prepare('SELECT * FROM sprints WHERE proyecto_id = ? ORDER BY inicio DESC, rowid DESC')
      .all(proyectoId).map(aSprint),
    crear(proyectoId, { nombre, inicio, fin, alcance }) {
      const id = randomUUID();
      db.prepare('INSERT INTO sprints (id, proyecto_id, nombre, inicio, fin, alcance) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, proyectoId, nombre, inicio, fin, JSON.stringify(alcance));
      return sprints.obtener(id);
    },
    /** El resumen se borra porque describía el sprint anterior. */
    editar(id, { nombre, inicio, fin, alcance }) {
      db.prepare('UPDATE sprints SET nombre = ?, inicio = ?, fin = ?, alcance = ?, resumen = NULL, resumen_en = NULL WHERE id = ?')
        .run(nombre, inicio, fin, JSON.stringify(alcance), id);
      return sprints.obtener(id);
    },
    guardarResumen(id, resumen) {
      db.prepare('UPDATE sprints SET resumen = ?, resumen_en = ? WHERE id = ?').run(resumen, ahora(), id);
      return sprints.obtener(id);
    },
    borrar: (id) => db.prepare('DELETE FROM sprints WHERE id = ?').run(id),
  };

  /** Conversación de cada usuario con el agente. Es privada: nadie más la ve. */
  const mensajes = {
    listar: (proyectoId, usuarioId, limite = 50) => db.prepare(
      `SELECT id, pregunta, respuesta, tareas, creado_en AS fecha FROM mensajes
       WHERE proyecto_id = ? AND usuario_id = ? ORDER BY id DESC LIMIT ?`
    ).all(proyectoId, usuarioId, limite).reverse().map((m) => ({ ...m, tareas: json(m.tareas) })),
    guardar(proyectoId, usuarioId, { pregunta, respuesta, tareas }) {
      db.prepare('INSERT INTO mensajes (proyecto_id, usuario_id, pregunta, respuesta, tareas, creado_en) VALUES (?, ?, ?, ?, ?, ?)')
        .run(proyectoId, usuarioId, pregunta, respuesta, JSON.stringify(tareas), ahora());
      return mensajes.listar(proyectoId, usuarioId, 1)[0];
    },
    borrar: (proyectoId, usuarioId) => db.prepare('DELETE FROM mensajes WHERE proyecto_id = ? AND usuario_id = ?')
      .run(proyectoId, usuarioId),
  };

  return { proyectos, auditorias, acciones, historial, usuarios, sesiones, sprints, mensajes };
}

let repositorios = null;

/** Repositorios sobre la base configurada; se abre una sola vez por proceso. */
export const obtenerRepositorios = () => (repositorios ??= crearRepositorios(abrirBaseDatos()));
