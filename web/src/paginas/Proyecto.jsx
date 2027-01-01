import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useOutletContext, useParams } from 'react-router-dom';
import { pedir, useDatos } from '../api.js';
import { useApp } from '../App.jsx';
import { Aviso, Barras, Carga, Insignia, Nivel, useTitulo } from '../componentes.jsx';
import { dia, ESTADOS_TAREA, EVENTOS, fecha, fechaHora, plural, porDecidir, SEVERIDADES, tareasConAtencion } from '../formato.js';
import { useGuardar } from '../useGuardar.jsx';
import Reglas from './Reglas.jsx';
import EditorEstados, { mapaInicial } from './EditorEstados.jsx';

const INTERVALO_MS = 2000;

/** Cabecera y pestañas comunes. Pasa el proyecto y su tablero actual a cada pestaña. */
export default function Proyecto() {
  const { id } = useParams();
  const { proyectos, propuestas } = useApp();
  const proyecto = useDatos(`/proyectos/${id}`);
  const tablero = useDatos(`/proyectos/${id}/snapshot`);
  const [aviso, setAviso] = useState(null);
  useTitulo(proyecto.datos?.nombre);
  useEffect(() => setAviso(null), [id]);

  // Mientras hay una auditoría en curso se consulta su estado; al terminar se refresca todo.
  const auditando = proyecto.datos?.auditando ?? false;
  const recargarProyecto = proyecto.recargar;
  const recargarTodo = () => { proyectos.recargar(); propuestas.recargar(); tablero.recargar(); };
  useEffect(() => {
    if (!auditando) return undefined;
    const reloj = setInterval(recargarProyecto, INTERVALO_MS);
    return () => { clearInterval(reloj); recargarTodo(); };
  }, [auditando, recargarProyecto]);

  const auditar = async () => {
    setAviso(null);
    try {
      await pedir(`/proyectos/${id}/auditorias`, { method: 'POST' });
      await proyecto.recargar();
      // Una auditoría muy rápida puede terminar antes de la primera consulta.
      recargarTodo();
    } catch (e) {
      setAviso(e.message);
    }
  };

  return (
    <Carga de={proyecto}>
      {(p) => (
        <div className="pila">
          <div className="cabecera">
            <div>
              <Link to="/">Proyectos</Link>
              <h1>{p.nombre}</h1>
              {tablero.datos?.tablero.url && <a href={tablero.datos.tablero.url} target="_blank" rel="noreferrer">Abrir tablero</a>}
            </div>
            {p.puedeGestionar && (
              <button type="button" className="principal" onClick={auditar} disabled={auditando}>
                {auditando ? 'Auditando…' : 'Auditar ahora'}
              </button>
            )}
          </div>
          {p.simulacion.activa && <Aviso tono="aviso">Modo simulación: aprobar una propuesta no modificará el tablero.</Aviso>}
          {aviso && <Aviso>{aviso}</Aviso>}
          {!auditando && p.ultimoIntento?.estado === 'FALLIDA' && <Aviso>La última auditoría falló: {p.ultimoIntento.error}</Aviso>}
          <nav className="pestanas" aria-label="Secciones del proyecto">
            <NavLink to={`/proyectos/${id}`} end>Resumen</NavLink>
            {p.tienePlan && <NavLink to={`/proyectos/${id}/plan`}>Plan</NavLink>}
            <NavLink to={`/proyectos/${id}/informes`}>Informes</NavLink>
            <NavLink to={`/proyectos/${id}/codigo`}>Código</NavLink>
            <NavLink to={`/proyectos/${id}/agente`}>Agente</NavLink>
            {p.puedeGestionar && <NavLink to={`/proyectos/${id}/equipo`}>Equipo</NavLink>}
            <NavLink to={`/proyectos/${id}/historial`}>Historial</NavLink>
            <NavLink to={`/proyectos/${id}/ajustes`}>Ajustes</NavLink>
          </nav>
          <Outlet key={id} context={{ proyecto, tablero }} />
        </div>
      )}
    </Carga>
  );
}

