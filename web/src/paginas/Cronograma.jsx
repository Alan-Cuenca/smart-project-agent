import { dia, diaCorto, plural } from '../formato.js';
import { crearEscala } from '../plan.js';

const nombreMes = (d) => new Date(d).toLocaleDateString('es', { month: 'short', timeZone: 'UTC' });
const linea = (x, color, ancho) => `linear-gradient(${color}, ${color}) ${x}% 0 / ${ancho}px 100% no-repeat`;

/**
 * Cronograma como tabla: las fechas y responsables van escritos, así que las barras
 * solo ayudan a compararlos. Pulsar una tarea o fase la abre para editarla.
 */
export default function Cronograma({ plan, cronograma, bloqueado, alEditarTarea, alEditarFase }) {
  const personas = new Map(plan.equipo.map((p) => [p.clave, p.nombre]));
  const porTarea = new Map(cronograma.tareas.map((t) => [t.clave, t]));
  const porFase = new Map(cronograma.fases.map((f) => [f.clave, f]));
  const fin = plan.entrega && plan.entrega > (cronograma.fin ?? '') ? plan.entrega : cronograma.fin ?? plan.inicio;
  const escala = crearEscala(plan.inicio, fin);
  const fondo = {
    background: [
      ...(plan.entrega ? [linea(escala.final(plan.entrega), 'var(--entrega)', 2)] : []),
      ...escala.marcas.map((m) => linea(m.x, 'var(--linea)', 1)),
    ].join(', '),
  };
  const hay = (campo) => cronograma.tareas.some((t) => t[campo]);

  return (
    <section>
      <table className="cronograma">
        <caption className="oculto">Cronograma del plan</caption>
        <thead>
          <tr>
            <th scope="col">Tarea</th>
            <th scope="col">Responsables</th>
            <th scope="col">Fechas</th>
            <th scope="col" className="pista" aria-label="Calendario">
              <div aria-hidden="true">
                {escala.marcas.filter((m) => m.x < 96).map((m) => <span key={m.dia} style={{ left: `${m.x}%` }}>{escala.porMeses ? nombreMes(m.dia) : diaCorto(m.dia)}</span>)}
              </div>
            </th>
          </tr>
        </thead>
        {plan.fases.map((fase) => {
          const fechas = porFase.get(fase.clave);
          const tareas = plan.tareas.filter((t) => t.fase === fase.clave)
            .sort((a, b) => porTarea.get(a.clave).inicio.localeCompare(porTarea.get(b.clave).inicio));
          return (
            <tbody key={fase.clave}>
              <tr className="fase">
                <th scope="rowgroup" colSpan={2}><button type="button" className="celda" disabled={bloqueado} onClick={() => alEditarFase(fase)}>{fase.nombre}</button></th>
                <td className="fechas">{fechas.inicio ? `${diaCorto(fechas.inicio)} – ${diaCorto(fechas.fin)}` : 'Sin tareas'}</td>
                <td className="pista" style={fondo}>{fechas.inicio && <span className="barra-fase" style={escala.barra(fechas.inicio, fechas.fin)} />}</td>
              </tr>
              {tareas.map((t) => {
                const c = porTarea.get(t.clave);
                const clase = c.fueraDePlazo ? 'fuera' : c.critica ? 'critica' : '';
                const detalle = [
                  `${t.nombre}: del ${dia(c.inicio)} al ${dia(c.fin)}, ${plural(c.diasLaborables, 'día laborable', 'días laborables')}.`,
                  c.fueraDePlazo ? 'Termina después de la entrega.' : '',
                  c.critica ? 'Si se retrasa, se retrasa el final.' : `Puede retrasarse ${plural(c.holgura, 'día', 'días')} sin mover el final.`,
                ].filter(Boolean).join(' ');
                return (
                  <tr key={t.clave}>
                    <th scope="row"><button type="button" className="celda" disabled={bloqueado} onClick={() => alEditarTarea(t)}>{t.nombre}</button></th>
                    <td className={t.responsables.length ? '' : 'falta'}>{t.responsables.map((r) => personas.get(r)).join(', ') || 'Sin responsable'}</td>
                    <td className="fechas">{c.inicio === c.fin ? diaCorto(c.inicio) : `${diaCorto(c.inicio)} – ${diaCorto(c.fin)}`}</td>
                    <td className="pista" style={fondo} title={detalle}>
                      <span className={`barra-tarea ${clase}`} style={escala.barra(c.inicio, c.fin)}><span className="oculto">{detalle}</span></span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          );
        })}
      </table>
      <ul className="leyenda" aria-label="Leyenda">
        <li><span className="muestra" />Con margen</li>
        {hay('critica') && <li><span className="muestra critica" />Crítica: si se retrasa, se retrasa el final</li>}
        {hay('fueraDePlazo') && <li><span className="muestra fuera" />Termina después de la entrega</li>}
        {plan.entrega && <li><span className="muestra entrega" />Entrega, {dia(plan.entrega)}</li>}
      </ul>
    </section>
  );
}
