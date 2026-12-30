export const ESTADOS_TAREA = {
  pendiente: 'Pendiente',
  en_curso: 'En curso',
  en_revision: 'En revisión',
  hecho: 'Hecho',
};

export const ESTADOS_PROPUESTA = {
  PENDIENTE: { texto: 'Pendiente', tono: 'aviso' },
  EJECUTANDO: { texto: 'Aplicando', tono: 'aviso' },
  APLICADA: { texto: 'Aplicada', tono: 'bien' },
  FALLIDA: { texto: 'No se pudo aplicar', tono: 'mal' },
  RECHAZADA: { texto: 'Rechazada', tono: 'neutro' },
  OBSOLETA: { texto: 'Obsoleta', tono: 'neutro' },
};

export const EVENTOS = {
  PROPUESTA: 'Propuesta creada',
  EDITADA: 'Ajustada',
  APROBADA: 'Aprobada',
  APLICADA: 'Aplicada en el tablero',
  FALLIDA: 'No se pudo aplicar',
  RECHAZADA: 'Rechazada',
  OBSOLETA: 'Marcada como obsoleta',
};

export const NIVELES = {
  BAJO: { texto: 'bajo', tono: 'bien' },
  MEDIO: { texto: 'medio', tono: 'aviso' },
  ALTO: { texto: 'alto', tono: 'mal' },
  CRITICO: { texto: 'crítico', tono: 'mal' },
};

export const porDecidir = (propuesta) => ['PENDIENTE', 'FALLIDA'].includes(propuesta.estado);

export const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

export const fecha = (iso) =>
  new Date(iso).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' });

export const fechaHora = (iso) =>
  new Date(iso).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' });

/** ISO -> valor de <input type="date"> en la zona de quien mira. */
export const aCampoFecha = (iso) => {
  const d = new Date(iso);
  const dos = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
};

const medianoche = (valor) => new Date(valor).setHours(0, 0, 0, 0);
const DIA = 24 * 60 * 60 * 1000;

/** Días de calendario hasta una fecha; negativo si ya pasó. */
export const diasHasta = (iso, ahora = new Date()) => Math.round((medianoche(iso) - medianoche(ahora)) / DIA);

/**
 * Tareas abiertas que piden atención, de más a menos urgente, con sus motivos.
 * Una misma tarea puede tener varios motivos, pero aparece una sola vez.
 */
export function tareasConAtencion(tareas, ahora = new Date(), diasAviso = 7) {
  return tareas
    .filter((t) => t.estado !== 'hecho')
    .map((tarea) => {
      const dias = tarea.fechaLimite ? diasHasta(tarea.fechaLimite, ahora) : null;
      const motivos = [];
      if (tarea.retrasada) {
        motivos.push({ tono: 'mal', texto: dias === 0 ? 'Venció hoy' : `${plural(-dias, 'día', 'días')} de retraso` });
      } else if (dias !== null && dias <= diasAviso) {
        motivos.push({ tono: 'aviso', texto: dias === 0 ? 'Vence hoy' : `Vence en ${plural(dias, 'día', 'días')}` });
      }
      if (tarea.responsables.length === 0) motivos.push({ tono: 'neutro', texto: 'Sin responsable' });
      return { tarea, dias, motivos };
    })
    .filter(({ motivos }) => motivos.length > 0)
    .sort((a, b) => (a.dias ?? Infinity) - (b.dias ?? Infinity) || 0);
}

export const DISCREPANCIAS = {
  HECHA_SIN_FUSIONAR: { texto: 'Hecha sin fusionar', tono: 'mal' },
  FUSIONADA_SIN_CERRAR: { texto: 'Fusionada sin cerrar', tono: 'aviso' },
  PENDIENTE_CON_CODIGO: { texto: 'Pendiente con código', tono: 'aviso' },
  SIN_MOVIMIENTO: { texto: 'Sin movimiento', tono: 'aviso' },
  PR_ESTANCADO: { texto: 'PR o MR estancado', tono: 'aviso' },
  PR_SIN_TAREA: { texto: 'PR o MR sin tarea', tono: 'neutro' },
  ISSUE_SIN_TAREA: { texto: 'Issue sin tarea', tono: 'neutro' },
};

// Los informes usan días "AAAA-MM-DD"; `new Date` los tomaría como UTC y podría mostrar el anterior.
const desdeDia = (valor) => { const [a, m, d] = valor.split('-').map(Number); return new Date(a, m - 1, d); };
export const dia = (valor) => fecha(desdeDia(valor));
export const diaCorto = (valor) => desdeDia(valor).toLocaleDateString('es', { day: 'numeric', month: 'short' });

/** Marcas de un eje que empieza en 0: enteras, redondas y con espacio para el máximo. */
export function escala(maximo) {
  const tope = Math.max(1, maximo);
  const bruto = tope / 4;
  const potencia = 10 ** Math.floor(Math.log10(bruto));
  const paso = Math.max(1, [1, 2, 5, 10].map((n) => n * potencia).find((n) => n >= bruto));
  return Array.from({ length: Math.ceil(tope / paso) + 1 }, (_, i) => i * paso);
}

/** Índices de las etiquetas de un eje de `n` puntos: incluye siempre el primero y el último. */
export function posiciones(n, maximo) {
  const cuantas = Math.min(n, maximo);
  if (cuantas === 1) return [0];
  return Array.from({ length: cuantas }, (_, i) => Math.round((i * (n - 1)) / (cuantas - 1)));
}