export function Resumen() {
  const { proyecto: { datos: proyecto }, tablero } = useOutletContext();
  const { propuestas } = useApp();
  const pendientes = propuestas.datos?.acciones.filter((a) => a.proyectoId === proyecto.id && porDecidir(a)) ?? [];

  return (
    <div className="pila">
      <Diagnostico proyecto={proyecto} pendientes={pendientes.length} />
      <Carga de={tablero}>
        {({ metricas: m, tareas, alertas, entrega, zona }) => (
          <div className="pila">
            <dl className="cifras">
              <div className="avance">
                <dt>Avance</dt>
                <dd>{m.porcentajeAvance}%</dd>
                <div className="medidor" aria-hidden="true"><span style={{ width: `${m.porcentajeAvance}%` }} /></div>
                <p className="suave">{m.completadas} de {plural(m.total, 'tarea completada', 'tareas completadas')}</p>
                {entrega && <p className="suave">{textoEntrega(entrega)}</p>}
              </div>
              <div><dt>Abiertas</dt><dd>{m.abiertas}</dd></div>
              <div><dt>Retrasadas</dt><dd>{m.retrasadas}</dd></div>
              <div><dt>Sin responsable</dt><dd>{m.sinResponsable}</dd></div>
            </dl>
            <Alertas proyecto={proyecto} delTablero={alertas} />
            <Atencion tareas={tareas} abiertas={m.abiertas} zona={zona} />
            <div className="dos">
              <Barras titulo="Tareas por estado"
                filas={Object.entries(ESTADOS_TAREA).map(([id, nombre]) => ({ id, nombre, valor: m.porEstado[id] }))} />
              <Barras titulo="Tareas abiertas por persona" vacio="El tablero no tiene miembros."
                filas={m.cargaPorPersona.map((c) => ({ id: c.id, nombre: c.nombre, valor: c.abiertas })).sort((a, b) => b.valor - a.valor)} />
            </div>
          </div>
        )}
      </Carga>
    </div>
  );
}

const textoEntrega = ({ dia: d, diasRestantes: n }) => {
  if (n < 0) return `La entrega era el ${dia(d)}`;
  return `Entrega el ${dia(d)}: ${n === 0 ? 'es hoy' : `${n === 1 ? 'queda' : 'quedan'} ${plural(n, 'día', 'días')}`}`;
};

