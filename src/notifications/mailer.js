import nodemailer from 'nodemailer';
import { escapar } from './html.js';

/**
 * Crea y retorna el transportador de Nodemailer configurado con variables de entorno.
 * @returns {nodemailer.Transporter}
 */
export const createTransporter = () => {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
};

/** Construye el correo con las propuestas pendientes. */
export const generarHtmlAprobacion = ({ projectName, overallRisk, executiveSummary, acciones, baseUrl }) => {
  const getBadgeColor = (risk) => {
    switch (risk?.toUpperCase()) {
      case 'CRITICO': return '#dc2626';
      case 'ALTO': return '#ea580c';
      case 'MEDIO': return '#d97706';
      default: return '#16a34a';
    }
  };

  const riskColor = getBadgeColor(overallRisk);

  const actionCardsHtml = acciones.map((item) => {
    const enlace = `${baseUrl}/propuestas/${encodeURIComponent(item.id)}`;
    const impactColor = getBadgeColor(item.impacto);

    return `
      <div style="background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 10px; margin-bottom: 24px; overflow: hidden; box-shadow: 0 2px 4px rgba(0,0,0,0.04);">
        <!-- Encabezado de la Tarjeta -->
        <div style="background-color: #f8fafc; padding: 14px 20px; border-bottom: 1px solid #e2e8f0; display: flex; justify-content: space-between; align-items: center;">
          <strong style="color: #0f172a; font-size: 16px;">📌 [${escapar(item.codigo)}] ${escapar(item.tareaNombre)}</strong>
          <span style="background-color: ${impactColor}; color: #ffffff; font-size: 11px; font-weight: bold; padding: 3px 10px; border-radius: 9999px; text-transform: uppercase;">
            Impacto: ${escapar(item.impacto)}
          </span>
        </div>

        <div style="padding: 20px;">
          <!-- Problema -->
          <div style="margin-bottom: 14px;">
            <span style="font-size: 12px; font-weight: bold; color: #64748b; text-transform: uppercase; letter-spacing: 0.5px;">Problema Detectado</span>
            <p style="margin: 4px 0 0 0; color: #334155; font-size: 14px; line-height: 1.5;">${escapar(item.problema)}</p>
          </div>

          <!-- Acción Recomendada -->
          <div style="margin-bottom: 14px; background-color: #f0fdf4; border-left: 4px solid #16a34a; padding: 12px 14px; border-radius: 4px;">
            <span style="font-size: 12px; font-weight: bold; color: #166534; text-transform: uppercase; letter-spacing: 0.5px;">Acción Correctiva Propuesta</span>
            <p style="margin: 4px 0 0 0; color: #14532d; font-size: 14px; line-height: 1.5; font-weight: 500;">${escapar(item.recomendacion)}</p>
          </div>

          <!-- Justificación Técnica -->
          <div style="margin-bottom: 20px;">
            <span style="font-size: 12px; font-weight: bold; color: #64748b; text-transform: uppercase; letter-spacing: 0.5px;">Justificación Técnica</span>
            <p style="margin: 4px 0 0 0; color: #475569; font-size: 13px; line-height: 1.5; font-style: italic;">"${escapar(item.justificacion)}"</p>
          </div>

          <!-- Cambio exacto -->
          <div style="margin-bottom: 20px; font-size: 12px; color: #475569; background-color: #f1f5f9; padding: 8px 12px; border-radius: 6px;">
            <strong>Antes:</strong> ${escapar(item.antes)}<br>
            <strong>Cambio propuesto:</strong> ${escapar(item.cambio)}
          </div>

          <!-- Abre la propuesta; la decisión se confirma allí, con sesión iniciada -->
          <div style="border-top: 1px solid #f1f5f9; padding-top: 16px; text-align: center;">
            <a href="${escapar(enlace)}" 
               style="background-color: #166534; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 6px; font-weight: bold; font-size: 14px; display: inline-block;">
              Revisar propuesta
            </a>
          </div>
        </div>
      </div>
    `;
  }).join('');

  return `
  <!DOCTYPE html>
  <html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Solicitud de Aprobación - ${escapar(projectName)}</title>
  </head>
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 24px; color: #1e293b;">
    <div style="max-width: 650px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #e2e8f0; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
      
      <!-- Banner Superior -->
      <div style="background-color: #0f172a; padding: 28px; text-align: center;">
        <span style="color: #38bdf8; font-size: 12px; font-weight: bold; text-transform: uppercase; letter-spacing: 1.5px;">Smart Project Agent • Human-in-the-Loop</span>
        <h1 style="color: #ffffff; margin: 8px 0 0 0; font-size: 22px; font-weight: 700;">Solicitud de Autorización de Cambios</h1>
        <p style="color: #94a3b8; margin: 6px 0 0 0; font-size: 14px;">Proyecto: <strong>${escapar(projectName)}</strong></p>
      </div>

      <!-- Cuerpo del Mensaje -->
      <div style="padding: 28px;">
        
        <!-- Estado y Riesgo -->
        <div style="background-color: #f1f5f9; border-radius: 8px; padding: 16px; margin-bottom: 24px; display: flex; align-items: center; justify-content: space-between;">
          <div>
            <span style="font-size: 12px; color: #64748b; font-weight: 600; text-transform: uppercase;">Diagnóstico General:</span>
            <p style="margin: 2px 0 0 0; font-size: 14px; color: #1e293b; font-weight: 500;">${escapar(executiveSummary)}</p>
          </div>
          <div style="text-align: right; margin-left: 12px;">
            <span style="background-color: ${riskColor}; color: #ffffff; font-size: 12px; font-weight: bold; padding: 4px 12px; border-radius: 9999px;">
              RIESGO: ${escapar(overallRisk)}
            </span>
          </div>
        </div>

        <!-- Política de Gobernanza -->
        <div style="border: 1px dashed #cbd5e1; background-color: #fafafa; border-radius: 8px; padding: 12px 16px; margin-bottom: 28px; font-size: 12px; color: #475569; line-height: 1.5;">
          🔒 <strong>Regla de Gobernanza Activa:</strong> Ningún cambio ha sido aplicado aún en el tablero. Abre cada propuesta para aprobarla o rechazarla; se te pedirá iniciar sesión.
        </div>

        <h2 style="font-size: 16px; color: #0f172a; margin-bottom: 16px; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px;">
          Propuestas Pendientes de Decisión (${acciones.length}):
        </h2>

        ${actionCardsHtml}

      </div>

      <!-- Pie de Página -->
      <div style="background-color: #f8fafc; padding: 16px; text-align: center; border-top: 1px solid #e2e8f0; font-size: 12px; color: #94a3b8;">
        Smart Project Agent • Automatización Segura con Verificación Humana<br>
        Generado automáticamente a las ${new Date().toLocaleString()}
      </div>

    </div>
  </body>
  </html>
  `;
};

