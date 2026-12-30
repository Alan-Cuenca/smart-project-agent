import nodemailer from 'nodemailer';
import { enSimulacion } from '../core/simulacion.js';
import { correoAuditoria, correoSemanal } from './plantillas.js';

export const correoConfigurado = () => Boolean(process.env.SMTP_HOST?.trim() || process.env.SMTP_USER?.trim());

/** Dirección de los enlaces: debe abrirse desde donde el gestor lea el correo. */
const direccionBase = () => (process.env.APP_BASE_URL?.trim() || `http://localhost:${process.env.PORT || 3000}`).replace(/\/+$/, '');

const crearTransporte = () => nodemailer.createTransport({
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

async function enviar(proyecto, { asunto, html, texto }) {
  if (!correoConfigurado()) throw new Error('No hay correo configurado: completa las variables SMTP_*.');
  const transporte = crearTransporte();
  try {
    await transporte.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER || 'no-reply@smart-project-agent.local',
      to: proyecto.emailGestor, subject: asunto, html, text: texto,
    });
  } finally {
    transporte.close();
  }
  console.log(`[Correo] [${proyecto.nombre}] Enviado al gestor: ${asunto}`);
}

/** Avisa al gestor del resultado de una auditoría, con un enlace para revisar cada propuesta. */
export const enviarResultadoAuditoria = (proyecto, { dictamen, acciones, alertas }) =>
  enviar(proyecto, correoAuditoria({ proyecto, dictamen, acciones, alertas, simulacion: enSimulacion(proyecto), baseUrl: direccionBase() }));

export const enviarInformeSemanal = (proyecto, semana) =>
  enviar(proyecto, correoSemanal({ proyecto, semana, baseUrl: direccionBase() }));