/** Las del código llegan después, porque leer el repositorio tarda más que leer el tablero. */
function Alertas({ proyecto, delTablero }) {
  const { datos } = useDatos(`/proyectos/${proyecto.id}/codigo`);
  const orden = Object.keys(SEVERIDADES);
  const alertas = [...delTablero, ...(datos?.codigo?.alertas ?? [])]
    .sort((a, b) => orden.indexOf(a.severidad) - orden.indexOf(b.severidad));
  if (alertas.length === 0) return null;
  return (
    <section className="panel">
      <h2>Alertas</h2>
      <ul className="alertas">
        {alertas.map((a) => (
          <li key={a.codigo}>
            <Insignia tono={SEVERIDADES[a.severidad].tono}>{SEVERIDADES[a.severidad].texto}</Insignia>
            <span>{a.mensaje}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Diagnostico({ proyecto, pendientes }) {
  const { ultimaAuditoria: ultima } = proyecto;
  if (!ultima) {
    return (
      <Aviso tono="neutro">
        {proyecto.puedeGestionar
          ? 'Audita el proyecto para obtener un diagnóstico y propuestas de cambio.'
          : 'Este proyecto todavía no se ha auditado.'}
      </Aviso>
    );
  }
  return (
    <section className="panel">
      <div className="fila">
        <h2>Diagnóstico del agente</h2>
        <Nivel que="Riesgo" nivel={ultima.riesgo} />
        <span className="suave">{fechaHora(ultima.fecha)}</span>
      </div>
      <p>{ultima.resumen}</p>
      {ultima.errorCodigo && <p className="suave">Esta auditoría no pudo leer el repositorio: {ultima.errorCodigo}</p>}
      <div className="fila">
        {pendientes > 0 && <Link className="boton" to="/propuestas">Revisar {plural(pendientes, 'propuesta', 'propuestas')}</Link>}
        {ultima.discrepancias > 0 && (
          <Link className="boton" to={`/proyectos/${proyecto.id}/codigo`}>
            Ver {plural(ultima.discrepancias, 'discrepancia', 'discrepancias')} con el código
          </Link>
        )}
      </div>
      {ultima.descartadas.length > 0 && (
        <details>
          <summary>{plural(ultima.descartadas.length, 'propuesta descartada', 'propuestas descartadas')} por la validación</summary>
          <ul>{ultima.descartadas.map((d, i) => <li key={i}>{d.codigo}: {d.motivo}</li>)}</ul>
        </details>
      )}
    </section>
  );
}

function Atencion({ tareas, abiertas, zona }) {
  const filas = tareasConAtencion(tareas, new Date(), zona);
  return (
    <section className="panel">
      <h2>Requieren atención</h2>
      {filas.length === 0 ? (
        <p className="suave">{abiertas === 0 ? 'No quedan tareas abiertas.' : 'Ninguna tarea está retrasada, por vencer o sin responsable.'}</p>
      ) : (
        <table className="tabla">
          <thead><tr><th scope="col">Tarea</th><th scope="col">Motivo</th><th scope="col">Fecha límite</th><th scope="col">Responsables</th></tr></thead>
          <tbody>
            {filas.map(({ tarea: t, motivos }) => (
              <tr key={t.id}>
                <td>{t.url ? <a href={t.url} target="_blank" rel="noreferrer">{t.nombre}</a> : t.nombre}</td>
                <td>{motivos.map((m) => <Insignia key={m.texto} tono={m.tono}>{m.texto}</Insignia>)}</td>
                <td>{t.fechaLimite ? fecha(t.fechaLimite, zona) : 'Sin fecha'}</td>
                <td>{t.responsables.map((r) => r.nombre).join(', ') || 'Nadie'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function Historial() {
  const { id } = useParams();
  const historial = useDatos(`/proyectos/${id}/historial`);
  return (
    <Carga de={historial}>
      {({ historial: eventos }) => (eventos.length === 0
        ? <p className="suave">Aquí aparecerá cada propuesta, quién la decidió y qué pasó.</p>
        : (
          <ol className="linea-tiempo">
            {eventos.map((e, i) => (
              <li key={i}>
                <strong>{EVENTOS[e.evento]}</strong>{e.usuario && ` por ${e.usuario}`}: <Link to={`/propuestas/${e.accionId}`}>{e.tarea}</Link>
                <p className="suave">{fechaHora(e.fecha)} · {e.detalle ?? e.cambio}</p>
              </li>
            ))}
          </ol>
        ))}
    </Carga>
  );
}

export function Ajustes() {
  const { proyecto, tablero } = useOutletContext();
  return (
    <div className="estrecho pila">
      <Datos proyecto={proyecto} />
      <Carga de={tablero}>
        {(t) => (
          <>
            <Reglas proyecto={proyecto} tablero={tablero} />
            <Estados proyecto={proyecto} tablero={tablero} columnas={t.columnas} />
          </>
        )}
      </Carga>
    </div>
  );
}

function Datos({ proyecto }) {
  const { usuario, proyectos } = useApp();
  const p = proyecto.datos;
  const { guardar, guardando, mensaje } = useGuardar(`/proyectos/${p.id}`, (nuevo) => { proyecto.fijar(nuevo); proyectos.recargar(); });
  const enviar = (evento) => {
    evento.preventDefault();
    const datos = Object.fromEntries(new FormData(evento.target));
    guardar({ ...datos, repositorioUrl: datos.repositorioUrl.trim() || null });
  };
  return (
    <form onSubmit={enviar}>
      <h2>Datos del proyecto</h2>
      {!usuario.esAdmin && <p className="suave">Solo un administrador puede cambiarlos.</p>}
      <label>Nombre<input name="nombre" required defaultValue={p.nombre} disabled={!usuario.esAdmin} /></label>
      <label>Correo del gestor
        <input name="emailGestor" type="email" required defaultValue={p.emailGestor} disabled={!usuario.esAdmin} aria-describedby="ayuda-gestor" />
        <span className="ayuda" id="ayuda-gestor">Recibe las propuestas y puede aprobarlas.</span>
      </label>
      <label>Repositorio de GitHub o GitLab (opcional)<input name="repositorioUrl" type="url" defaultValue={p.repositorioUrl ?? ''} disabled={!usuario.esAdmin} /></label>
      {mensaje}
      {usuario.esAdmin && <button disabled={guardando}>Guardar datos</button>}
    </form>
  );
}

function Estados({ proyecto, tablero, columnas }) {
  const p = proyecto.datos;
  const [mapa, setMapa] = useState(() => mapaInicial(columnas, p.mapaEstados));
  const { guardar, guardando, mensaje } = useGuardar(`/proyectos/${p.id}/estados`, (nuevo) => { proyecto.fijar(nuevo); tablero.recargar(); });
  return (
    <form onSubmit={(e) => { e.preventDefault(); guardar(mapa); }}>
      <EditorEstados columnas={columnas} mapa={mapa} alCambiar={setMapa} deshabilitado={!p.puedeGestionar} />
      {mensaje}
      {p.puedeGestionar && <button disabled={guardando}>Guardar estados</button>}
    </form>
  );
}
