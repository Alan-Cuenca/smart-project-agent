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
  SIMULADA: { texto: 'Simulada', tono: 'neutro' },
  FALLIDA: { texto: 'No se pudo aplicar', tono: 'mal' },
  RECHAZADA: { texto: 'Rechazada', tono: 'neutro' },
  OBSOLETA: { texto: 'Obsoleta', tono: 'neutro' },
};

export const EVENTOS = {
  PROPUESTA: 'Propuesta creada',
  EDITADA: 'Ajustada',
  APROBADA: 'Aprobada',
  APLICADA: 'Aplicada en el tablero',
  SIMULADA: 'Simulada, sin cambiar el tablero',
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

/** Sin zona se usa la de quien mira; las fechas de las tareas llevan la del proyecto. */
export const fecha = (iso, zona) =>
  new Date(iso).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric', timeZone: zona });

export const fechaHora = (iso) =>
  new Date(iso).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' });

/** ISO -> valor de <input type="date">. El formato sueco es justo AAAA-MM-DD. */
export const aCampoFecha = (iso, zona) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: zona });

const DIA = 24 * 60 * 60 * 1000;

/** Días de calendario hasta una fecha; negativo si ya pasó. */
export const diasHasta = (iso, ahora = new Date(), zona) =>
  (Date.parse(aCampoFecha(iso, zona)) - Date.parse(aCampoFecha(ahora, zona))) / DIA;

/**
 * Tareas abiertas que piden atención, de más a menos urgente, con sus motivos.
 * Una misma tarea puede tener varios motivos, pero aparece una sola vez.
 */
export function tareasConAtencion(tareas, ahora = new Date(), zona, diasAviso = 7) {
  return tareas
    .filter((t) => t.estado !== 'hecho')
    .map((tarea) => {
      const dias = tarea.fechaLimite ? diasHasta(tarea.fechaLimite, ahora, zona) : null;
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

export const SEVERIDADES = {
  CRITICA: { texto: 'Crítica', tono: 'mal' },
  ALTA: { texto: 'Alta', tono: 'mal' },
  MEDIA: { texto: 'Media', tono: 'aviso' },
  INFO: { texto: 'Información', tono: 'neutro' },
};

/** Alertas que se pueden apagar en Ajustes. */
export const ALERTAS = {
  ENTREGA_VENCIDA: 'La fecha de entrega pasó y quedan tareas',
  TAREAS_VENCIDAS: 'Tareas vencidas',
  FUERA_DE_PLAZO: 'Tareas que vencen después de la entrega',
  VENCEN_PRONTO: 'Tareas a punto de vencer',
  SIN_RESPONSABLE: 'Tareas sin responsable',
  REVISOR_ASIGNADO: 'Tareas asignadas a quien no recibe tareas',
  MIEMBRO_SIN_CONFIGURAR: 'Personas del tablero sin rol',
  CI_FALLIDO: 'CI fallido en la rama principal',
  REPOSITORIO_INACTIVO: 'Repositorio sin commits recientes',
  FUNCIONALIDADES_EN_FASE_DE_PRUEBAS: 'Funciones nuevas durante la fase de pruebas',
  CONCENTRACION_DE_COMMITS: 'Una persona concentra los commits',
};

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
