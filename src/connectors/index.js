import * as github from './github.js';
import * as gitlab from './gitlab.js';
import * as jira from './jira.js';
import * as trello from './trello.js';
import * as trelloTablero from './trelloTablero.js';
import * as demo from './demo.js';

/**
 * Registro de conectores de tareas. Para añadir una aplicación:
 *   1. Crea `src/connectors/<app>.js` con `esquemaConfig` (Zod) y una clase con:
 *        - tipo: string
 *        - capacidades: subconjunto de TIPOS_ACCION
 *        - obtenerDatos(): datos con el formato DatosOrigenSchema
 *        - aplicarAccion(accion): aplica una acción genérica o lanza un error
 *      Opcional: obtenerCambios(), para los informes, si la fecha de cierre no viene con la tarea:
 *        [{ tareaId, fecha, completada?: boolean, columnaId?: string }]
 *      Opcional: reprogramar(tareaId, { inicio?, limite }), para replanificar proyectos nacidos de un plan.
 *   2. Regístrala aquí. Opcional: `listarTableros()` para elegir de una lista al conectar,
 *      y `disponible()` para avisar de que faltan sus credenciales. Para crear tableros desde
 *      un plan, `crearTablero()` y `leerCuenta()` (ver trelloTablero.js).
 * Ni los agentes ni el flujo necesitan cambios.
 */
const CONECTORES = {
  trello: {
    nombre: 'Trello',
    Clase: trello.ConectorTrello,
    esquemaConfig: trello.esquemaConfig,
    listarTableros: trello.listarTableros,
    disponible: trello.credencialesConfiguradas,
    crearTablero: trelloTablero.crearTablero,
    leerCuenta: trelloTablero.leerCuenta,
    // Datos que pide el formulario de conexión.
    campos: [{ nombre: 'tableroId', etiqueta: 'Enlace o ID del tablero', esTablero: true }],
  },
  github: {
    nombre: 'GitHub Issues',
    Clase: github.ConectorGitHub,
    esquemaConfig: github.esquemaConfig,
    listarTableros: github.listarTableros,
    disponible: github.credencialesConfiguradas,
    campos: [{
      nombre: 'repositorio', etiqueta: 'Enlace o nombre del repositorio', esTablero: true, etiquetaLista: 'Repositorio',
    }],
  },
  gitlab: {
    nombre: 'GitLab Issues',
    Clase: gitlab.ConectorGitLab,
    esquemaConfig: gitlab.esquemaConfig,
    listarTableros: gitlab.listarTableros,
    disponible: gitlab.credencialesConfiguradas,
    campos: [{ nombre: 'proyecto', etiqueta: 'Enlace o ruta del proyecto', esTablero: true, etiquetaLista: 'Proyecto' }],
  },
  jira: {
    nombre: 'Jira',
    Clase: jira.ConectorJira,
    esquemaConfig: jira.esquemaConfig,
    listarTableros: jira.listarTableros,
    disponible: jira.credencialesConfiguradas,
    campos: [{ nombre: 'proyecto', etiqueta: 'Clave o enlace del proyecto', esTablero: true, etiquetaLista: 'Proyecto' }],
  },
  demo: { nombre: 'Datos de demostración', Clase: demo.ConectorDemo, esquemaConfig: demo.esquemaConfig },
};

const buscar = (tipo) => {
  if (!Object.hasOwn(CONECTORES, tipo)) {
    throw new Error(`Conector desconocido: "${tipo}". Disponibles: ${Object.keys(CONECTORES).join(', ')}`);
  }
  return CONECTORES[tipo];
};

export const listarConectores = () =>
  Object.entries(CONECTORES).map(([tipo, { nombre, campos = [], listarTableros, disponible }]) => ({
    tipo, nombre, campos, listaTableros: Boolean(listarTableros), disponible: disponible?.() ?? true,
  }));

export const listarTableros = async (tipo) => (await buscar(tipo).listarTableros?.()) ?? [];

/** Aplicaciones en las que se puede crear el tablero de un plan. */
export const listarCreadores = () => Object.entries(CONECTORES).filter(([, c]) => c.crearTablero)
  .map(([tipo, { nombre, disponible }]) => ({ tipo, nombre, disponible: disponible() }));
export const leerCuenta = (tipo) => buscar(tipo).leerCuenta();
export const crearTableroEn = (tipo, ...args) => buscar(tipo).crearTablero(...args);

export const esTipoValido = (tipo) => Object.hasOwn(CONECTORES, tipo);

/** Valida la configuración de una fuente sin conectarse a ella. */
export const validarConfigFuente = (tipo, config) => buscar(tipo).esquemaConfig.parse(config);

export const crearConector = ({ tipo, config }, opciones) => new (buscar(tipo).Clase)(config, opciones);

/** Conector de un proyecto. La zona importa en las aplicaciones que guardan solo el día de cada fecha. */
export const conectorDe = ({ fuente, ajustes }) => crearConector(fuente, { zona: ajustes?.zona ?? undefined });
