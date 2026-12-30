import { createHash, randomBytes } from 'node:crypto';
import { LARGO_MAXIMO, verificarClave } from './claves.js';

const COOKIE = 'sesion';
const DURACION_MS = 7 * 24 * 60 * 60 * 1000;
const VENTANA_MS = 15 * 60 * 1000;
const MAX_POR_CUENTA = 5;
const MAX_POR_IP = 20;

const resumir = (token) => createHash('sha256').update(token).digest('hex');

export const usaHttps = () => (process.env.APP_BASE_URL ?? '').startsWith('https://');

/**
 * Dirección de quien se conecta. Tras un proxy, `req.ip` es la del proxy y todos compartirían el límite de
 * intentos: CABECERA_IP indica dónde pone la real. Debe ser una que el proxy sobrescriba siempre.
 */
const ipDe = (req) => (process.env.CABECERA_IP && req.get(process.env.CABECERA_IP)) || req.ip;

const opcionesCookie = () => ({
  httpOnly: true,
  // Lax: la sesión llega al abrir el enlace del correo, pero no en formularios de otros sitios.
  sameSite: 'lax',
  secure: usaHttps(),
  path: '/',
});

const leerToken = (req) => (req.headers.cookie ?? '')
  .split(';')
  .map((par) => par.trim().split('='))
  .find(([nombre]) => nombre === COOKIE)?.[1] ?? null;

/** Intentos fallidos recientes, en memoria: basta para un solo servidor. */
function crearLimitador() {
  const fallos = new Map();
  const recientes = (clave) => (fallos.get(clave) ?? []).filter((t) => t > Date.now() - VENTANA_MS);
  return {
    bloqueado: (clave, maximo) => recientes(clave).length >= maximo,
    anotar(clave) {
      for (const k of fallos.keys()) if (recientes(k).length === 0) fallos.delete(k);
      fallos.set(clave, [...recientes(clave), Date.now()]);
    },
    limpiar: (clave) => fallos.delete(clave),
    descontar: (clave) => fallos.set(clave, recientes(clave).slice(0, -1)),
  };
}

export function crearAutenticacion(repos) {
  const limitador = crearLimitador();

  return {
    /** Añade `req.usuario` (o null) a cada petición. */
    async identificar(req, res, next) {
      const token = leerToken(req);
      req.usuario = token ? await repos.sesiones.usuario(resumir(token)) : null;
      next();
    },

    /** @returns {Promise<{usuario: Object}|{error: string}>} */
    async iniciar(req, res, { email, clave }) {
      if (typeof email !== 'string' || typeof clave !== 'string' || clave.length > LARGO_MAXIMO) {
        return { error: 'Correo o contraseña incorrectos.' };
      }
      const ip = ipDe(req);
      const correo = email.trim().toLowerCase();
      const porCuenta = `cuenta:${ip}|${correo}`;
      const porIp = `ip:${ip}`;
      if (limitador.bloqueado(porCuenta, MAX_POR_CUENTA) || limitador.bloqueado(porIp, MAX_POR_IP)) {
        return { error: 'Demasiados intentos. Espera 15 minutos.' };
      }

      // Se anota antes de verificar: así las peticiones simultáneas también cuentan.
      limitador.anotar(porCuenta);
      limitador.anotar(porIp);
      const usuario = await repos.usuarios.porEmail(correo);
      if (!(await verificarClave(clave, usuario?.clave))) return { error: 'Correo o contraseña incorrectos.' };
      limitador.limpiar(porCuenta);
      limitador.descontar(porIp);

      const token = randomBytes(32).toString('base64url');
      await repos.sesiones.crear({
        tokenHash: resumir(token),
        usuarioId: usuario.id,
        expiraEn: new Date(Date.now() + DURACION_MS).toISOString(),
      });
      res.cookie(COOKIE, token, { ...opcionesCookie(), maxAge: DURACION_MS });
      return { usuario };
    },

    async cerrar(req, res) {
      const token = leerToken(req);
      if (token) await repos.sesiones.borrar(resumir(token));
      res.clearCookie(COOKIE, opcionesCookie());
    },
  };
}

/** Rechaza escrituras que un navegador envíe desde otro sitio (CSRF). */
export function exigirMismoOrigen(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const sitio = req.headers['sec-fetch-site'];
  const { origin } = req.headers;
  const mismoHost = () => URL.canParse(origin) && new URL(origin).host === req.headers.host;
  // Sin ninguna de las dos cabeceras no es un navegador, así que no hay sesión ajena que aprovechar.
  const permitido = sitio ? ['same-origin', 'none'].includes(sitio) : !origin || mismoHost();
  if (permitido) return next();
  res.status(403).json({ error: 'Petición rechazada: viene de otro sitio.' });
}
