import { randomUUID } from 'node:crypto';
import { AjustesSchema } from '../core/ajustes.js';
import { PlanSchema } from '../core/plan.js';
import { conectar } from './conexion.js';

const MARGEN_AUDITORIA_MS = 10 * 60 * 1000;
/** Aplicar un cambio son pocas peticiones de 10 segundos como máximo; pasado esto, se interrumpió. */
const MARGEN_EJECUCION_MS = 2 * 60 * 1000;
/** Entre dos avances al crear un tablero hay como mucho unas esperas por cuota. */
const MARGEN_CREACION_MS = 3 * 60 * 1000;
/** Una tarea programada que falla, o que se quedó a medias, se repite pasado este tiempo. */
const REINTENTO_TAREA_MS = 20 * 60 * 1000;
const MAX_INTENTOS_TAREA = 3;

const ahora = () => new Date().toISOString();
const haceMs = (ms) => new Date(Date.now() - ms).toISOString();
// Explícito, porque `pg` convertiría una lista en un ARRAY de Postgres.
const json = JSON.stringify;

const aProyecto = (f) => ({
  id: f.id,
  nombre: f.nombre,
  emailGestor: f.email_gestor,
  repositorioUrl: f.repositorio_url,
  fuente: { tipo: f.fuente_tipo, config: f.fuente_config },
  mapaEstados: f.mapa_estados,
  // Completa lo que falte, por si el proyecto se guardó antes de existir algún ajuste.
  ajustes: AjustesSchema.parse(f.ajustes),
  creadoEn: f.creado_en,
});

const aAuditoria = (f) => ({
  id: f.id,
  proyectoId: f.proyecto_id,
  estado: f.estado,
  inicio: f.inicio,
  fin: f.fin,
  snapshot: f.snapshot,
  dictamen: f.dictamen,
  error: f.error,
});

const aAccion = (f) => ({
  id: f.id,
  proyectoId: f.proyecto_id,
  proyectoNombre: f.proyecto_nombre,
  emailGestor: f.email_gestor,
  auditoriaId: f.auditoria_id,
  codigo: f.codigo,
  tareaNombre: f.tarea_nombre,
  accion: f.accion,
  cambio: f.cambio,
  antes: f.antes,
  valorPrevio: f.valor_previo,
  problema: f.problema,
  recomendacion: f.recomendacion,
  justificacion: f.justificacion,
  impacto: f.impacto,
  estado: f.estado,
  detalle: f.detalle,
  creadoEn: f.creado_en,
  resueltoEn: f.resuelto_en,
});

const aUsuario = (f) => ({ id: f.id, email: f.email, clave: f.clave, esAdmin: f.es_admin });

const aSprint = (f) => ({
  id: f.id, proyectoId: f.proyecto_id, nombre: f.nombre, inicio: f.inicio, fin: f.fin,
  alcance: f.alcance, resumen: f.resumen, resumenEn: f.resumen_en,
});

const aPlan = (f) => ({
  id: f.id,
  proyectoId: f.proyecto_id,
  emailGestor: f.email_gestor,
  plan: PlanSchema.parse(f.contenido),
  version: f.version,
  aprobadoEn: f.aprobado_en,
  aprobadoPor: f.aprobado_por,
  creacion: f.creacion,
  // Si dejó de avanzar, su proceso se detuvo.
  creacionEstado: f.creacion_estado === 'CREANDO' && f.creacion_en <= haceMs(MARGEN_CREACION_MS) ? 'FALLIDA' : f.creacion_estado,
  creadoEn: f.creado_en,
  actualizadoEn: f.actualizado_en,
});

const aReplan = (f) => {
  const interrumpido = f.estado === 'APLICANDO' && f.actualizado_en <= haceMs(MARGEN_CREACION_MS);
  return {
    id: f.id, estado: interrumpido ? 'INCOMPLETO' : f.estado, error: interrumpido ? 'Se interrumpió antes de terminar.' : f.error,
    cambios: f.cambios, hechos: f.hechos, entregaAntes: f.entrega_antes, entrega: f.entrega, usuario: f.usuario_email, fecha: f.creado_en,
  };
};

