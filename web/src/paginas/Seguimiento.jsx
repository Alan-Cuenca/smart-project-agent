import { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { pedir, useDatos } from '../api.js';
import { Aviso, Carga, Insignia } from '../componentes.jsx';
import { dia, diaCorto, fechaHora, plural } from '../formato.js';
import { crearEscala } from '../plan.js';
import { Dialogo } from './EditoresPlan.jsx';

const INTERVALO_MS = 1500;
const ESTADOS = {
  hecha: ['bien', 'Hecha'], atrasada: ['mal', 'Atrasada'], en_marcha: ['neutro', 'En marcha'],
  pendiente: ['neutro', 'Por empezar'], quitada: ['aviso', 'Fuera del tablero'],
};
const desvioEnTexto = (n) => (n === 0 ? 'como estaba previsto' : `${plural(Math.abs(n), 'día', 'días')} ${n > 0 ? 'después' : 'antes'} de lo previsto`);
const periodo = ({ inicio, fin }) => (!inicio || inicio === fin ? (fin ? diaCorto(fin) : 'Sin fecha') : `${diaCorto(inicio)} – ${fin ? diaCorto(fin) : 'sin fecha'}`);

/** Cómo va el proyecto frente al plan aprobado, y qué fechas habría que mover. */
export default function Seguimiento() {
  const { proyecto, tablero } = useOutletContext();
  const p = proyecto.datos;
  const ruta = `/proyectos/${p.id}/seguimiento`;
  const datos = useDatos(ruta);
  const aplicando = datos.datos?.replanes[0]?.estado === 'APLICANDO';
  const { recargar } = datos;
  useEffect(() => {
    if (!aplicando) return undefined;
    const reloj = setInterval(recargar, INTERVALO_MS);
    // Al terminar cambian las fechas del tablero y quizá la entrega.
    return () => { clearInterval(reloj); tablero.recargar(); proyecto.recargar(); };
  }, [aplicando, recargar]);

  return (
    <Carga de={datos}>
      {(s) => (
        <div className="pila">
          <Cifras resumen={s.resumen} />
          {s.avisos.map((a) => <Aviso key={a} tono="neutro">{a}</Aviso>)}
          {aplicando
            ? <Progreso replan={s.replanes[0]} />
            : <Propuesta key={s.replanes[0]?.id} s={s} ruta={ruta} puedeGestionar={p.puedeGestionar} alCambiar={datos.fijar} recargar={recargar} />}
          <Comparacion s={s} />
          <Anteriores replanes={s.replanes} />
        </div>
      )}
    </Carga>
  );
}

function Cifras({ resumen: r }) {
  return (
    <dl className="cifras tres">
      <div><dt>Hechas</dt><dd>{r.hechas} de {r.total}</dd><p className="suave">Según el plan, hoy serían {r.previstas}</p></div>
      <div><dt>Terminaría</dt><dd>{r.fin ? dia(r.fin) : 'Sin tareas'}</dd>{r.fin && <p className="suave">{desvioEnTexto(r.desvio)}</p>}</div>
      <div>
        <dt>Entrega</dt><dd>{r.entrega ? dia(r.entrega) : 'Sin fecha'}</dd>
        {r.entrega && r.fin && <p className="suave">{r.diasFueraDePlazo ? `No llega por ${plural(r.diasFueraDePlazo, 'día', 'días')}` : 'Llega a tiempo'}</p>}
      </div>
    </dl>
  );
}

const Progreso = ({ replan }) => (
  <div className="nota pila-corta">
    <label htmlFor="avance-replan">Moviendo fechas en el tablero: {replan.hechos} de {replan.cambios.length}</label>
    <progress id="avance-replan" max={replan.cambios.length} value={replan.hechos} />
    <p className="suave">Puedes salir de esta página; seguirá haciéndose.</p>
  </div>
);

function Propuesta({ s, ruta, puedeGestionar, alCambiar, recargar }) {
  const { resumen: r, cambios } = s;
  const enMarcha = s.tareas.filter((t) => t.faltan !== undefined);
  const [dias, setDias] = useState({});
  const [calculados, setCalculados] = useState({});
  const [moverEntrega, setMoverEntrega] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState(null);
  const sinCalcular = JSON.stringify(dias) !== JSON.stringify(calculados);
  const [ultimo] = s.replanes;

  const hacer = async (fn) => {
    setOcupado(true);
    setError(null);
    try { await fn(); } catch (e) { setError(e.message); }
    setOcupado(false);
  };
  const recalcular = (e) => {
    e.preventDefault();
    hacer(async () => {
      alCambiar(await pedir(ruta, { method: 'POST', cuerpo: { dias } }));
      setCalculados(dias);
      setMoverEntrega(false);
    });
  };
  const aplicar = () => hacer(async () => {
    try {
      await pedir(`${ruta}/aplicacion`, { method: 'POST', cuerpo: { dias: calculados, revision: s.revision, moverEntrega } });
      await recargar();
    } catch (e) {
      // Con lo que hay ahora en el tablero, para revisarlo otra vez.
      if (e.estado === 409) alCambiar(await pedir(ruta, { method: 'POST', cuerpo: { dias: calculados } }));
      throw e;
    } finally {
      setConfirmar(false);
    }
  });

  return (
    <section className="panel">
      <h2>Ajustar fechas</h2>
      {ultimo?.estado === 'INCOMPLETO' && cambios.length > 0 && <Aviso>La última vez se movieron {ultimo.hechos} de {plural(ultimo.cambios.length, 'tarea', 'tareas')}. {ultimo.error} Lo ya movido no se repite.</Aviso>}
      {error && <Aviso>{error}</Aviso>}
      {puedeGestionar && enMarcha.length > 0 && (
        <form className="programada" onSubmit={recalcular}>
          <h3>¿Cuánto falta en lo que está en marcha?</h3>
          <p className="ayuda">El tablero no lo dice. En las atrasadas se supone la mitad de su duración: corrígelo si sabes más.</p>
          <ul className="faltan">
            {enMarcha.map((t) => (
              <li key={t.clave}>
                <label>
                  <span>{t.nombre} {t.supuesto && <Insignia tono="aviso">Supuesto</Insignia>}</span>
                  <span className="dias-faltan">
                    <input type="number" required min={1} max={200} step={1} value={dias[t.clave] ?? t.faltan}
                      onChange={(e) => setDias((d) => ({ ...d, [t.clave]: e.target.value === '' ? '' : Number(e.target.value) }))} /> días laborables
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <button disabled={ocupado || !sinCalcular}>Recalcular</button>
        </form>
      )}
      {cambios.length === 0 ? <p>Las fechas del tablero siguen siendo posibles: no hay nada que mover.</p> : (
        <>
          <p>{cambios.length === 1 ? 'Hay una tarea que no llega' : `Hay ${cambios.length} tareas que no llegan`} a su fecha. Se respetan las dependencias, los festivos y que nadie haga dos tareas a la vez.</p>
          <table className="tabla">
            <thead><tr><th scope="col">Tarea</th><th scope="col">En el tablero</th><th scope="col">Propuesta</th></tr></thead>
            <tbody>{cambios.map((c) => (
              <tr key={c.clave}><td>{c.nombre}</td><td data-titulo="En el tablero">{periodo(c.antes)}</td><td data-titulo="Propuesta"><strong>{periodo(c.despues)}</strong></td></tr>
            ))}</tbody>
          </table>
          {r.diasFueraDePlazo > 0 && (
            <Aviso tono="aviso">
              Así terminaría el {dia(r.fin)}, {plural(r.diasFueraDePlazo, 'día', 'días')} después de la entrega. Si no puedes moverla, reduce o reparte tareas en el tablero y vuelve aquí.
            </Aviso>
          )}
          {puedeGestionar && s.puedeMover && (
            <>
              {r.diasFueraDePlazo > 0 && (
                <label className="opcion"><input type="checkbox" checked={moverEntrega} onChange={(e) => setMoverEntrega(e.target.checked)} />Mover también la entrega al {dia(r.fin)}</label>
              )}
              {s.simulacion && <p className="suave">El proyecto está en modo simulación: puedes ver la propuesta, pero no aplicarla.</p>}
              {sinCalcular && <p className="suave">Recalcula para ver el efecto de los días que cambiaste.</p>}
              <button type="button" className="principal" disabled={ocupado || s.simulacion || sinCalcular || (r.diasFueraDePlazo > 0 && !moverEntrega)} onClick={() => setConfirmar(true)}>
                Mover {plural(cambios.length, 'tarea', 'tareas')}
              </button>
            </>
          )}
        </>
      )}
      {confirmar && (
        <Dialogo titulo="¿Mover las fechas en el tablero?" alCerrar={() => !ocupado && setConfirmar(false)}>
          <p>Cambiarán las fechas de {plural(cambios.length, 'tarea', 'tareas')}{moverEntrega ? ` y la entrega del proyecto pasará al ${dia(r.fin)}` : ''}. El plan aprobado se conserva para seguir comparando.</p>
          <div className="fila">
            <button type="button" className="principal" disabled={ocupado} onClick={aplicar}>{ocupado ? 'Aplicando…' : 'Mover fechas'}</button>
            <button type="button" disabled={ocupado} onClick={() => setConfirmar(false)}>Cancelar</button>
          </div>
        </Dialogo>
      )}
    </section>
  );
}

const linea = (x, color, ancho) => `linear-gradient(${color}, ${color}) ${x}% 0 / ${ancho}px 100% no-repeat`;

/** Cada tarea con lo previsto arriba y lo real, o lo que se estima, debajo. */
function Comparacion({ s }) {
  const { tareas, fases, resumen: r, hoy } = s;
  const fechas = tareas.flatMap((t) => [t.plan.inicio, t.plan.fin, t.actual?.inicio, t.fin, t.propuesta?.inicio]).concat(hoy, r.entrega).filter(Boolean).sort();
  const escala = crearEscala(fechas[0], fechas.at(-1));
  // Con muchas semanas las fechas se pisarían: se escribe una de cada varias.
  const salto = Math.ceil(escala.marcas.length / 5);
  const fondo = {
    background: [linea(escala.final(hoy), 'var(--hoy)', 2), ...(r.entrega ? [linea(escala.final(r.entrega), 'var(--entrega)', 2)] : []),
      ...escala.marcas.map((m) => linea(m.x, 'var(--linea)', 1))].join(', '),
  };
  return (
    <section className="panel">
      <h2>Plan y realidad</h2>
      <table className="cronograma seguimiento">
        <thead>
          <tr>
            <th scope="col">Tarea</th><th scope="col">Situación</th><th scope="col">Previsto y actual</th>
            <th scope="col" className="pista" aria-label="Calendario">
              <div aria-hidden="true">{escala.marcas.filter((m, i) => i % salto === 0 && m.x < 92).map((m) => (
                <span key={m.dia} style={{ left: `${m.x}%` }}>{escala.porMeses ? new Date(m.dia).toLocaleDateString('es', { month: 'short', timeZone: 'UTC' }) : diaCorto(m.dia)}</span>
              ))}</div>
            </th>
          </tr>
        </thead>
        {fases.filter((f) => tareas.some((t) => t.fase === f.clave)).map((f) => (
          <tbody key={f.clave}>
            <tr className="fase"><th scope="rowgroup" colSpan={3}>{f.nombre}</th><td className="pista" style={fondo} /></tr>
            {tareas.filter((t) => t.fase === f.clave).map((t) => {
              const [tono, texto] = ESTADOS[t.estado];
              const real = { inicio: t.propuesta?.inicio ?? t.actual?.inicio ?? null, fin: t.fin };
              // Algo hecho antes de su inicio previsto: la barra no puede ir hacia atrás.
              const desde = real.fin && (!real.inicio || real.inicio > real.fin ? real.fin : real.inicio);
              return (
                <tr key={t.clave}>
                  <th scope="row">{t.url ? <a href={t.url} target="_blank" rel="noreferrer">{t.nombre}</a> : t.nombre}</th>
                  <td><Insignia tono={tono}>{texto}</Insignia></td>
                  <td className="fechas">
                    {periodo(t.plan)}
                    {t.fin && t.desvio !== 0 && <><br /><strong>{t.estado === 'hecha' ? 'Hecha el' : t.propuesta ? 'Acabaría el' : 'Ahora, el'} {diaCorto(t.fin)}</strong></>}
                  </td>
                  <td className="pista" style={fondo}>
                    <span className="barra-plan" style={escala.barra(t.plan.inicio, t.plan.fin)} />
                    {desde && <span className={`barra-real ${t.estado === 'hecha' ? 'hecha' : t.desvio > 0 ? 'tarde' : ''}`} style={escala.barra(desde, real.fin)} />}
                  </td>
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>
      <ul className="leyenda" aria-label="Leyenda">
        <li><span className="muestra plan" />Previsto</li>
        <li><span className="muestra hecha" />Hecha</li>
        <li><span className="muestra" />A tiempo</li>
        <li><span className="muestra fuera" />Acabaría tarde</li>
        <li><span className="muestra hoy" />Hoy</li>
        {r.entrega && <li><span className="muestra entrega" />Entrega</li>}
      </ul>
      {r.quitadas > 0 && <p className="suave">{plural(r.quitadas, 'tarea del plan ya no está', 'tareas del plan ya no están')} en el tablero, porque se archivó o se borró su tarjeta. No cuenta en el avance.</p>}
      {r.anadidas > 0 && <p className="suave">Hay {plural(r.anadidas, 'tarea abierta que no estaba', 'tareas abiertas que no estaban')} en el plan. No se tienen en cuenta en estas fechas.</p>}
    </section>
  );
}

function Anteriores({ replanes }) {
  const terminados = replanes.filter((r) => r.estado !== 'APLICANDO');
  if (terminados.length === 0) return null;
  return (
    <details>
      <summary>Cambios de fechas anteriores ({terminados.length})</summary>
      <ul>
        {terminados.map((r) => (
          <li key={r.id}>
            {fechaHora(r.fecha)}{r.usuario && `, ${r.usuario}`}: {r.hechos} de {plural(r.cambios.length, 'tarea movida', 'tareas movidas')}.
            {r.entrega && ` Entrega: ${r.entregaAntes ? dia(r.entregaAntes) : 'sin fecha'} → ${dia(r.entrega)}.`}
          </li>
        ))}
      </ul>
    </details>
  );
}
