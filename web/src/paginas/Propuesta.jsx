import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { pedir, useDatos } from '../api.js';
import { useApp } from '../App.jsx';
import { Aviso, Carga, EstadoPropuesta, Nivel, useTitulo } from '../componentes.jsx';
import { aCampoFecha, ESTADOS_PROPUESTA, EVENTOS, fechaHora, porDecidir } from '../formato.js';

export default function Propuesta() {
  const { id } = useParams();
  const propuesta = useDatos(`/acciones/${id}`);
  useTitulo(propuesta.datos?.tareaNombre);
  return (
    <div className="estrecho pila">
      <Link to="/propuestas">Aprobaciones</Link>
      <Carga de={propuesta}>{(p) => <Detalle key={id} propuesta={p} alActualizar={propuesta.fijar} />}</Carga>
    </div>
  );
}

function textoAprobar({ simulacion, estado }, ocupado) {
  if (simulacion) return ocupado ? 'Simulando…' : 'Aprobar en simulación';
  if (ocupado) return 'Aplicando…';
  return estado === 'FALLIDA' ? 'Reintentar' : 'Aprobar y aplicar';
}

function Detalle({ propuesta: p, alActualizar }) {
  const { propuestas } = useApp();
  const [modo, setModo] = useState(null); // null | 'editar' | 'rechazar'
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState(null);

  const enviar = async (ruta, opciones) => {
    setOcupado(true);
    setError(null);
    try {
      alActualizar(await pedir(ruta, opciones));
      setModo(null);
    } catch (e) {
      // 409: otra persona se adelantó. La respuesta trae cómo quedó la propuesta.
      if (e.estado === 409 && e.datos?.id) {
        alActualizar(e.datos);
        setModo(null);
        setError(porDecidir(e.datos)
          ? 'Alguien ajustó esta propuesta mientras la revisabas. Comprueba el cambio antes de aprobar.'
          : 'Esta propuesta ya estaba resuelta. Tu decisión no cambió nada.');
      } else setError(e.message);
    } finally {
      setOcupado(false);
      propuestas.recargar();
    }
  };
  const decidir = (cuerpo) => enviar(`/acciones/${p.id}/decision`, { method: 'POST', cuerpo });

  const siguiente = !porDecidir(p) && propuestas.datos?.acciones.find((a) => a.id !== p.id && porDecidir(a));

  return (
    <article className="pila">
      <div>
        <p className="suave"><Link to={`/proyectos/${p.proyectoId}`}>{p.proyectoNombre}</Link> · {p.codigo}</p>
        <h1>{p.tareaNombre}</h1>
        <div className="fila">
          <EstadoPropuesta estado={p.estado} />
          <Nivel que="Impacto" nivel={p.impacto} />
          {p.tareaUrl && <a href={p.tareaUrl} target="_blank" rel="noreferrer">Abrir tarea</a>}
        </div>
      </div>

      {error && <Aviso>{error}</Aviso>}
      {p.detalle && <Aviso tono={ESTADOS_PROPUESTA[p.estado].tono}>{p.detalle}</Aviso>}

      <dl className="comparar">
        <div><dt>Antes</dt><dd>{p.antes || 'Sin registrar'}</dd></div>
        <div className="nuevo"><dt>Cambio propuesto</dt><dd>{p.cambio}</dd></div>
      </dl>

      {porDecidir(p) && p.simulacion && (
        <Aviso tono="aviso">Modo simulación: al aprobar se comprobará el cambio, pero el tablero no se modificará.</Aviso>
      )}
      {porDecidir(p) && !p.puedeDecidir && (
        <Aviso tono="neutro">Solo puede decidir el gestor de este proyecto o un administrador.</Aviso>
      )}
      {porDecidir(p) && p.puedeDecidir && modo === null && (
        <div className="fila">
          <button type="button" className="aprobar" disabled={ocupado} onClick={() => decidir({ decision: 'aprobar', cambio: p.cambio, simulacion: p.simulacion })}>
            {textoAprobar(p, ocupado)}
          </button>
          <button type="button" disabled={ocupado} onClick={() => setModo('editar')}>Ajustar</button>
          <button type="button" disabled={ocupado} onClick={() => setModo('rechazar')}>Rechazar</button>
        </div>
      )}
      {modo === 'editar' && (
        <Editar propuesta={p} ocupado={ocupado} alCancelar={() => setModo(null)}
          alGuardar={(cuerpo) => enviar(`/acciones/${p.id}`, { method: 'PUT', cuerpo })} />
      )}
      {modo === 'rechazar' && (
        <form className="caja" onSubmit={(e) => { e.preventDefault(); decidir({ decision: 'rechazar', motivo: new FormData(e.target).get('motivo') }); }}>
          <label>Motivo del rechazo (opcional)<input name="motivo" maxLength={500} autoFocus /></label>
          <div className="fila">
            <button className="principal" disabled={ocupado}>Rechazar propuesta</button>
            <button type="button" disabled={ocupado} onClick={() => setModo(null)}>Cancelar</button>
          </div>
        </form>
      )}
      {siguiente && <Link className="boton" to={`/propuestas/${siguiente.id}`}>Siguiente propuesta</Link>}

      <dl className="razones">
        <div><dt>Problema</dt><dd>{p.problema}</dd></div>
        <div><dt>Recomendación del agente</dt><dd>{p.recomendacion}</dd></div>
        <div><dt>Justificación</dt><dd>{p.justificacion}</dd></div>
      </dl>

      <section>
        <h2>Historial</h2>
        <ol className="linea-tiempo">
          {p.historial.map((h, i) => (
            <li key={i}>
              <strong>{EVENTOS[h.evento]}</strong>{h.usuario && ` por ${h.usuario}`}
              <p className="suave">{fechaHora(h.fecha)}{h.detalle && ` · ${h.detalle}`}</p>
            </li>
          ))}
        </ol>
      </section>
    </article>
  );
}

