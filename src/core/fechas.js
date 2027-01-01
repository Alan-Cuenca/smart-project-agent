const DIA_MS = 24 * 60 * 60 * 1000;

export const ZONA_SERVIDOR = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Reutilizados: crear uno cuesta mucho más que usarlo, y un informe da formato a miles de fechas. */
const formatos = new Map();
const formatoDe = (zona) => {
  if (!formatos.has(zona)) {
    formatos.set(zona, new Intl.DateTimeFormat('en-US', {
      timeZone: zona, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }));
  }
  return formatos.get(zona);
};
const partesEn = (fecha, zona) =>
  Object.fromEntries(formatoDe(zona ?? ZONA_SERVIDOR).formatToParts(new Date(fecha)).map((p) => [p.type, p.value]));

export function esZonaValida(zona) {
  try {
    formatoDe(zona);
    return true;
  } catch {
    return false;
  }
}

/** Día "AAAA-MM-DD" de una fecha en la zona indicada o, sin ella, en la del servidor. */
export const aDia = (fecha, zona) => {
  const p = partesEn(fecha, zona);
  return `${p.year.padStart(4, '0')}-${p.month}-${p.day}`;
};

/** Días de calendario entre dos días. En UTC, para que un cambio de hora no reste uno. */
export const diasEntre = (a, b) => (Date.parse(b) - Date.parse(a)) / DIA_MS;

export const sumarDias = (dia, n) => new Date(Date.parse(dia) + n * DIA_MS).toISOString().slice(0, 10);

/** Cuánto se adelanta el reloj de la zona respecto a UTC en ese instante, en milisegundos. */
const desfase = (instante, zona) => {
  const p = partesEn(instante, zona);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(instante / 1000) * 1000;
};

/** Instante en que el reloj de la zona marca ese día y esa hora ("HH:MM"). */
export function instanteEn(dia, hora, zona) {
  const comoUtc = Date.parse(`${dia}T${hora}:00Z`);
  const aproximado = comoUtc - desfase(comoUtc, zona);
  // Segunda pasada: el desfase puede cambiar justo entre ambos instantes (horario de verano).
  return new Date(comoUtc - desfase(aproximado, zona));
}

/** La misma fecha escrita con el reloj de la zona: "2026-12-27T19:00:00-05:00". */
export function enZona(fecha, zona) {
  const instante = Date.parse(fecha);
  const minutos = Math.round(desfase(instante, zona) / 60_000);
  const local = new Date(instante + minutos * 60_000).toISOString().slice(0, 19);
  const dos = (n) => String(n).padStart(2, '0');
  return `${local}${minutos < 0 ? '-' : '+'}${dos(Math.floor(Math.abs(minutos) / 60))}:${dos(Math.abs(minutos) % 60)}`;
}

/** Primer instante del día siguiente. */
export const finDe = (dia, zona) => instanteEn(sumarDias(dia, 1), '00:00', zona).getTime();

export const formatearFecha = (fecha, zona) => new Date(fecha)
  .toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric', timeZone: zona ?? ZONA_SERVIDOR });

/** Para días sueltos "AAAA-MM-DD", que no dependen de ninguna zona. */
export const formatearDia = (dia) => formatearFecha(dia, 'UTC');