/**
 * Envía al gestor las propuestas ya guardadas, con un enlace para revisar cada una.
 */
export async function enviarSolicitudAprobacion(proyecto, dictamen, acciones) {
  const baseUrl = process.env.APP_BASE_URL || `http://localhost:${process.env.PORT || 3000}`;
  const info = await createTransporter().sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER || 'no-reply@smart-project-agent.local',
    to: proyecto.emailGestor,
    subject: dictamen.emailSubject || `[Acción Requerida] Aprobación de Cambios para ${proyecto.nombre}`,
    html: generarHtmlAprobacion({
      projectName: proyecto.nombre,
      overallRisk: dictamen.overallRisk,
      executiveSummary: dictamen.executiveSummary,
      acciones,
      baseUrl,
    }),
    text: `${dictamen.emailBodyMarkdown}\n\nRevisa las propuestas en ${baseUrl}/`,
  });
  console.log(`[Mailer] Solicitud de aprobación enviada (ID: ${info.messageId}, propuestas: ${acciones.length}).`);
  return info;
}

/** Envío genérico de alertas. */
export const sendProjectAlert = async ({ proyecto, subject, text, html }) => {
  const recipient = proyecto?.emailGestor;
  if (!recipient) {
    throw new Error('El proyecto no tiene correo del gestor.');
  }

  const projectName = proyecto.nombre;
  const fullSubject = `[${projectName} Alert] ${subject}`;
  const transporter = createTransporter();

  const mailOptions = {
    from: process.env.SMTP_FROM || process.env.SMTP_USER || 'no-reply@smart-project-agent.local',
    to: recipient,
    subject: fullSubject,
    text: text || 'No details provided.',
    html: html || `<p>${escapar(text || 'No details provided.')}</p>`,
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log(`[Mailer] Alert sent successfully to ${recipient} (Message ID: ${info.messageId})`);
    return info;
  } catch (error) {
    console.error(`[Mailer] Failed to send alert email to ${recipient}:`, error.message);
    throw error;
  }
};
