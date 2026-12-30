import axios from 'axios';

const POR_PAGINA = 100;

/**
 * Crea la función con la que un conector llama a su aplicación y traduce los errores.
 *
 * @param {Object} opciones
 * @param {string} opciones.nombre - Para los mensajes de error.
 * @param {string} opciones.baseURL
 * @param {Object} opciones.cabeceras
 * @param {Object} [opciones.cliente] - Cliente HTTP alternativo (pruebas).
 * @param {Function} [opciones.leerMensaje] - Extrae el mensaje del cuerpo de un error.
 */
export function crearLlamada({ nombre, baseURL, cabeceras, cliente, leerMensaje = (cuerpo) => cuerpo?.message }) {
  const http = cliente ?? axios.create({ baseURL, timeout: 10000 });
  return async (method, url, { params, data } = {}) => {
    try {
      const respuesta = await http.request({
        method, url, params, data, headers: { accept: 'application/json', 'user-agent': 'smart-project-agent', ...cabeceras },
      });
      return respuesta.data;
    } catch (error) {
      // No se propaga el error original: su configuración incluye las credenciales.
      const { status, data: cuerpo, headers } = error.response ?? {};
      const mensaje = leerMensaje(cuerpo) ?? error.message;
      const fallo = new Error(`[${nombre}] ${method.toUpperCase()} ${url} falló (${status ?? 'red'}): ` +
        (typeof mensaje === 'string' ? mensaje : JSON.stringify(mensaje)));
      // GitHub responde 403 al agotar la cuota de peticiones.
      fallo.status = status === 403 && String(headers?.['x-ratelimit-remaining']) === '0' ? 429 : status;
      throw fallo;
    }
  };
}

/** Recorre las páginas de un listado de GitHub o GitLab. `completo` es false si quedaron resultados sin leer. */
export async function leerPaginas(peticion, url, params, maxPaginas) {
  const elementos = [];
  for (let page = 1; page <= maxPaginas; page++) {
    const pagina = await peticion('get', url, { params: { ...params, per_page: POR_PAGINA, page } });
    elementos.push(...pagina);
    if (pagina.length < POR_PAGINA) return { elementos, completo: true };
  }
  return { elementos, completo: false };
}

/** Algunas aplicaciones responden bien pero ignoran parte del cambio. */
export function exigirAplicado(obtenido, pedido, mensaje) {
  const comparable = (lista) => lista.map((v) => String(v).toLowerCase()).sort().join('\n');
  if (comparable(obtenido) !== comparable(pedido)) throw Object.assign(new Error(mensaje), { status: 403 });
}
