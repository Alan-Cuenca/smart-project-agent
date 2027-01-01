import { formatearDia, formatearFecha } from '../core/fechas.js';
import { escapar } from './html.js';

/*
 * Los programas de correo ignoran las hojas de estilo y buena parte del CSS moderno:
 * por eso hay tablas y estilos en cada elemento.
 */
const TINTA = '#1b2733';
const SUAVE = '#5b6877';
const LINEA = '#dce2e9';
const MARCA = '#173a5e';
const TONOS = {
  CRITICA: ['#fbe0e0', '#8f1d1d'], ALTA: ['#fbe0e0', '#8f1d1d'], MEDIA: ['#fdeebf', '#6b4a00'], INFO: ['#e3e8ee', '#3d4a59'],
  CRITICO: ['#fbe0e0', '#8f1d1d'], ALTO: ['#fbe0e0', '#8f1d1d'], MEDIO: ['#fdeebf', '#6b4a00'], BAJO: ['#d9f2e1', '#14532d'],
};
const SEVERIDADES = { CRITICA: 'Crítica', ALTA: 'Alta', MEDIA: 'Media', INFO: 'Información' };
const RIESGOS = { BAJO: 'bajo', MEDIO: 'medio', ALTO: 'alto', CRITICO: 'crítico' };

export const cuantas = (n, una, varias) => `${n} ${n === 1 ? una : varias}`;

const insignia = (nivel, texto) => {
  const [fondo, tinta] = TONOS[nivel] ?? TONOS.INFO;
  return `<span style="background:${fondo};color:${tinta};font-size:12px;font-weight:600;padding:2px 8px;border-radius:10px;white-space:nowrap;">${escapar(texto)}</span>`;
};
const boton = (url, texto) =>
  `<a href="${escapar(url)}" style="display:inline-block;background:${MARCA};color:#ffffff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:8px;">${escapar(texto)}</a>`;
const titulo = (texto) => `<h2 style="font-size:16px;margin:28px 0 8px;">${escapar(texto)}</h2>`;
const parrafo = (texto, color = TINTA) => `<p style="margin:0 0 12px;color:${color};">${escapar(texto)}</p>`;
const tabla = (filas) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${filas}</table>`;
const fila = (izquierda, derecha) => `<tr>
  <td style="padding:8px 12px 8px 0;border-bottom:1px solid ${LINEA};vertical-align:top;">${izquierda}</td>
  <td style="padding:8px 0;border-bottom:1px solid ${LINEA};vertical-align:top;text-align:right;color:${SUAVE};white-space:nowrap;">${derecha}</td>
</tr>`;

const pagina = ({ proyecto, encabezado, cuerpo, motivo }) => `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapar(encabezado)}</title></head>
<body style="margin:0;padding:24px 12px;background:#f3f5f8;color:${TINTA};font:15px/1.5 -apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" align="center" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid ${LINEA};border-radius:12px;">
    <tr><td style="padding:28px;">
      <p style="margin:0;color:${SUAVE};">${escapar(proyecto.nombre)}</p>
      <h1 style="font-size:22px;line-height:1.3;margin:4px 0 16px;">${escapar(encabezado)}</h1>
      ${cuerpo}
    </td></tr>
  </table>
  <p style="max-width:600px;margin:16px auto 0;text-align:center;font-size:13px;color:${SUAVE};">${escapar(motivo)}</p>
</body>
</html>`;

const textoEntrega = (entrega, abiertas) => {
  if (!entrega) return null;
  const { dia, diasRestantes: n } = entrega;
  if (n < 0) return `La entrega era el ${formatearDia(dia)}${abiertas ? '' : ' y no quedan tareas abiertas'}.`;
  return `Entrega el ${formatearDia(dia)}: ${n === 0 ? 'es hoy' : `${n === 1 ? 'queda' : 'quedan'} ${cuantas(n, 'día', 'días')}`}.`;
};

const listaAlertas = (alertas) => tabla(alertas.map((a) => `<tr>
  <td style="padding:6px 12px 6px 0;vertical-align:top;width:1%;">${insignia(a.severidad, SEVERIDADES[a.severidad])}</td>
  <td style="padding:6px 0;vertical-align:top;">${escapar(a.mensaje)}</td>
