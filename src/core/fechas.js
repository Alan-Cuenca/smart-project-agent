const dos = (n) => String(n).padStart(2, '0');

/** Día "AAAA-MM-DD" de una fecha en la zona del servidor; así no se desplaza al guardarlo. */
export const aDia = (fecha) => {
  const d = new Date(fecha);
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
};
