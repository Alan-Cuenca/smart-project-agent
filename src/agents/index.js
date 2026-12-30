import { analizarPlanificacion } from './ejecutor.js';
import { revisarPropuesta } from './revisor.js';
import { evaluarAprobacion } from './aprobador.js';
import { redactarResumenSprint, responderPregunta } from './conversacion.js';
import * as simulados from './simulados.js';

export { estadoIA } from './modelo.js';

const conIA = { analizarPlanificacion, revisarPropuesta, evaluarAprobacion, responderPregunta, redactarResumenSprint };

/** Los datos de demostración no necesitan IA; todo lo demás usa la que esté configurada (ver modelo.js). */
export const agentesPara = (proyecto) => (proyecto.fuente.tipo === 'demo' ? simulados : conIA);