</tr>`).join(''));

const alertasEnTexto = (alertas) => alertas.map((a) => `- [${SEVERIDADES[a.severidad]}] ${a.mensaje}`);

/** Resultado de una auditoría: propuestas por decidir y alertas graves. */
export function correoAuditoria({ proyecto, dictamen, acciones, alertas = [], simulacion, baseUrl }) {
  const encabezado = acciones.length > 0
    ? cuantas(acciones.length, 'propuesta por revisar', 'propuestas por revisar')
    : cuantas(alertas.length, 'alerta que requiere atención', 'alertas que requieren atención');
  const enlace = (a) => `${baseUrl}/propuestas/${encodeURIComponent(a.id)}`;
  const urlProyecto = `${baseUrl}/proyectos/${encodeURIComponent(proyecto.id)}`;
  const nota = simulacion
    ? 'El proyecto está en modo simulación: aprobar no modificará el tablero.'
    : 'Nada cambia en el tablero hasta que lo apruebes.';

  const propuestas = acciones.map((a) => `<div style="border:1px solid ${LINEA};border-radius:10px;padding:16px;margin:0 0 12px;">
    <p style="margin:0 0 6px;"><strong>${escapar(a.tareaNombre)}</strong> ${insignia(a.impacto, `Impacto ${RIESGOS[a.impacto] ?? a.impacto}`)}</p>
    ${parrafo(a.problema, SUAVE)}
    <p style="margin:0 0 14px;">${escapar(a.antes)}<br><strong>${escapar(a.cambio)}</strong></p>
    ${boton(enlace(a), 'Revisar propuesta')}
  </div>`).join('');

  return {
    asunto: `${proyecto.nombre}: ${encabezado}`,
    html: pagina({
      proyecto, encabezado,
      cuerpo: `
      <p style="margin:0 0 8px;">${insignia(dictamen.overallRisk, `Riesgo ${RIESGOS[dictamen.overallRisk] ?? dictamen.overallRisk}`)}</p>
      ${parrafo(dictamen.executiveSummary)}
      ${alertas.length ? titulo('Alertas') + listaAlertas(alertas) : ''}
      ${acciones.length ? titulo('Propuestas') + parrafo(nota, SUAVE) + propuestas : `<p style="margin:24px 0 0;">${boton(urlProyecto, 'Ver proyecto')}</p>`}`,
      motivo: 'Recibes este correo porque gestionas el proyecto. Para decidir hay que iniciar sesión.',
    }),
    texto: [
      `${proyecto.nombre}: ${encabezado}`, '', dictamen.executiveSummary,
      ...(alertas.length ? ['', 'Alertas:', ...alertasEnTexto(alertas)] : []),
      ...(acciones.length ? ['', nota] : []),
      ...acciones.flatMap((a) => ['', `${a.tareaNombre}: ${a.problema}`, `  ${a.antes}`, `  ${a.cambio}`, `  ${enlace(a)}`]),
      '', urlProyecto,
    ].join('\n'),
  };
}

/** Informe de la semana; recibe la salida de `prepararSemana`. */
export function correoSemanal({ proyecto, semana, baseUrl }) {
  const { snapshot, completadas, proximas, commits, avisos } = semana;
  const { metricas: m, alertas, entrega, zona } = snapshot;
  const url = `${baseUrl}/proyectos/${encodeURIComponent(proyecto.id)}`;
  const plazo = textoEntrega(entrega, m.abiertas);
  const encabezado = `Informe semanal, ${m.porcentajeAvance}% completado`;
  const resumen = [
    `${cuantas(completadas.length, 'tarea completada', 'tareas completadas')} en los últimos siete días`,
    commits === null ? null : cuantas(commits, 'commit', 'commits'),
  ].filter(Boolean).join(' y ');

  const cifra = (valor, nombre) => `<td style="padding:12px;text-align:center;">
    <div style="font-size:24px;font-weight:700;">${valor}</div><div style="font-size:13px;color:${SUAVE};">${nombre}</div></td>`;
  const barra = (p) => `<div style="background:#dfe7f0;border-radius:6px;height:8px;"><div style="background:#2a78d6;border-radius:6px;height:8px;width:${p}%;"></div></div>`;
  const nombreTarea = (t) => (t.url ? `<a href="${escapar(t.url)}" style="color:${MARCA};">${escapar(t.nombre)}</a>` : escapar(t.nombre));
  const quienes = (t) => t.responsables.map((r) => r.nombre).join(', ') || 'Sin responsable';
  // Solo tiene sentido hablar de avance en las columnas que agrupan trabajo; las demás ya son un estado.
  const fases = m.porColumna.filter((c) => c.total > 0 && snapshot.columnas.find((x) => x.id === c.id)?.esFase);
  const equipo = snapshot.personas.filter((p) => p.asignable).map((p) => ({
    ...p,
    abiertas: m.cargaPorPersona.find((c) => c.id === p.id)?.abiertas ?? 0,
    hechas: completadas.filter((t) => t.responsables.some((r) => r.id === p.id)).length,
  }));

  const cuerpo = `
      ${parrafo(`${resumen}.`)}
      ${plazo ? parrafo(plazo) : ''}
      <div style="background:#f3f5f8;border-radius:10px;">${tabla(`<tr>${cifra(`${m.completadas} de ${m.total}`, 'Completadas')}${cifra(m.abiertas, 'Abiertas')}${cifra(m.retrasadas, 'Retrasadas')}</tr>`)}</div>
      <div style="margin:12px 0 0;">${barra(m.porcentajeAvance)}</div>
      ${titulo('Alertas')}${alertas.length ? listaAlertas(alertas) : parrafo('Ninguna.', SUAVE)}
      ${titulo('Vencen en los próximos siete días')}
      ${proximas.length ? tabla(proximas.map((t) => fila(`${nombreTarea(t)}<br><span style="color:${SUAVE};">${escapar(quienes(t))}</span>`, escapar(formatearFecha(t.fechaLimite, zona)))).join('')) : parrafo('Ninguna.', SUAVE)}
      ${completadas.length ? titulo('Completadas esta semana') + tabla(completadas.map((t) => fila(nombreTarea(t), escapar(quienes(t)))).join('')) : ''}
      ${fases.length ? titulo('Avance por fase') + tabla(fases.map((f) => fila(`${escapar(f.nombre)}<div style="margin-top:6px;">${barra(Math.round((f.completadas / f.total) * 100))}</div>`, `${f.completadas} de ${f.total}`)).join('')) : ''}
      ${equipo.length ? titulo('Equipo') + tabla(equipo.map((p) => fila(
        escapar(p.nombre) + (p.rol ? `<br><span style="color:${SUAVE};">${escapar(p.rol)}</span>` : ''),
        `${cuantas(p.abiertas, 'abierta', 'abiertas')}, ${cuantas(p.hechas, 'completada', 'completadas')}`)).join('')) : ''}
      ${avisos.map((a) => parrafo(a, SUAVE)).join('')}
      <p style="margin:24px 0 0;">${boton(url, 'Ver proyecto')}</p>`;

  return {
    asunto: `${proyecto.nombre}: ${encabezado.toLowerCase()}`,
    html: pagina({ proyecto, encabezado, cuerpo, motivo: 'Recibes este informe porque gestionas el proyecto. Puedes desactivarlo en Ajustes.' }),
    texto: [
      `${proyecto.nombre}: ${encabezado}`, '', `${resumen}.`, ...(plazo ? [plazo] : []),
      `Abiertas: ${m.abiertas}. Retrasadas: ${m.retrasadas}.`,
      '', 'Alertas:', ...(alertas.length ? alertasEnTexto(alertas) : ['- Ninguna']),
      '', 'Vencen en los próximos siete días:',
      ...(proximas.length ? proximas.map((t) => `- ${t.nombre} (${quienes(t)}): ${formatearFecha(t.fechaLimite, zona)}`) : ['- Ninguna']),
      ...avisos.flatMap((a) => ['', a]), '', url,
    ].join('\n'),
  };
}

const MAX_DESCRIPCION = 1500;
const recortar = (texto) => (texto.length > MAX_DESCRIPCION ? `${texto.slice(0, MAX_DESCRIPCION).trimEnd()}…` : texto);
const conSaltos = (texto) => escapar(texto).replaceAll('\n', '<br>');

/** Cuándo hay que hacer una tarea: "del 4 ene 2027 al 8 ene 2027". */
const plazoDe = ({ fechaInicio, fechaLimite }, zona) => {
  const [inicio, fin] = [fechaInicio, fechaLimite].map((f) => f && formatearFecha(f, zona));
  if (!fin) return inicio ? `desde el ${inicio}` : 'sin fecha límite';
  return inicio && inicio !== fin ? `del ${inicio} al ${fin}` : `para el ${fin}`;
};

/** Correo a una persona del equipo. Lleva solo sus tareas y enlaza al tablero, donde las verá y marcará. */
function correoPersona({ proyecto, persona, zona, entrega, nota, encabezado, intro, secciones }) {
  const visibles = secciones.filter((s) => s.tareas.length > 0);
  const plazo = entrega && `El proyecto se entrega el ${formatearDia(entrega.dia)}.`;
  const nombre = (t) => (t.url ? `<a href="${escapar(t.url)}" style="color:${MARCA};font-weight:600;">${escapar(t.nombre)}</a>` : `<strong>${escapar(t.nombre)}</strong>`);
  const tarea = (t, detalle) => `<div style="border:1px solid ${LINEA};border-radius:10px;padding:14px 16px;margin:0 0 10px;">
    <p style="margin:0;">${nombre(t)}</p>
    <p style="margin:2px 0 0;color:${SUAVE};">${escapar(`${t.columna.nombre}, ${plazoDe(t, zona)}`)}</p>
    ${detalle && t.descripcion ? `<p style="margin:10px 0 0;">${conSaltos(recortar(t.descripcion))}</p>` : ''}
  </div>`;
  return {
    asunto: `${proyecto.nombre}: ${encabezado.toLowerCase()}`,
    html: pagina({
      proyecto, encabezado,
      cuerpo: `
      ${parrafo(`Hola, ${persona.nombre}:`)}
      ${nota ? `<p style="margin:0 0 12px;">${conSaltos(nota)}</p>` : ''}
      ${parrafo(intro)}
      ${plazo ? parrafo(plazo) : ''}
      ${visibles.map((s) => (s.titulo ? titulo(s.titulo) : '') + s.tareas.map((t) => tarea(t, s.detalle)).join('')).join('')}`,
      motivo: 'Recibes este correo porque participas en el proyecto. Si tienes dudas o no deberías recibirlo, responde a este mensaje.',
    }),
    texto: [
      `Hola, ${persona.nombre}:`, '', ...(nota ? [nota, ''] : []), intro, ...(plazo ? [plazo] : []),
      ...visibles.flatMap((s) => [
        ...(s.titulo ? ['', `${s.titulo}:`] : []),
        ...s.tareas.flatMap((t) => [
          '', `- ${t.nombre}`, `  ${t.columna.nombre}, ${plazoDe(t, zona)}`,
          ...(s.detalle && t.descripcion ? recortar(t.descripcion).split('\n').map((l) => `  ${l}`.trimEnd()) : []),
          ...(t.url ? [`  ${t.url}`] : []),
        ]),
      ]),
      '', 'Si tienes dudas o no deberías recibir este correo, responde a este mensaje.',
    ].join('\n'),
  };
}

/** Todas las tareas de una persona con su detalle, para empezar. */
export const correoTareas = ({ tareas, ...datos }) => correoPersona({
  ...datos,
  encabezado: 'Tus tareas',
  intro: `Tienes ${cuantas(tareas.length, 'tarea asignada', 'tareas asignadas')}, por orden de entrega.`,
  secciones: [{ tareas, detalle: true }],
});

/** Lo que le queda por hacer a una persona, primero lo urgente. */
export function correoPendientes({ retrasadas, semana, despues, ...datos }) {
  const total = retrasadas.length + semana.length + despues.length;
  return correoPersona({
    ...datos,
    encabezado: 'Tus tareas pendientes',
    intro: `Te ${total === 1 ? 'queda' : 'quedan'} ${cuantas(total, 'tarea pendiente', 'tareas pendientes')}. Cuando termines una, márcala como completada en el tablero.`,
    secciones: [
      { titulo: 'Retrasadas', tareas: retrasadas, detalle: true },
      { titulo: 'Para los próximos siete días', tareas: semana, detalle: true },
      { titulo: 'Más adelante', tareas: despues, detalle: false },
    ],
  });
}
