import { randomUUID } from 'node:crypto';
import { crearTableroEn } from '../connectors/index.js';
import { calcularCronograma } from '../core/cronograma.js';
import { instanteEn } from '../core/fechas.js';
import { POR_TAREA } from '../core/modelo.js';
import { NuevoProyectoSchema } from '../core/proyectos.js';
import { omitirPasadas } from './programadas.js';

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

/** Lo que hay que crear, sin decir en qué aplicación: una columna por fase y una tarea por tarea. */
export function definirTablero({ id, plan }, { usuarios = {}, zona }) {
  const cronograma = new Map(calcularCronograma(plan).tareas.map((t) => [t.clave, t]));
  const nombres = (claves, lista) => claves.map((c) => lista.find((e) => e.clave === c).nombre).join(', ');
  const tareas = plan.fases.flatMap((fase) => plan.tareas.filter((t) => t.fase === fase.clave)
    .sort((a, b) => cronograma.get(a.clave).inicio.localeCompare(cronograma.get(b.clave).inicio)));
  return {
    marca: `Creado por Smart Project Agent. Plan ${id}`,
    nombre: plan.nombre,
    descripcion: plan.descripcion,
    columnas: plan.fases.map(({ clave, nombre }) => ({ clave, nombre })),
    usuarios,
    tareas: tareas.map((t) => {
      const { inicio, fin, diasLaborables } = cronograma.get(t.clave);
      return {
        clave: t.clave, nombre: t.nombre, columna: t.fase, responsables: t.responsables,
        // Quien no tiene cuenta en la aplicación solo figura aquí.
        descripcion: [t.descripcion, [
          `Responsables: ${nombres(t.responsables, plan.equipo) || 'sin asignar'}`,
          `Duración: ${plural(diasLaborables, 'día laborable', 'días laborables')}`,
          ...(t.dependeDe.length ? [`Espera a: ${nombres(t.dependeDe, plan.tareas)}`] : []),
        ].join('\n')].filter(Boolean).join('\n\n'),
        inicio: instanteEn(inicio, '09:00', zona).toISOString(),
        fin: instanteEn(fin, '23:59', zona).toISOString(),
      };
    }),
  };
}

const proyectoDe = ({ plan, emailGestor }, { usuarios, zona, programar }, fuente, { columnas }) => NuevoProyectoSchema.parse({
  nombre: plan.nombre,
  emailGestor,
  fuente,
  // Las columnas son fases: cada tarea termina cuando se marca como completada.
  mapaEstados: Object.fromEntries(Object.values(columnas).map((id) => [id, POR_TAREA])),
  ajustes: {
    entrega: plan.entrega,
    zona,
    equipo: Object.fromEntries(Object.entries(usuarios).map(([clave, usuario]) => {
      const { rol, asignable, correo } = plan.equipo.find((p) => p.clave === clave);
      return [`@${usuario.toLowerCase()}`, { rol, asignable, correo }];
    })),
    externos: plan.equipo.filter((p) => p.asignable && !usuarios[p.clave]).map(({ clave, nombre, rol, correo }) => ({ clave, nombre, rol, correo })),
    programacion: { diaria: { activa: programar }, semanal: { activa: programar } },
  },
});

/**
 * Reserva la creación del tablero de un plan aprobado y la deja en marcha. Repetirla tras un
 * corte continúa donde quedó.
 *
 * @param {Object} registro - Plan guardado.
 * @param {Object} opciones
 * @param {string} opciones.tipo - Aplicación.
 * @param {Object<string, string>} opciones.usuarios - Usuario de cada persona en la aplicación.
 * @param {string} opciones.zona
 * @param {boolean} opciones.programar - Activa las auditorías e informes automáticos del proyecto.
 * @param {boolean} [opciones.desdeCero] - Olvida un tablero a medias que ya no existe.
 * @returns {Promise<{registro: Object, fin: Promise<void>}|null>} null si no se puede iniciar:
 *   el plan cambió, ya se está creando o ya está creado.
 */
export async function iniciarTablero(repos, { id, version }, { desdeCero = false, ...opciones }, crear = crearTableroEn) {
  const turno = randomUUID();
  const registro = await repos.planes.reservarCreacion(id, { version, turno, opciones, desdeCero });
  if (!registro) return null;

  const trabajar = async () => {
    let avance = registro.creacion;
    try {
      const fuente = await crear(opciones.tipo, definirTablero(registro, opciones), avance, async (nuevo) => {
        avance = { ...nuevo, error: null, sinTablero: false };
        // Otro proceso puede haber tomado el relevo si este se quedó parado: seguir los dos duplicaría tarjetas.
        if (!await repos.planes.avanzarCreacion(id, { turno, avance })) throw new Error('Otro proceso continuó la creación.');
      });
      const proyecto = await repos.planes.completarCreacion(id, { turno, proyecto: proyectoDe(registro, opciones, fuente, avance) });
      if (proyecto) await omitirPasadas(repos, proyecto);
    } catch (error) {
      console.error(`[Tablero] No se pudo crear el de "${registro.plan.nombre}": ${error.message}`);
      await repos.planes.fallarCreacion(id, { turno, error: error.message, sinTablero: Boolean(error.sinTablero) });
    }
  };
  return { registro, fin: trabajar() };
}
