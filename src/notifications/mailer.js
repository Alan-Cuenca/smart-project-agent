import nodemailer from 'nodemailer';
import { enSimulacion } from '../core/simulacion.js';
import { correoAuditoria, correoSemanal } from './plantillas.js';

export const correoConfigurado = () => Boolean(process.env.SMTP_HOST?.trim() || process.env.SMTP_USER?.trim());

/** Dirección de los enlaces: debe abrirse desde donde el gestor lea el correo. */
const direccionBase = () => (process.env.APP_BASE_URL?.trim() || `http://localhost:${process.env.PORT || 3000}`).replace(/\/+$/, '');

const crearTransporte = (extra) => nodemailer.createTransport({
  ...extra,
  host: process.env.SMTP_HOST?.trim() || 'smtp.gmail.com',
  port: Number(process.env.SMTP_PORT) || 587,
  secure: process.env.SMTP_SECURE === 'true',
  // Un servidor de correo local puede no pedir usuario.
  auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  // Los límites de nodemailer son de varios minutos y dejarían la tarea programada esperando.
  connectionTimeout: 20_000,
  greetingTimeout: 20_000,
  socketTimeout: 60_000,
});

/** Abre una conexión para enviar varios correos seguidos. Hay que cerrarla al terminar. */
export function abrirEnvios() {
  if (!correoConfigurado()) throw new Error('No hay correo configurado: completa las variables SMTP_*.');
  const transporte = crearTransporte({ pool: true, maxConnections: 1 });
  return {
    enviar: ({ para, responderA, asunto, html, texto }) => transporte.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER || 'no-reply@smart-project-agent.local',
      to: para, replyTo: responderA, subject: asunto, html, text: texto,
    }),
    cerrar: () => transporte.close(),
  };
}

async function enviar(proyecto, { asunto, ...contenido }) {
  const envios = abrirEnvios();
  try {
    await envios.enviar({ para: proyecto.emailGestor, asunto, ...contenido });
  } finally {
    envios.cerrar();
  }
  console.log(`[Correo] [${proyecto.nombre}] Enviado al gestor: ${asunto}`);
}

/** Avisa al gestor del resultado de una auditoría, con un enlace para revisar cada propuesta. */
export const enviarResultadoAuditoria = (proyecto, { dictamen, acciones, alertas }) =>
  enviar(proyecto, correoAuditoria({ proyecto, dictamen, acciones, alertas, simulacion: enSimulacion(proyecto), baseUrl: direccionBase() }));

export const enviarInformeSemanal = (proyecto, semana) =>
  enviar(proyecto, correoSemanal({ proyecto, semana, baseUrl: direccionBase() }));
