/**
 * Cada entrada lleva la base de la versión N a la N+1. No editar las ya publicadas: añadir otra.
 *
 * Toda tabla nueva necesita ENABLE ROW LEVEL SECURITY: Supabase publica el esquema `public`
 * en una API, y sin esa línea cualquiera con la clave pública podría leerla. La aplicación
 * se conecta como propietaria de las tablas, así que no le afecta.
 *
 * `orden` desempata por orden de inserción las filas creadas en el mismo instante.
 */
export const MIGRACIONES = [
  `CREATE TABLE proyectos (
     id TEXT PRIMARY KEY,
     orden BIGINT GENERATED ALWAYS AS IDENTITY,
     nombre TEXT NOT NULL,
     email_gestor TEXT NOT NULL,
     repositorio_url TEXT,
     fuente_tipo TEXT NOT NULL,
     fuente_config JSONB NOT NULL,
     mapa_estados JSONB NOT NULL DEFAULT '{}',
     creado_en TIMESTAMPTZ NOT NULL
   );
   CREATE TABLE auditorias (
     id TEXT PRIMARY KEY,
     orden BIGINT GENERATED ALWAYS AS IDENTITY,
     proyecto_id TEXT NOT NULL REFERENCES proyectos(id),
     estado TEXT NOT NULL CHECK (estado IN ('EN_CURSO', 'COMPLETADA', 'FALLIDA')),
     inicio TIMESTAMPTZ NOT NULL,
     fin TIMESTAMPTZ,
     snapshot JSONB,
     dictamen JSONB,
     error TEXT
   );
   CREATE INDEX idx_auditorias_proyecto ON auditorias(proyecto_id, inicio);
   CREATE TABLE acciones (
     id TEXT PRIMARY KEY,
     orden BIGINT GENERATED ALWAYS AS IDENTITY,
     proyecto_id TEXT NOT NULL REFERENCES proyectos(id),
     auditoria_id TEXT NOT NULL REFERENCES auditorias(id),
     codigo TEXT NOT NULL,
     tarea_nombre TEXT NOT NULL,
     accion JSONB NOT NULL,
     cambio TEXT NOT NULL,
     antes TEXT NOT NULL,
     valor_previo JSONB NOT NULL,
     problema TEXT NOT NULL,
     recomendacion TEXT NOT NULL,
     justificacion TEXT NOT NULL,
     impacto TEXT NOT NULL,
     estado TEXT NOT NULL DEFAULT 'PENDIENTE'
       CHECK (estado IN ('PENDIENTE', 'EJECUTANDO', 'APLICADA', 'FALLIDA', 'RECHAZADA', 'OBSOLETA')),
     estado_desde TIMESTAMPTZ NOT NULL,
     detalle TEXT,
     creado_en TIMESTAMPTZ NOT NULL,
     resuelto_en TIMESTAMPTZ
   );
   CREATE INDEX idx_acciones_estado ON acciones(estado, proyecto_id);

   CREATE TABLE usuarios (
     id TEXT PRIMARY KEY,
     email TEXT NOT NULL UNIQUE,
     clave TEXT NOT NULL,
     es_admin BOOLEAN NOT NULL DEFAULT false,
     creado_en TIMESTAMPTZ NOT NULL
   );
   CREATE TABLE sesiones (
     token_hash TEXT PRIMARY KEY,
     usuario_id TEXT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
     expira_en TIMESTAMPTZ NOT NULL
   );

   CREATE TABLE historial (
     id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     proyecto_id TEXT NOT NULL REFERENCES proyectos(id),
     accion_id TEXT NOT NULL REFERENCES acciones(id),
     usuario_email TEXT,
     evento TEXT NOT NULL,
     detalle TEXT,
     creado_en TIMESTAMPTZ NOT NULL
   );
   CREATE INDEX idx_historial_accion ON historial(accion_id);
   CREATE INDEX idx_historial_proyecto ON historial(proyecto_id, id);
   CREATE FUNCTION historial_inmutable() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
     BEGIN RAISE EXCEPTION 'el historial no se puede modificar ni borrar'; END $$;
   CREATE TRIGGER historial_inmutable BEFORE UPDATE OR DELETE OR TRUNCATE ON historial
     FOR EACH STATEMENT EXECUTE FUNCTION historial_inmutable();

   CREATE TABLE sprints (
     id TEXT PRIMARY KEY,
     orden BIGINT GENERATED ALWAYS AS IDENTITY,
     proyecto_id TEXT NOT NULL REFERENCES proyectos(id),
     nombre TEXT NOT NULL,
     -- Días "AAAA-MM-DD", sin hora ni zona.
     inicio TEXT NOT NULL,
     fin TEXT NOT NULL,
     alcance JSONB NOT NULL,
     resumen TEXT,
     resumen_en TIMESTAMPTZ
   );
   CREATE INDEX idx_sprints_proyecto ON sprints(proyecto_id, inicio);
   CREATE TABLE mensajes (
     id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     proyecto_id TEXT NOT NULL REFERENCES proyectos(id),
     usuario_id TEXT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
     pregunta TEXT NOT NULL,
     respuesta TEXT NOT NULL,
     tareas JSONB NOT NULL,
     creado_en TIMESTAMPTZ NOT NULL
   );
   CREATE INDEX idx_mensajes ON mensajes(proyecto_id, usuario_id, id);

   ALTER TABLE proyectos ENABLE ROW LEVEL SECURITY;
   ALTER TABLE auditorias ENABLE ROW LEVEL SECURITY;
   ALTER TABLE acciones ENABLE ROW LEVEL SECURITY;
   ALTER TABLE usuarios ENABLE ROW LEVEL SECURITY;
   ALTER TABLE sesiones ENABLE ROW LEVEL SECURITY;
   ALTER TABLE historial ENABLE ROW LEVEL SECURITY;
   ALTER TABLE sprints ENABLE ROW LEVEL SECURITY;
   ALTER TABLE mensajes ENABLE ROW LEVEL SECURITY;`,
  `ALTER TABLE proyectos ADD COLUMN ajustes JSONB NOT NULL DEFAULT '{}'`,
  `ALTER TABLE acciones DROP CONSTRAINT acciones_estado_check;
   ALTER TABLE acciones ADD CONSTRAINT acciones_estado_check
     CHECK (estado IN ('PENDIENTE', 'EJECUTANDO', 'APLICADA', 'SIMULADA', 'FALLIDA', 'RECHAZADA', 'OBSOLETA'))`,
  // Una fila por tarea y día: sirve de reserva para que dos procesos no la repitan.
  `CREATE TABLE tareas_programadas (
     proyecto_id TEXT NOT NULL REFERENCES proyectos(id),
     tarea TEXT NOT NULL,
     dia TEXT NOT NULL,
     estado TEXT NOT NULL CHECK (estado IN ('EN_CURSO', 'COMPLETADA', 'FALLIDA', 'OMITIDA')),
     intentos INTEGER NOT NULL,
     detalle TEXT,
     desde TIMESTAMPTZ NOT NULL,
     PRIMARY KEY (proyecto_id, tarea, dia)
   );
   ALTER TABLE tareas_programadas ENABLE ROW LEVEL SECURITY`,
  // Un plan existe antes que su proyecto: el tablero se crea al aprobarlo.
  `CREATE TABLE planes (
     id TEXT PRIMARY KEY,
     orden BIGINT GENERATED ALWAYS AS IDENTITY,
     proyecto_id TEXT UNIQUE REFERENCES proyectos(id),
     email_gestor TEXT NOT NULL,
     contenido JSONB NOT NULL,
     version INTEGER NOT NULL DEFAULT 1,
     aprobado_en TIMESTAMPTZ,
     aprobado_por TEXT,
     creado_en TIMESTAMPTZ NOT NULL,
     actualizado_en TIMESTAMPTZ NOT NULL
   );
   ALTER TABLE planes ENABLE ROW LEVEL SECURITY`,
  // `creacion` guarda los ID de lo ya creado: permite continuar tras un corte sin duplicar.
  `ALTER TABLE planes
     ADD COLUMN creacion JSONB,
     ADD COLUMN creacion_estado TEXT CHECK (creacion_estado IN ('CREANDO', 'FALLIDA', 'CREADO')),
     ADD COLUMN creacion_turno TEXT,
     ADD COLUMN creacion_en TIMESTAMPTZ`,
  // Una fila por persona y envío: se reserva antes de enviar, para no escribir dos veces a nadie.
  `CREATE TABLE correos_equipo (
     proyecto_id TEXT NOT NULL REFERENCES proyectos(id),
     lote TEXT NOT NULL,
     persona TEXT NOT NULL,
     nombre TEXT NOT NULL,
     tipo TEXT NOT NULL,
     estado TEXT NOT NULL CHECK (estado IN ('ENVIANDO', 'ENVIADO', 'FALLIDO')),
     error TEXT,
     usuario_email TEXT,
     fecha TIMESTAMPTZ NOT NULL,
     PRIMARY KEY (proyecto_id, lote, persona)
   );
   ALTER TABLE correos_equipo ENABLE ROW LEVEL SECURITY`,
  // Cada vez que se mueven las fechas de un proyecto para adaptarlas a cómo va.
  `CREATE TABLE replanes (
     id TEXT PRIMARY KEY,
     orden BIGINT GENERATED ALWAYS AS IDENTITY,
     proyecto_id TEXT NOT NULL REFERENCES proyectos(id),
     estado TEXT NOT NULL CHECK (estado IN ('APLICANDO', 'COMPLETADO', 'INCOMPLETO')),
     cambios JSONB NOT NULL,
     hechos INTEGER NOT NULL DEFAULT 0,
     entrega_antes TEXT,
     entrega TEXT,
     error TEXT,
     usuario_email TEXT NOT NULL,
     creado_en TIMESTAMPTZ NOT NULL,
     actualizado_en TIMESTAMPTZ NOT NULL
   );
   CREATE INDEX replanes_proyecto ON replanes (proyecto_id, orden);
   ALTER TABLE replanes ENABLE ROW LEVEL SECURITY`,
  // Cuánto gasta la IA. Sin los textos: pueden llevar datos del proyecto.
  `CREATE TABLE consultas_ia (
     id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     proyecto_id TEXT REFERENCES proyectos(id) ON DELETE SET NULL,
     operacion TEXT NOT NULL,
     agente TEXT NOT NULL,
     proveedor TEXT NOT NULL,
     modelo TEXT NOT NULL,
     tokens_entrada INTEGER,
     tokens_salida INTEGER,
     ms INTEGER NOT NULL,
     ok BOOLEAN NOT NULL,
     fecha TIMESTAMPTZ NOT NULL
   );
   CREATE INDEX consultas_ia_fecha ON consultas_ia (fecha);
   ALTER TABLE consultas_ia ENABLE ROW LEVEL SECURITY`,
];
