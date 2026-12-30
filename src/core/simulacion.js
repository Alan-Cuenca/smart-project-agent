const NO = ['', 'false', '0', 'no', 'off'];

/**
 * Simulación para todo el servidor. Cualquier valor que no sea un "no" claro la activa: ante una errata,
 * es preferible no modificar nada. TRELLO_DRY_RUN es el nombre que tenía antes.
 */
export const simulacionGlobal = () =>
  ['MODO_SIMULACION', 'TRELLO_DRY_RUN'].some((v) => !NO.includes((process.env[v] ?? '').trim().toLowerCase()));

/** Si está activa, aprobar comprueba el cambio pero no lo envía a la aplicación. */
export const enSimulacion = (proyecto) => simulacionGlobal() || proyecto.ajustes.simulacion;