const SELECT_ACCION =
  'SELECT a.*, p.nombre AS proyecto_nombre, p.email_gestor FROM acciones a JOIN proyectos p ON p.id = a.proyecto_id';

/**
 * Acceso a datos. Junto con `conexion.js` y `migraciones.js`, es lo único que conoce SQL.
 * Varios procesos comparten la base (servidor, consola, tareas programadas): cada cambio
 * de estado comprueba el anterior en la misma sentencia o bloquea la fila.
 *
 * @param {Object} db - Salida de `conectar` o `abrirEnMemoria`.
 */
export function crearRepositorios(db) {
  const todos = async (convertir, sql, parametros, en = db) => (await en.consultar(sql, parametros)).filas.map(convertir);
  const uno = async (...args) => (await todos(...args))[0] ?? null;

  const anotar = (tx, accionId, { evento, usuario = null, detalle = null }) => tx.consultar(
    `INSERT INTO historial (proyecto_id, accion_id, usuario_email, evento, detalle, creado_en)
     SELECT proyecto_id, id, $1, $2, $3, $4 FROM acciones WHERE id = $5`,
    [usuario?.email ?? null, evento, detalle, ahora(), accionId]
  );

  /**
   * Cambia el estado solo si sigue siendo uno de `desde`, y lo anota en el historial.
   * @returns {Promise<boolean>} false si otra petición se adelantó.
   */
  const cambiarEstado = async (tx, id, { desde, a, evento = a, usuario, detalle = null }) => {
    const momento = ahora();
    const { cambios } = await tx.consultar(
      `UPDATE acciones SET estado = $1, detalle = $2, resuelto_en = $3, estado_desde = $4
       WHERE id = $5 AND estado = ANY($6::text[])`,
      [a, detalle, a === 'EJECUTANDO' ? null : momento, momento, id, desde]
    );
    if (cambios === 1) await anotar(tx, id, { evento, usuario, detalle });
    return cambios === 1;
  };

  const proyectos = {
    crear: ({ nombre, emailGestor, repositorioUrl = null, fuente, mapaEstados = {}, ajustes = {} }, en = db) => uno(aProyecto,
      `INSERT INTO proyectos (id, nombre, email_gestor, repositorio_url, fuente_tipo, fuente_config, mapa_estados, ajustes, creado_en)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [randomUUID(), nombre, emailGestor, repositorioUrl, fuente.tipo, json(fuente.config), json(mapaEstados), json(ajustes), ahora()], en),
    obtener: (id) => uno(aProyecto, 'SELECT * FROM proyectos WHERE id = $1', [id]),
    listar: () => todos(aProyecto, 'SELECT * FROM proyectos ORDER BY orden'),
    editar: (id, { nombre, emailGestor, repositorioUrl = null }) => uno(aProyecto,
      'UPDATE proyectos SET nombre = $1, email_gestor = $2, repositorio_url = $3 WHERE id = $4 RETURNING *',
      [nombre, emailGestor, repositorioUrl, id]),
    guardarMapaEstados: (id, mapaEstados) => uno(aProyecto,
      'UPDATE proyectos SET mapa_estados = $1 WHERE id = $2 RETURNING *', [json(mapaEstados), id]),
    guardarAjustes: (id, ajustes) => uno(aProyecto,
      'UPDATE proyectos SET ajustes = $1 WHERE id = $2 RETURNING *', [json(ajustes), id]),
  };

  /** Pasado el margen se considera interrumpida, para que no bloquee las siguientes. */
  const auditoriaEnCurso = async (proyectoId, en = db) => (await en.consultar(
    "SELECT 1 FROM auditorias WHERE proyecto_id = $1 AND estado = 'EN_CURSO' AND inicio > $2 LIMIT 1",
    [proyectoId, haceMs(MARGEN_AUDITORIA_MS)]
  )).filas.length > 0;

  const auditorias = {
    /** Falla si ya hay otra en curso, también si la inició otro proceso. */
    iniciar: (proyectoId) => db.transaccion(async (tx) => {
      // Bloquear el proyecto hace que dos inicios simultáneos pasen por turnos.
      await tx.consultar('SELECT 1 FROM proyectos WHERE id = $1 FOR UPDATE', [proyectoId]);
      if (await auditoriaEnCurso(proyectoId, tx)) {
        throw Object.assign(new Error('Ya hay una auditoría en curso.'), { estadoHttp: 409 });
      }
      const id = randomUUID();
      await tx.consultar("INSERT INTO auditorias (id, proyecto_id, estado, inicio) VALUES ($1, $2, 'EN_CURSO', $3)",
        [id, proyectoId, ahora()]);
      return id;
    }),
    /** Guarda el resultado y sus acciones juntos: o queda todo, o no queda nada. */
    async completar(id, { snapshot, dictamen, acciones: nuevas }) {
      const ids = await db.transaccion(async (tx) => {
        const { filas: [{ proyecto_id: proyectoId }] } = await tx.consultar(
          "UPDATE auditorias SET estado = 'COMPLETADA', fin = $1, snapshot = $2, dictamen = $3, error = NULL WHERE id = $4 RETURNING proyecto_id",
          [ahora(), json(snapshot), json(dictamen), id]
        );
        // La auditoría nueva sustituye a lo que quedaba sin decidir de las anteriores.
        const { filas: anteriores } = await tx.consultar(
          "SELECT id FROM acciones WHERE proyecto_id = $1 AND estado IN ('PENDIENTE', 'FALLIDA') ORDER BY orden", [proyectoId]
        );
        for (const anterior of anteriores) {
          await cambiarEstado(tx, anterior.id, {
            desde: ['PENDIENTE', 'FALLIDA'], a: 'OBSOLETA', detalle: 'Sustituida por una auditoría más reciente.',
          });
        }
        const creadas = [];
        for (const a of nuevas) {
          const accionId = randomUUID();
          await tx.consultar(
            `INSERT INTO acciones (id, proyecto_id, auditoria_id, codigo, tarea_nombre, accion, cambio, antes,
               valor_previo, problema, recomendacion, justificacion, impacto, creado_en, estado_desde)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14)`,
            [accionId, proyectoId, id, a.codigo, a.tareaNombre, json(a.accion), a.cambio, a.antes,
              json(a.valorPrevio), a.problema, a.recomendacion, a.justificacion, a.impacto, ahora()]
          );
          // El valor original, porque la propuesta se puede ajustar después.
          await anotar(tx, accionId, { evento: 'PROPUESTA', detalle: a.cambio });
          creadas.push(accionId);
        }
        return creadas;
      });
      return todos(aAccion, `${SELECT_ACCION} WHERE a.id = ANY($1::text[]) ORDER BY a.orden`, [ids]);
    },
    fallar: (id, mensaje) => db.consultar(
      "UPDATE auditorias SET estado = 'FALLIDA', fin = $1, error = $2 WHERE id = $3", [ahora(), mensaje, id]),
    obtener: (id) => uno(aAuditoria, 'SELECT * FROM auditorias WHERE id = $1', [id]),
    /** La última que terminó bien, con su snapshot y dictamen. */
    ultimaCompletada: (proyectoId) => uno(aAuditoria,
      "SELECT * FROM auditorias WHERE proyecto_id = $1 AND estado = 'COMPLETADA' ORDER BY orden DESC LIMIT 1", [proyectoId]),
    enCurso: (proyectoId) => auditoriaEnCurso(proyectoId),
    /**
     * Cierra las que quedaron abiertas al detenerse su proceso. Solo las antiguas:
     * otro proceso puede estar haciendo una ahora mismo.
     */
    recuperarInterrumpidas: async (margenMs = MARGEN_AUDITORIA_MS) => (await db.consultar(
      `UPDATE auditorias SET estado = 'FALLIDA', fin = $1, error = 'Se interrumpió antes de terminar.'
       WHERE estado = 'EN_CURSO' AND inicio <= $2`, [ahora(), haceMs(margenMs)]
    )).cambios,
    listar: async (proyectoId) => (await db.consultar(
      'SELECT id, estado, inicio, fin, error FROM auditorias WHERE proyecto_id = $1 ORDER BY orden DESC', [proyectoId]
    )).filas,
  };

  const acciones = {
    obtener: (id) => uno(aAccion, `${SELECT_ACCION} WHERE a.id = $1`, [id]),
    /** Las que esperan una decisión: nuevas o cuya aplicación falló. */
    listarPendientes: () => todos(aAccion, `${SELECT_ACCION} WHERE a.estado IN ('PENDIENTE', 'FALLIDA') ORDER BY a.orden`),
    /** Cambia el contenido de una propuesta sin decidir y lo anota. @returns {Promise<boolean>} */
    editar: (id, { accion, cambio, usuario }) => db.transaccion(async (tx) => {
      const { filas: [anterior] } = await tx.consultar(
        "SELECT cambio FROM acciones WHERE id = $1 AND estado IN ('PENDIENTE', 'FALLIDA') FOR UPDATE", [id]);
      if (!anterior) return false;
      await tx.consultar('UPDATE acciones SET accion = $1, cambio = $2 WHERE id = $3', [json(accion), cambio, id]);
      await anotar(tx, id, { evento: 'EDITADA', usuario, detalle: `De "${anterior.cambio}" a "${cambio}"` });
      return true;
    }),
    transicion: (id, cambio) => db.transaccion((tx) => cambiarEstado(tx, id, cambio)),
    /** Cierra las ejecuciones que quedaron a medias. Solo las antiguas, como en las auditorías. */
    recuperarInterrumpidas: (margenMs = MARGEN_EJECUCION_MS) => db.transaccion(async (tx) => {
      const { filas } = await tx.consultar(
        "SELECT id FROM acciones WHERE estado = 'EJECUTANDO' AND estado_desde <= $1 FOR UPDATE", [haceMs(margenMs)]);
      for (const { id } of filas) {
        await cambiarEstado(tx, id, {
          desde: ['EJECUTANDO'],
          a: 'FALLIDA',
          detalle: 'El servidor se detuvo mientras aplicaba el cambio. Revisa la tarea en el tablero antes de reintentar.',
        });
      }
      return filas.length;
    }),
  };

  const historial = {
    deAccion: async (accionId) => (await db.consultar(
      'SELECT evento, usuario_email AS usuario, detalle, creado_en AS fecha FROM historial WHERE accion_id = $1 ORDER BY id',
      [accionId]
    )).filas,
    deProyecto: async (proyectoId, limite = 200) => (await db.consultar(
      `SELECT h.evento, h.usuario_email AS usuario, h.detalle, h.creado_en AS fecha,
         a.id AS "accionId", a.codigo, a.tarea_nombre AS tarea, a.cambio
       FROM historial h JOIN acciones a ON a.id = h.accion_id
       WHERE h.proyecto_id = $1 ORDER BY h.id DESC LIMIT $2`, [proyectoId, limite]
    )).filas,
  };

  const tareas = {
    /**
     * Reserva la tarea de ese día. Es una sola instrucción, así que solo la obtiene un proceso.
     * @returns {Promise<boolean>} false si ya se hizo, la está haciendo otro o aún no toca reintentar.
     */
    reservar: async (proyectoId, tarea, dia, { forzar = false } = {}) => (await db.consultar(
      `INSERT INTO tareas_programadas AS t (proyecto_id, tarea, dia, estado, intentos, desde)
       VALUES ($1, $2, $3, 'EN_CURSO', 1, $4)
       ON CONFLICT (proyecto_id, tarea, dia) DO UPDATE
         SET estado = 'EN_CURSO', intentos = t.intentos + 1, detalle = NULL, desde = $4
         WHERE $5 OR (t.estado IN ('EN_CURSO', 'FALLIDA') AND t.intentos < $6 AND t.desde <= $7)`,
      [proyectoId, tarea, dia, ahora(), forzar, MAX_INTENTOS_TAREA, haceMs(REINTENTO_TAREA_MS)]
    )).cambios === 1,
    terminar: (proyectoId, tarea, dia, { estado, detalle }) => db.consultar(
      'UPDATE tareas_programadas SET estado = $1, detalle = $2, desde = $3 WHERE proyecto_id = $4 AND tarea = $5 AND dia = $6',
      [estado, detalle, ahora(), proyectoId, tarea, dia]),
    omitir: (proyectoId, tarea, dia) => db.consultar(
      `INSERT INTO tareas_programadas (proyecto_id, tarea, dia, estado, intentos, desde)
       VALUES ($1, $2, $3, 'OMITIDA', 0, $4) ON CONFLICT DO NOTHING`, [proyectoId, tarea, dia, ahora()]),
    /** La última ejecución de cada tarea. */
    ultimas: async (proyectoId) => (await db.consultar(
      `SELECT DISTINCT ON (tarea) tarea, dia, estado, detalle, desde AS fecha
       FROM tareas_programadas WHERE proyecto_id = $1 AND estado <> 'OMITIDA' ORDER BY tarea, dia DESC`, [proyectoId]
    )).filas,
  };

  const usuarios = {
    porEmail: (email) => uno(aUsuario, 'SELECT * FROM usuarios WHERE email = $1', [email.toLowerCase()]),
    contar: async () => (await db.consultar('SELECT count(*)::int AS n FROM usuarios')).filas[0].n,
    /** Crea el usuario o, si ya existe, cambia su contraseña y cierra sus sesiones. */
    guardar: ({ email, clave, esAdmin }) => db.transaccion(async (tx) => {
      const usuario = await uno(aUsuario,
        `INSERT INTO usuarios (id, email, clave, es_admin, creado_en) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (email) DO UPDATE SET clave = excluded.clave, es_admin = excluded.es_admin RETURNING *`,
        [randomUUID(), email.toLowerCase(), clave, Boolean(esAdmin), ahora()], tx);
      await tx.consultar('DELETE FROM sesiones WHERE usuario_id = $1', [usuario.id]);
      return usuario;
    }),
  };

  const sesiones = {
    async crear({ tokenHash, usuarioId, expiraEn }) {
      await db.consultar('DELETE FROM sesiones WHERE expira_en <= $1', [ahora()]);
      await db.consultar('INSERT INTO sesiones (token_hash, usuario_id, expira_en) VALUES ($1, $2, $3)',
        [tokenHash, usuarioId, expiraEn]);
    },
    usuario: (tokenHash) => uno(aUsuario,
      'SELECT u.* FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id WHERE s.token_hash = $1 AND s.expira_en > $2',
      [tokenHash, ahora()]),
    borrar: (tokenHash) => db.consultar('DELETE FROM sesiones WHERE token_hash = $1', [tokenHash]),
  };

  const sprints = {
    obtener: (id) => uno(aSprint, 'SELECT * FROM sprints WHERE id = $1', [id]),
    listar: (proyectoId) => todos(aSprint, 'SELECT * FROM sprints WHERE proyecto_id = $1 ORDER BY inicio DESC, orden DESC', [proyectoId]),
    crear: (proyectoId, { nombre, inicio, fin, alcance }) => uno(aSprint,
      'INSERT INTO sprints (id, proyecto_id, nombre, inicio, fin, alcance) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
      [randomUUID(), proyectoId, nombre, inicio, fin, json(alcance)]),
    /** El resumen se borra porque describía el sprint anterior. */
    editar: (id, { nombre, inicio, fin, alcance }) => uno(aSprint,
      `UPDATE sprints SET nombre = $1, inicio = $2, fin = $3, alcance = $4, resumen = NULL, resumen_en = NULL
       WHERE id = $5 RETURNING *`, [nombre, inicio, fin, json(alcance), id]),
    guardarResumen: (id, resumen) => uno(aSprint,
      'UPDATE sprints SET resumen = $1, resumen_en = $2 WHERE id = $3 RETURNING *', [resumen, ahora(), id]),
    borrar: (id) => db.consultar('DELETE FROM sprints WHERE id = $1', [id]),
  };

  // Con el tablero empezado, cambiar el plan haría que dejaran de coincidir.
  const SIN_TABLERO = "creacion->>'tableroId' IS NULL AND (creacion_estado IS DISTINCT FROM 'CREANDO' OR creacion_en <= $5)";
  const planes = {
    crear: ({ plan, emailGestor, proyectoId = null }) => uno(aPlan,
      `INSERT INTO planes (id, proyecto_id, email_gestor, contenido, creado_en, actualizado_en)
       VALUES ($1, $2, $3, $4, $5, $5) RETURNING *`,
      [randomUUID(), proyectoId, emailGestor, json(PlanSchema.parse(plan)), ahora()]),
    obtener: (id) => uno(aPlan, 'SELECT * FROM planes WHERE id = $1', [id]),
    /** Plan del que nació un proyecto, o null. */
    deProyecto: (proyectoId) => uno(aPlan, "SELECT * FROM planes WHERE proyecto_id = $1 AND creacion_estado = 'CREADO'", [proyectoId]),
    listar: () => todos(aPlan, 'SELECT * FROM planes ORDER BY orden DESC'),
    /**
     * Guarda los cambios hechos sobre una versión concreta y retira la aprobación, que era de la anterior.
     * @returns {Promise<Object|null>} null si otra persona guardó antes, o si ya se empezó a crear su tablero.
     */
    guardar: (id, { plan, version }) => uno(aPlan,
      `UPDATE planes SET contenido = $1, version = version + 1, actualizado_en = $2, aprobado_en = NULL, aprobado_por = NULL
       WHERE id = $3 AND version = $4 AND ${SIN_TABLERO} RETURNING *`,
      [json(PlanSchema.parse(plan)), ahora(), id, version, haceMs(MARGEN_CREACION_MS)]),
    /** Aprueba la versión que se revisó. @returns {Promise<Object|null>} null si ya no es la actual. */
    aprobar: (id, { version, usuario }) => uno(aPlan,
      `UPDATE planes SET aprobado_en = COALESCE(aprobado_en, $1), aprobado_por = COALESCE(aprobado_por, $2)
       WHERE id = $3 AND version = $4 RETURNING *`, [ahora(), usuario.email, id, version]),
    /** @returns {Promise<boolean>} false si se está creando su tablero. */
    borrar: async (id) => (await db.consultar(
      "DELETE FROM planes WHERE id = $1 AND (creacion_estado IS DISTINCT FROM 'CREANDO' OR creacion_en <= $2)",
      [id, haceMs(MARGEN_CREACION_MS)])).cambios === 1,

    /**
     * Reserva la creación del tablero: solo un proceso a la vez, y solo de la versión aprobada.
     * Conserva lo que ya se creó en un intento anterior, salvo que se pida empezar de cero.
     */
    reservarCreacion: (id, { version, turno, opciones, desdeCero }) => uno(aPlan,
      `UPDATE planes SET creacion_estado = 'CREANDO', creacion_turno = $1, creacion_en = $2,
         creacion = (CASE WHEN $3 THEN '{}'::jsonb ELSE COALESCE(creacion, '{}'::jsonb) END) || $4::jsonb
       WHERE id = $5 AND version = $6 AND aprobado_en IS NOT NULL AND proyecto_id IS NULL
         AND (creacion_estado IS DISTINCT FROM 'CREANDO' OR creacion_en <= $7) RETURNING *`,
      [turno, ahora(), desdeCero, json({ ...opciones, error: null, sinTablero: false }), id, version, haceMs(MARGEN_CREACION_MS)]),
    /** @returns {Promise<boolean>} false si otro proceso tomó el relevo. */
    avanzarCreacion: async (id, { turno, avance }) => (await db.consultar(
      "UPDATE planes SET creacion = $1, creacion_en = $2 WHERE id = $3 AND creacion_turno = $4 AND creacion_estado = 'CREANDO'",
      [json(avance), ahora(), id, turno])).cambios === 1,
    fallarCreacion: (id, { turno, error, sinTablero }) => db.consultar(
      `UPDATE planes SET creacion_estado = 'FALLIDA', creacion = creacion || $1::jsonb
       WHERE id = $2 AND creacion_turno = $3 AND creacion_estado = 'CREANDO'`, [json({ error, sinTablero }), id, turno]),
    /** Crea el proyecto y lo enlaza a la vez. @returns {Promise<Object|null>} El proyecto, o null si perdió el turno. */
    completarCreacion: (id, { turno, proyecto }) => db.transaccion(async (tx) => {
      const { filas } = await tx.consultar(
        "SELECT 1 FROM planes WHERE id = $1 AND creacion_turno = $2 AND creacion_estado = 'CREANDO' FOR UPDATE", [id, turno]);
      if (filas.length === 0) return null;
      const creado = await proyectos.crear(proyecto, tx);
      await tx.consultar("UPDATE planes SET creacion_estado = 'CREADO', proyecto_id = $1, creacion_en = $2 WHERE id = $3", [creado.id, ahora(), id]);
      return creado;
    }),
  };

  const correos = {
    /**
     * Reserva un correo. Solo se repite si consta que falló: si el proceso se detuvo a mitad, pudo
     * haber llegado, y es peor escribir dos veces que avisar de la duda.
     * @returns {Promise<boolean>} false si ya se envió o se está enviando.
     */
    reservar: async ({ proyectoId, lote, persona, nombre, tipo, usuario }) => (await db.consultar(
      `INSERT INTO correos_equipo AS c (proyecto_id, lote, persona, nombre, tipo, estado, usuario_email, fecha)
       VALUES ($1, $2, $3, $4, $5, 'ENVIANDO', $6, $7)
       ON CONFLICT (proyecto_id, lote, persona) DO UPDATE SET estado = 'ENVIANDO', error = NULL, fecha = $7 WHERE c.estado = 'FALLIDO'`,
      [proyectoId, lote, persona, nombre, tipo, usuario?.email ?? null, ahora()])).cambios === 1,
    terminar: ({ proyectoId, lote, persona, error }) => db.consultar(
      'UPDATE correos_equipo SET estado = $1, error = $2, fecha = $3 WHERE proyecto_id = $4 AND lote = $5 AND persona = $6',
      [error ? 'FALLIDO' : 'ENVIADO', error, ahora(), proyectoId, lote, persona]),
    /** El último de cada persona. */
    ultimos: async (proyectoId) => (await db.consultar(
      `SELECT DISTINCT ON (persona) persona, tipo, estado, error, fecha FROM correos_equipo
       WHERE proyecto_id = $1 ORDER BY persona, fecha DESC`, [proyectoId])).filas,
  };

  const replanes = {
    /**
     * Reserva el cambio de fechas y, si hay que moverla, cambia también la entrega del proyecto.
     * @returns {Promise<string|null>} null si ya hay otro en marcha.
     */
    iniciar: (proyectoId, { cambios, entrega, usuario }) => db.transaccion(async (tx) => {
      const { filas: [{ ajustes }] } = await tx.consultar('SELECT ajustes FROM proyectos WHERE id = $1 FOR UPDATE', [proyectoId]);
      const { filas: otros } = await tx.consultar(
        "SELECT 1 FROM replanes WHERE proyecto_id = $1 AND estado = 'APLICANDO' AND actualizado_en > $2", [proyectoId, haceMs(MARGEN_CREACION_MS)]);
      if (otros.length > 0) return null;
      const id = randomUUID();
      await tx.consultar(
        `INSERT INTO replanes (id, proyecto_id, estado, cambios, entrega_antes, entrega, usuario_email, creado_en, actualizado_en)
         VALUES ($1, $2, 'APLICANDO', $3, $4, $5, $6, $7, $7)`,
        [id, proyectoId, json(cambios), entrega && (ajustes.entrega ?? null), entrega, usuario.email, ahora()]);
      if (entrega) await tx.consultar('UPDATE proyectos SET ajustes = $1 WHERE id = $2', [json({ ...ajustes, entrega }), proyectoId]);
      return id;
    }),
    avanzar: (id, hechos) => db.consultar('UPDATE replanes SET hechos = $1, actualizado_en = $2 WHERE id = $3', [hechos, ahora(), id]),
    terminar: (id, { hechos, error }) => db.consultar(
      'UPDATE replanes SET estado = $1, hechos = $2, error = $3, actualizado_en = $4 WHERE id = $5',
      [error ? 'INCOMPLETO' : 'COMPLETADO', hechos, error, ahora(), id]),
    /** Del más reciente al más antiguo. */
    listar: (proyectoId, limite = 20) => todos(aReplan,
      'SELECT * FROM replanes WHERE proyecto_id = $1 ORDER BY orden DESC LIMIT $2', [proyectoId, limite]),
  };

  const consumo = {
    guardar: ({ operacion, proyectoId, consultas }) => db.transaccion(async (tx) => {
      for (const c of consultas) {
        await tx.consultar(
          `INSERT INTO consultas_ia (proyecto_id, operacion, agente, proveedor, modelo, tokens_entrada, tokens_salida, ms, ok, fecha)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [proyectoId, operacion, c.agente, c.proveedor, c.modelo, c.entrada, c.salida, c.ms, c.ok, ahora()]);
      }
    }),
    /** Totales desde una fecha, por operación y modelo. */
    resumir: async (desde) => (await db.consultar(
      `SELECT operacion, proveedor, modelo, COUNT(*)::int AS consultas, COUNT(*) FILTER (WHERE NOT ok)::int AS fallidas,
         COALESCE(SUM(tokens_entrada), 0)::float8 AS entrada, COALESCE(SUM(tokens_salida), 0)::float8 AS salida,
         AVG(ms) FILTER (WHERE ok)::float8 AS ms
       FROM consultas_ia WHERE fecha >= $1 GROUP BY operacion, proveedor, modelo ORDER BY operacion, consultas DESC, modelo`, [desde])).filas,
  };

  const COLUMNAS_MENSAJE = 'id, pregunta, respuesta, tareas, creado_en AS fecha';
  /** Conversación de cada usuario con el agente. Es privada: nadie más la ve. */
  const mensajes = {
    listar: async (proyectoId, usuarioId, limite = 50) => (await db.consultar(
      `SELECT ${COLUMNAS_MENSAJE} FROM mensajes WHERE proyecto_id = $1 AND usuario_id = $2 ORDER BY id DESC LIMIT $3`,
      [proyectoId, usuarioId, limite]
    )).filas.reverse(),
    guardar: async (proyectoId, usuarioId, { pregunta, respuesta, tareas }) => (await db.consultar(
      `INSERT INTO mensajes (proyecto_id, usuario_id, pregunta, respuesta, tareas, creado_en)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${COLUMNAS_MENSAJE}`,
      [proyectoId, usuarioId, pregunta, respuesta, json(tareas), ahora()]
    )).filas[0],
    borrar: (proyectoId, usuarioId) => db.consultar('DELETE FROM mensajes WHERE proyecto_id = $1 AND usuario_id = $2',
      [proyectoId, usuarioId]),
  };

  return { proyectos, auditorias, acciones, historial, tareas, usuarios, sesiones, sprints, mensajes, planes, correos, replanes, consumo, cerrar: db.cerrar };
}

/** Repositorios sobre la base configurada en DATABASE_URL. */
export const abrirRepositorios = async () => crearRepositorios(await conectar());
