import cron from 'node-cron';
import { auditarProyecto } from './index.js';
import { sendProjectAlert } from '../notifications/mailer.js';
import { escapar } from '../notifications/html.js';

const HORARIO_POR_DEFECTO = '0 17 * * 5'; // Viernes a las 17:00

/**
 * Audita un proyecto y envía al gestor su reporte semanal, además de
 * las propuestas pendientes de aprobación que haya generado la auditoría.
 */
export async function enviarReporteSemanal(repos, proyecto, opciones = {}) {
  const { snapshot, dictamen } = await auditarProyecto(repos, proyecto, { notificar: true, ...opciones });
  const m = snapshot.metricas;
  await (opciones.enviarAlerta ?? sendProjectAlert)({
    proyecto,
    subject: `📊 [Reporte Semanal] ${m.porcentajeAvance}% completado`,
    html: generarHtmlReporte(proyecto, snapshot, dictamen),
    text: `Resumen semanal de ${proyecto.nombre}: ${m.completadas} completadas, ` +
      `${m.abiertas - m.retrasadas} al día, ${m.retrasadas} retrasadas. Progreso: ${m.porcentajeAvance}%.`,
  });
}

/** Recorre todos los proyectos; el fallo de uno no detiene a los demás. */
export async function ejecutarReportesSemanales(repos, opciones = {}) {
  for (const proyecto of repos.proyectos.listar()) {
    try {
      await enviarReporteSemanal(repos, proyecto, opciones);
    } catch (error) {
      console.error(`[Cron] Falló el reporte de "${proyecto.nombre}": ${error.message}`);
    }
  }
}

export function inicializarCronSemanal(repos, expresion = HORARIO_POR_DEFECTO) {
  const tarea = cron.schedule(expresion, () => ejecutarReportesSemanales(repos));
  console.log(`[Cron] Reporte semanal programado ("${expresion}").`);
  return tarea;
}

function generarHtmlReporte(proyecto, snapshot, dictamen) {
  const m = snapshot.metricas;
  const columnasHtml = m.porColumna
    .map((c) => `<li><strong>${escapar(c.nombre)}:</strong> ${c.total} tarea(s)</li>`)
    .join('');

  return `
  <!DOCTYPE html>
  <html>
  <head>
    <meta charset="utf-8">
    <title>Reporte Semanal</title>
  </head>
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 24px; color: #1e293b;">
    <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; overflow: hidden;">
      
      <div style="background-color: #0f172a; padding: 24px; text-align: center; color: #ffffff;">
        <h1 style="margin: 0; font-size: 20px;">Resumen Semanal de Proyecto</h1>
        <p style="margin: 6px 0 0 0; color: #94a3b8; font-size: 14px;">${escapar(proyecto.nombre)}</p>
      </div>

      <div style="padding: 24px;">
        
        <!-- Métricas Clave -->
        <div style="display: flex; justify-content: space-between; margin-bottom: 24px; background: #f1f5f9; padding: 16px; border-radius: 8px;">
          <div style="text-align: center; flex: 1;">
            <span style="font-size: 22px; font-weight: bold; color: #16a34a;">${m.completadas}</span><br>
            <span style="font-size: 11px; color: #64748b; text-transform: uppercase;">Completadas</span>
          </div>
          <div style="text-align: center; flex: 1; border-left: 1px solid #cbd5e1; border-right: 1px solid #cbd5e1;">
            <span style="font-size: 22px; font-weight: bold; color: #2563eb;">${m.abiertas - m.retrasadas}</span><br>
            <span style="font-size: 11px; color: #64748b; text-transform: uppercase;">Al día</span>
          </div>
          <div style="text-align: center; flex: 1;">
            <span style="font-size: 22px; font-weight: bold; color: #dc2626;">${m.retrasadas}</span><br>
            <span style="font-size: 11px; color: #64748b; text-transform: uppercase;">Retrasadas</span>
          </div>
        </div>

        <!-- Barra de Progreso -->
        <div style="margin-bottom: 24px;">
          <div style="display: flex; justify-content: space-between; font-size: 12px; font-weight: bold; margin-bottom: 6px;">
            <span>Progreso Global</span>
            <span>${m.porcentajeAvance}%</span>
          </div>
          <div style="background-color: #e2e8f0; height: 10px; border-radius: 9999px; overflow: hidden;">
            <div style="background-color: #10b981; width: ${m.porcentajeAvance}%; height: 100%;"></div>
          </div>
        </div>

        <!-- Diagnóstico de los Agentes -->
        <h3 style="font-size: 15px; margin-bottom: 8px; color: #0f172a;">Diagnóstico del Agente Aprobador:</h3>
        <p style="background: #f8fafc; border-left: 4px solid #3b82f6; padding: 12px; font-size: 13px; color: #334155; margin: 0 0 20px 0;">
          ${escapar(dictamen.executiveSummary)}
        </p>

        <!-- Desglose por Listas -->
        <h3 style="font-size: 15px; margin-bottom: 8px; color: #0f172a;">Distribución de Actividades:</h3>
        <ul style="font-size: 13px; color: #475569; padding-left: 20px; line-height: 1.6; margin: 0 0 24px 0;">
          ${columnasHtml}
        </ul>

      </div>

      <div style="background-color: #f8fafc; padding: 14px; text-align: center; border-top: 1px solid #e2e8f0; font-size: 11px; color: #94a3b8;">
        Smart Project Agent • Automatización Semanal • ${new Date().toLocaleDateString()}
      </div>

    </div>
  </body>
  </html>
  `;
}