function Editar({ propuesta: { accion, opciones, zona }, ocupado, alGuardar, alCancelar }) {
  const enviar = (evento) => {
    evento.preventDefault();
    const datos = new FormData(evento.target);
    alGuardar({
      CAMBIAR_FECHA: () => ({ fechaLimite: datos.get('fecha') }),
      REASIGNAR: () => ({ responsablesIds: datos.getAll('persona') }),
      MOVER: () => ({ columnaId: datos.get('columna') }),
      COMENTAR: () => ({ comentario: datos.get('comentario') }),
    }[accion.tipo]());
  };
  return (
    <form className="caja" onSubmit={enviar}>
      {accion.tipo === 'CAMBIAR_FECHA' && (
        <label>Nueva fecha límite<input type="date" name="fecha" required defaultValue={aCampoFecha(accion.fechaLimite, zona)} /></label>
      )}
      {accion.tipo === 'REASIGNAR' && (
        <fieldset>
          <legend>Responsables que deben quedar</legend>
          {opciones.personas.filter((p) => p.asignable || accion.responsablesIds.includes(p.id)).map((p) => (
            <label key={p.id} className="opcion">
              <input type="checkbox" name="persona" value={p.id} defaultChecked={accion.responsablesIds.includes(p.id)} />{p.nombre}
            </label>
          ))}
        </fieldset>
      )}
      {accion.tipo === 'MOVER' && (
        <label>Columna de destino
          <select name="columna" defaultValue={accion.columnaId}>
            {opciones.columnas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </label>
      )}
      {accion.tipo === 'COMENTAR' && (
        <label>Comentario<textarea name="comentario" rows={4} required maxLength={5000} defaultValue={accion.comentario} aria-describedby="ayuda-comentario" />
          <span className="ayuda" id="ayuda-comentario">Al publicarlo se añade que viene de Smart Project Agent.</span>
        </label>
      )}
      <p className="suave">Guardar no aplica el cambio: podrás revisarlo y aprobarlo después.</p>
      <div className="fila">
        <button className="principal" disabled={ocupado}>Guardar ajuste</button>
        <button type="button" disabled={ocupado} onClick={alCancelar}>Cancelar</button>
      </div>
    </form>
  );
}
