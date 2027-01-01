import { analizarPlanificacion } from './ejecutor.js';
import { revisarPropuesta } from './revisor.js';
import { evaluarAprobacion } from './aprobador.js';
import { redactarResumenSprint, responderPregunta } from './conversacion.js';
import * as simulados from './simulados.js';

export { simulados };

export { estadoIA } from './modelo.js';

/** Los agentes de verdad, también para evaluarlos con datos ficticios. */
export const conIA = { analizarPlanificacion, revisarPropuesta, evaluarAprobacion, responderPregunta, redactarResumenSprint };

/** Los datos de demostración no necesitan IA; todo lo demás usa la que esté configurada (ver modelo.js). */
export const agentesPara = (proyecto) => (proyecto.fuente.tipo === 'demo' ? simulados : conIA);
