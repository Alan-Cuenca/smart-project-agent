import { analizarPlanificacion } from './ejecutor.js';
import { revisarPropuesta } from './revisor.js';
import { evaluarAprobacion } from './aprobador.js';
import { redactarResumenSprint, responderPregunta } from './conversacion.js';
import * as simulados from './simulados.js';

const gemini = { analizarPlanificacion, revisarPropuesta, evaluarAprobacion, responderPregunta, redactarResumenSprint };

/** Los datos de demostración no necesitan IA; todo lo demás usa Gemini. */
export const agentesPara = (proyecto) => (proyecto.fuente.tipo === 'demo' ? simulados : gemini);
