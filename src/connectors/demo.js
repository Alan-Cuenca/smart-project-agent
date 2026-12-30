import { z } from 'zod';

export const esquemaConfig = z.object({}).default({});

const DIA = 24 * 60 * 60 * 1000;
const hace = (dias) => new Date(new Date().setHours(10, 0, 0, 0) - dias * DIA).toISOString();

/** Fechas ancladas al día, para que no cambien solas entre dos lecturas. */
export function crearTareasDemo() {
  const hoy = new Date().setHours(23, 59, 0, 0);
  const tarea = (id, nombre, columnaId, responsablesIds, dias) => ({
    id, nombre, columnaId, responsablesIds,
    creadaEn: hace(12),
    referencias: [`DEMO-${id.slice(1)}`],
    fechaLimite: dias === null ? null : new Date(hoy + dias * DIA).toISOString(),
  });
  return [
    tarea('t1', 'Diseñar pantalla de inicio', 'c4', ['p1'], -10),
    tarea('t2', 'Crear API de pedidos', 'c2', ['p1'], -4),
    tarea('t3', 'Integrar pasarela de pagos', 'c2', ['p1'], 3),
    tarea('t4', 'Pruebas de inicio de sesión', 'c3', ['p2'], 1),
    tarea('t5', 'Documentar despliegue', 'c1', [], 6),
    tarea('t6', 'Definir métricas', 'c1', ['p1'], null),
  ];
}

// Compartidas por todo el proceso: un cambio aprobado se ve en la siguiente auditoría.
let tareasCompartidas = null;
export const reiniciarDemo = () => { tareasCompartidas = null; };

/** Conector con datos ficticios en memoria: permite probar el sistema sin credenciales. */
export class ConectorDemo {
  tipo = 'demo';
  // Sin MOVER, para ejercitar también una aplicación con capacidades limitadas.
  capacidades = ['CAMBIAR_FECHA', 'REASIGNAR', 'COMENTAR'];
  #tareas;

  constructor(config, { tareas = (tareasCompartidas ??= crearTareasDemo()) } = {}) {
    this.#tareas = tareas;
  }

  async obtenerDatos() {
    return structuredClone({
      tablero: { id: 'demo', nombre: 'Tienda en línea (demo)' },
      columnas: [
        { id: 'c1', nombre: 'Por hacer' },
        { id: 'c2', nombre: 'En progreso' },
        { id: 'c3', nombre: 'Revisión' },
        { id: 'c4', nombre: 'Hecho' },
      ],
      personas: [
        { id: 'p1', nombre: 'Persona A' },
        { id: 'p2', nombre: 'Persona B' },
        { id: 'p3', nombre: 'Persona C' },
      ],
      tareas: this.#tareas,
    });
  }

  async obtenerCambios() {
    return [{ tareaId: 't1', fecha: hace(3), columnaId: 'c4' }];
  }

  async aplicarAccion(accion) {
    const tarea = this.#tareas.find((t) => t.id === accion.tareaId);
    if (!tarea) throw new Error(`[Demo] La tarea ${accion.tareaId} no existe`);
    if (accion.tipo === 'CAMBIAR_FECHA') tarea.fechaLimite = accion.fechaLimite;
    else if (accion.tipo === 'REASIGNAR') tarea.responsablesIds = accion.responsablesIds;
    else if (accion.tipo !== 'COMENTAR') throw new Error(`[Demo] Acción no soportada: ${accion.tipo}`);
  }
}
