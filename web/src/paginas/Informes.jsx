import { useState } from 'react';
import { useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { pedir, useDatos } from '../api.js';
import Burndown from '../Burndown.jsx';
import { Aviso, Barras, Carga, Insignia } from '../componentes.jsx';
import { aCampoFecha, dia, ESTADOS_TAREA, fecha, fechaHora, plural } from '../formato.js';

export default function Informes() {
  const { id } = useParams();
  const { proyecto: { datos: proyecto } } = useOutletContext();
  const [parametros, setParametros] = useSearchParams();
  const elegido = parametros.get('sprint') ?? '';
  const lectura = useDatos(`/proyectos/${id}/informe${elegido ? `?sprint=${encodeURIComponent(elegido)}` : ''}`);
  const [editando, setEditando] = useState(null); // null | 'nuevo' | 'actual'
  const elegir = (sprint) => { setEditando(null); setParametros(sprint ? { sprint } : {}); };

  if (lectura.error?.estado === 404 && elegido) {
    return <Aviso accion={<button type="button" onClick={() => elegir('')}>Ver el proyecto</button>}>Este sprint ya no existe.</Aviso>;
  }
  return (
    <Carga de={lectura}>
      {({ sprint, sprints, informe, zona, opciones, avisos }) => (
        <div className="pila">
          <div className="fila no-imprimir">
            <label className="en-linea">Informe de
              <select value={elegido} onChange={(e) => elegir(e.target.value)}>
                <option value="">Todo el proyecto</option>
                {sprints.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
              </select>
            </label>
            {proyecto.puedeGestionar && <button type="button" onClick={() => setEditando('nuevo')}>Nuevo sprint</button>}
            {proyecto.puedeGestionar && sprint && <button type="button" onClick={() => setEditando('actual')}>Editar</button>}
            <button type="button" onClick={() => window.print()}>Imprimir o guardar PDF</button>
          </div>
          {avisos.map((a) => <Aviso key={a} tono="aviso">{a}</Aviso>)}
          {editando ? (
            <FormularioSprint key={editando} ruta={`/proyectos/${id}/sprints`} sprint={editando === 'actual' ? sprint : null} opciones={opciones}
              alGuardar={(s) => { elegir(s.id); if (s.id === elegido) lectura.recargar(); }}
              alBorrar={() => elegir('')} alCancelar={() => setEditando(null)} />
          ) : (
            <Informe proyecto={proyecto} sprint={sprint} informe={informe} zona={zona} alResumir={lectura.recargar} />
          )}
        </div>
      )}
    </Carga>
  );
}

const ESTADO_SPRINT = {
  futuro: () => 'Aún no empieza',
  activo: (i) => (i.diasRestantes === 0 ? 'Termina hoy' : `${i.diasRestantes === 1 ? 'Queda' : 'Quedan'} ${plural(i.diasRestantes, 'día', 'días')}`),
  terminado: () => 'Terminado',
};

function Informe({ proyecto, sprint, informe: i, zona, alResumir }) {
  return (
    <article className="pila">
      <header>
        <div className="fila">
          <h2 className="grande">{sprint ? sprint.nombre : 'Todo el proyecto'}</h2>
          {sprint && <Insignia tono="neutro">{ESTADO_SPRINT[i.estado](i)}</Insignia>}
        </div>
        <p className="suave">Del {dia(i.inicio)} al {dia(i.fin)}</p>
      </header>

      {i.total === 0 ? (
        <Aviso tono="neutro">{sprint
          ? 'Ninguna tarea corresponde a este sprint. Edítalo para cambiar cómo se eligen.'
          : 'El tablero no tiene tareas.'}</Aviso>
      ) : (
        <>
          {sprint && <Resumen proyecto={proyecto} sprint={sprint} alResumir={alResumir} />}
          <dl className={`cifras ${sprint ? '' : 'tres'}`}>
            <div><dt>Completadas</dt><dd>{i.completadas} de {i.total}</dd></div>
            <div><dt>Avance</dt><dd>{i.porcentaje}%</dd></div>
            <div><dt>Pendientes</dt><dd>{i.pendientes}</dd></div>
            {sprint && <div><dt>Añadidas después de empezar</dt><dd>{i.agregadas}</dd></div>}
          </dl>
          <section className="panel">
            <h2>Burndown</h2>
            {i.proyeccion && (
              <p>Al ritmo actual, terminaría el {dia(i.proyeccion.termina)}{i.proyeccion.aTiempo ? ', a tiempo.' : ', después del fin del sprint.'}</p>
            )}
            {i.estado === 'futuro' ? <p className="suave">El gráfico empezará con el sprint.</p> : <Burndown puntos={i.burndown} />}
            {i.sinFechaCierre > 0 && (
              <p className="suave">
                El gráfico no incluye {plural(i.sinFechaCierre, 'tarea completada', 'tareas completadas')} cuya fecha de cierre no se conoce.
              </p>
            )}
          </section>
          <div className="dos">
            <Barras titulo="Completadas por persona" filas={i.porPersona.map((p) => ({ id: p.nombre, nombre: p.nombre, valor: p.completadas }))} />
            <Barras titulo="Pendientes por persona" filas={i.porPersona.map((p) => ({ id: p.nombre, nombre: p.nombre, valor: p.pendientes }))} />
          </div>
          <Tareas titulo="Pendientes" tareas={i.tareasPendientes} vacio="No queda ninguna."
            columna="Fecha límite" valor={(t) => (
              <>{t.fechaLimite ? fecha(t.fechaLimite, zona) : 'Sin fecha'} {t.retrasada && <Insignia tono="mal">Retrasada</Insignia>}</>
            )} />
          <Tareas titulo="Completadas" tareas={i.tareasCompletadas} vacio="Ninguna todavía."
            columna="Cerrada el" valor={(t) => (t.completadaEn ? fecha(t.completadaEn, zona) : 'No se conoce')} />
        </>
      )}
    </article>
  );
}

function Tareas({ titulo, tareas, vacio, columna, valor }) {
  return (
    <section className="panel">
      <h2>{titulo}</h2>
      {tareas.length === 0 ? <p className="suave">{vacio}</p> : (
        <table className="tabla">
          <thead><tr><th scope="col">Tarea</th><th scope="col">Estado</th><th scope="col">Responsables</th><th scope="col">{columna}</th></tr></thead>
          <tbody>
            {tareas.map((t) => (
              <tr key={t.id}>
                <td>{t.url ? <a href={t.url} target="_blank" rel="noreferrer">{t.nombre}</a> : t.nombre}</td>
                <td>{ESTADOS_TAREA[t.estado]}</td>
                <td>{t.responsables.join(', ') || 'Nadie'}</td>
                <td>{valor(t)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Resumen({ proyecto, sprint, alResumir }) {
  const [estado, setEstado] = useState({});
  const redactar = async () => {
    setEstado({ ocupado: true });
    try {
      await pedir(`/proyectos/${proyecto.id}/sprints/${sprint.id}/resumen`, { method: 'POST' });
      await alResumir();
      setEstado({});
    } catch (e) {
      setEstado({ error: e.message });
    }
  };
  if (!sprint.resumen && !proyecto.puedeGestionar) return null;
  return (
    <section className={`panel ${sprint.resumen ? '' : 'no-imprimir'}`}>
      <h2>Resumen</h2>
      {sprint.resumen
        ? <><p className="texto">{sprint.resumen}</p><p className="suave">Redactado por el agente el {fechaHora(sprint.resumenEn)}. Revísalo antes de compartirlo.</p></>
        : <p className="suave">El agente puede redactarlo a partir de las cifras de este informe.</p>}
      {estado.error && <Aviso>{estado.error}</Aviso>}
      {proyecto.puedeGestionar && (
        <button type="button" className="no-imprimir" onClick={redactar} disabled={estado.ocupado}>
          {estado.ocupado ? 'Redactando…' : sprint.resumen ? 'Volver a redactar' : 'Redactar resumen'}
        </button>
      )}
    </section>
  );
}

const DOS_SEMANAS = 13 * 24 * 60 * 60 * 1000;

function FormularioSprint({ ruta, sprint, opciones, alGuardar, alBorrar, alCancelar }) {
  const [tipo, setTipo] = useState(sprint?.alcance.tipo ?? 'fechas');
  const [estado, setEstado] = useState({});
  const [confirmando, setConfirmando] = useState(false);

  const enviar = async (peticion, despues) => {
    setEstado({ ocupado: true });
    try {
      despues(await peticion());
    } catch (e) {
      setEstado({ error: e.message });
    }
  };
  const guardar = (evento) => {
    evento.preventDefault();
    const { nombre, inicio, fin, valor } = Object.fromEntries(new FormData(evento.target));
    const cuerpo = { nombre, inicio, fin, alcance: valor === undefined ? { tipo } : { tipo, valor } };
    enviar(() => pedir(sprint ? `${ruta}/${sprint.id}` : ruta, { method: sprint ? 'PUT' : 'POST', cuerpo }), alGuardar);
  };

  return (
    <form className="caja estrecho" onSubmit={guardar}>
      <h2>{sprint ? 'Editar sprint' : 'Nuevo sprint'}</h2>
      <label>Nombre<input name="nombre" required maxLength={100} autoFocus defaultValue={sprint?.nombre} /></label>
      <div className="dos-campos">
        <label>Inicio<input type="date" name="inicio" required defaultValue={sprint?.inicio ?? aCampoFecha(Date.now())} /></label>
        <label>Fin<input type="date" name="fin" required defaultValue={sprint?.fin ?? aCampoFecha(Date.now() + DOS_SEMANAS)} /></label>
      </div>
      <label>Tareas del sprint
        <select value={tipo} onChange={(e) => setTipo(e.target.value)}>
          <option value="fechas">Las que vencen entre esas fechas</option>
          <option value="columna">Las de una columna</option>
          {opciones.etiquetas.length > 0 && <option value="etiqueta">Las que tienen una etiqueta</option>}
          <option value="todo">Todas las del tablero</option>
        </select>
      </label>
      {tipo === 'columna' && (
        <label>Columna
          <select key="columna" name="valor" defaultValue={sprint?.alcance.valor}>
            {opciones.columnas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
          <span className="ayuda">Útil si cada columna es un sprint o una fase.</span>
        </label>
      )}
      {tipo === 'etiqueta' && (
        <label>Etiqueta
          <select key="etiqueta" name="valor" defaultValue={sprint?.alcance.valor}>
            {opciones.etiquetas.map((e) => <option key={e}>{e}</option>)}
          </select>
        </label>
      )}
      {estado.error && <Aviso>{estado.error}</Aviso>}
      <div className="fila">
        <button className="principal" disabled={estado.ocupado}>{sprint ? 'Guardar sprint' : 'Crear sprint'}</button>
        <button type="button" onClick={alCancelar} disabled={estado.ocupado}>Cancelar</button>
        {sprint && (
          <button type="button" disabled={estado.ocupado} onClick={() => (confirmando
            ? enviar(() => pedir(`${ruta}/${sprint.id}`, { method: 'DELETE' }), alBorrar) : setConfirmando(true))}>
            {confirmando ? 'Confirmar borrado' : 'Borrar sprint'}
          </button>
        )}
      </div>
      {confirmando && <p className="suave">Se borrarán el sprint y su resumen. Las tareas del tablero no cambian.</p>}
    </form>
  );
}
