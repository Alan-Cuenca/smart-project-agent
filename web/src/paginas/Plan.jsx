import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { calcularCronograma } from '../../../src/core/cronograma.js';
import { compararPlanes } from '../../../src/core/cambiosPlan.js';
import { pedir, useDatos } from '../api.js';
import { useApp } from '../App.jsx';
import { Aviso, Barras, Carga, Insignia, useTitulo } from '../componentes.jsx';
import { dia, fechaHora, plural } from '../formato.js';
import { aFormulario, conDatos, describirCambio, desdeFormulario, eliminarFase, eliminarTarea, guardarFase, guardarTarea, problemas } from '../plan.js';
import Cronograma from './Cronograma.jsx';
import DatosPlan from './DatosPlan.jsx';
import { Dialogo, EditorFase, EditorTarea } from './EditoresPlan.jsx';
import { CrearTablero, EstadoTablero } from './TableroPlan.jsx';

/** Cambios sin guardar de cada plan: sobreviven a visitar otra página de la aplicación. */
const borradores = new Map();

export default function Plan() {
  const { id } = useParams();
  const registro = useDatos(`/planes/${id}`);
  useTitulo(registro.datos?.plan.nombre);
  return (
    <div className="ancho pila">
      <Link to="/planes">Planes</Link>
      <Carga de={registro}>{(datos) => <Editor key={id} registro={datos} fijar={registro.fijar} recargar={registro.recargar} />}</Carga>
    </div>
  );
}

function Editor({ registro, fijar, recargar }) {
  const { id, editable } = registro;
  const { usuario, proyectos } = useApp();
  const navegar = useNavigate();
  const { state: alCrear } = useLocation();
  const enDatos = useSearchParams()[0].get('ver') === 'datos';
  // Recuerda sobre qué versión se hicieron los cambios: si otra persona guardó después, el servidor lo detecta.
  const [borrador, setBorrador] = useState(() => borradores.get(id) ?? { plan: registro.plan, version: registro.version, base: registro.plan });
  const { plan, version, base } = borrador;
  const [abierto, setAbierto] = useState(null); // { tarea } | { fase } | 'aprobar' | 'tablero' | 'eliminar'
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState(null);
  const [conflicto, setConflicto] = useState(null);

  const cronograma = useMemo(() => calcularCronograma(plan), [plan]);
  const sinGuardar = useMemo(() => compararPlanes(base, plan).length, [base, plan]);
  const aprobado = registro.aprobadoEn && !sinGuardar;

  useEffect(() => {
    if (!sinGuardar) { borradores.delete(id); return undefined; }
    borradores.set(id, borrador);
    const avisar = (e) => e.preventDefault();
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [id, borrador, sinGuardar]);

  const estadoTablero = registro.tablero?.estado;
  useEffect(() => {
    if (estadoTablero !== 'CREANDO') return undefined;
    const reloj = setInterval(recargar, 1500);
    // Al terminar hay un proyecto nuevo en la lista.
    return () => { clearInterval(reloj); proyectos.recargar(); };
  }, [estadoTablero, recargar, proyectos.recargar]);

  const cambiar = (nuevo) => { setBorrador((b) => ({ ...b, plan: nuevo })); setAbierto(null); setError(null); };
  const mostrar = (r) => {
    fijar(r);
    setBorrador({ plan: r.plan, version: r.version, base: r.plan });
    setConflicto(null);
  };
  const enviar = async (accion) => {
    setOcupado(true);
    setError(null);
    try {
      await accion();
    } catch (e) {
      if (e.estado === 409 && e.datos?.actual) setConflicto(e.datos.actual);
      else setError(e.message);
    } finally {
      setOcupado(false);
      setAbierto(null);
    }
  };
  const guardar = (nuevo = plan) => enviar(async () => mostrar(await pedir(`/planes/${id}`, { method: 'PUT', cuerpo: { plan: nuevo, version } })));
  const aprobar = () => enviar(async () => mostrar(await pedir(`/planes/${id}/aprobacion`, { method: 'POST', cuerpo: { version } })));
  const eliminar = () => enviar(async () => {
    await pedir(`/planes/${id}`, { method: 'DELETE' });
    borradores.delete(id);
    navegar('/planes');
  });

  const sinTareas = plan.tareas.length === 0;
  const alertas = [
    ...(cronograma.cabe ? [] : [`No cabe en el plazo: termina ${plural(cronograma.diasDeExceso, 'día laborable', 'días laborables')} después de la entrega.`]),
    ...(cronograma.sinResponsable.length ? [`${plural(cronograma.sinResponsable.length, 'tarea no tiene', 'tareas no tienen')} responsable.`] : []),
  ];
  const nuevaTarea = () => setAbierto({ tarea: { nombre: '', descripcion: '', fase: plan.fases.at(-1).clave, dias: 1, responsables: [], dependeDe: [], noAntesDe: null } });
  const claveDatos = JSON.stringify(aFormulario(plan));

  return (
    <>
      <div className="cabecera">
        <div>
          <h1>{plan.nombre}</h1>
          <div className="fila">
            {aprobado ? <Insignia tono="bien">Aprobado</Insignia> : <Insignia tono="neutro">Borrador</Insignia>}
            <span className="suave">{aprobado ? `Por ${registro.aprobadoPor}, ${fechaHora(registro.aprobadoEn)}` : `Guardado ${fechaHora(registro.actualizadoEn)}`}</span>
          </div>
        </div>
        {!aprobado && (
          <button type="button" className="aprobar" disabled={ocupado || sinGuardar > 0 || sinTareas} onClick={() => setAbierto('aprobar')}
            title={sinGuardar ? 'Guarda los cambios antes de aprobar' : undefined}>Aprobar plan</button>
        )}
      </div>

      {alCrear?.avisos?.map((a) => <Aviso key={a} tono="aviso">{a}</Aviso>)}
      {alCrear?.comentario && !registro.aprobadoEn && version === 1 && (
        <div className="nota"><p className="suave">Comentario del agente al prepararlo</p><p className="texto">{alCrear.comentario}</p></div>
      )}
      {aprobado && <EstadoTablero registro={registro} esAdmin={usuario.esAdmin} alCrear={() => setAbierto('tablero')} />}
      {conflicto && (
        <Aviso accion={<button type="button" onClick={() => mostrar(conflicto)}>Descartar los míos y ver su versión</button>}>
          Otra persona guardó cambios en este plan mientras lo editabas. Los tuyos no se han guardado.
        </Aviso>
      )}
      {error && <Aviso>{error}</Aviso>}

      <nav className="pestanas" aria-label="Plan">
        <Link to="." state={alCrear} className={enDatos ? '' : 'active'} aria-current={enDatos ? undefined : 'page'}>Cronograma</Link>
        <Link to="?ver=datos" state={alCrear} className={enDatos ? 'active' : ''} aria-current={enDatos ? 'page' : undefined}>Datos y equipo</Link>
      </nav>

      {/* Oculta en vez de quitarla: así no se pierde lo que se está escribiendo. */}
      <div className="pila" hidden={enDatos}>
        {!sinTareas && (
          <dl className="cifras tres">
            <div><dt>Termina</dt><dd className="grande">{dia(cronograma.fin)}</dd></div>
            <div><dt>Trabajo</dt><dd className="grande">{plural(cronograma.diasLaborables, 'día laborable', 'días laborables')}</dd></div>
            <div><dt>{cronograma.cabe ? 'Margen hasta la entrega' : 'Fuera de plazo'}</dt>
              <dd className="grande">{plan.entrega ? plural(cronograma.cabe ? cronograma.margen : cronograma.diasDeExceso, 'día', 'días') : 'Sin fecha de entrega'}</dd></div>
          </dl>
        )}
        {alertas.map((a) => <Aviso key={a} tono="aviso">{a}</Aviso>)}
        {editable && <PedirCambios id={id} plan={plan} alAplicar={cambiar} />}
        <div className="cabecera">
          <h2>Fases y tareas</h2>
          {editable && <div className="fila">
            <button type="button" disabled={ocupado || plan.fases.length >= 20} onClick={() => setAbierto({ fase: { nombre: '', dependeDe: [plan.fases.at(-1).clave] } })}>Añadir fase</button>
            <button type="button" disabled={ocupado || plan.tareas.length >= 200} onClick={nuevaTarea}>Añadir tarea</button>
          </div>}
        </div>
        <Cronograma plan={plan} cronograma={cronograma} bloqueado={ocupado || !editable}
          alEditarTarea={(tarea) => setAbierto({ tarea })} alEditarFase={(fase) => setAbierto({ fase })} />
        {plan.equipo.some((p) => p.asignable) && !sinTareas && (
          <div className="medio">
            <Barras titulo="Días de trabajo por persona" vacio="" filas={cronograma.equipo
              .filter((c) => plan.equipo.find((p) => p.clave === c.clave).asignable)
              .map((c) => ({ id: c.clave, nombre: plan.equipo.find((p) => p.clave === c.clave).nombre, valor: c.diasLaborables }))} />
          </div>
        )}
      </div>

      <div className="medio pila" hidden={!enDatos}>
        <Datos key={claveDatos} plan={plan} editable={editable} ocupado={ocupado} alGuardar={guardar} />
        <button type="button" className="enlace peligro" disabled={ocupado || estadoTablero === 'CREANDO'} onClick={() => setAbierto('eliminar')}>Eliminar plan</button>
      </div>

      {sinGuardar > 0 && (
        <div className="barra-guardar" role="status">
          <span>{plural(sinGuardar, 'cambio', 'cambios')} sin guardar</span>
          <button type="button" disabled={ocupado} onClick={() => { cambiar(base); setConflicto(null); }}>Descartar</button>
          <button type="button" className="principal" disabled={ocupado} onClick={() => guardar()}>{ocupado ? 'Guardando…' : 'Guardar'}</button>
        </div>
      )}

      {abierto?.tarea && <EditorTarea plan={plan} tarea={abierto.tarea} alAplicar={cambiar} alCerrar={() => setAbierto(null)} guardar={guardarTarea} eliminar={eliminarTarea} />}
      {abierto?.fase && <EditorFase plan={plan} fase={abierto.fase} alAplicar={cambiar} alCerrar={() => setAbierto(null)} guardar={guardarFase} eliminar={eliminarFase} />}
      {abierto === 'aprobar' && (
        <Dialogo titulo="Aprobar plan" alCerrar={() => setAbierto(null)}>
          <p>{plural(plan.fases.length, 'fase', 'fases')} y {plural(plan.tareas.length, 'tarea', 'tareas')}, del {dia(cronograma.inicio)} al {dia(cronograma.fin)}.</p>
          {alertas.map((a) => <Aviso key={a} tono="aviso">{a}</Aviso>)}
          <p className="suave">Aprobarlo no crea nada todavía: después podrás crear su tablero en Trello.</p>
          <div className="fila">
            <button type="button" className="aprobar" disabled={ocupado} onClick={aprobar}>{alertas.length ? 'Aprobar de todos modos' : 'Aprobar'}</button>
            <button type="button" onClick={() => setAbierto(null)}>Cancelar</button>
          </div>
        </Dialogo>
      )}
      {abierto === 'tablero' && <CrearTablero registro={registro} alIniciar={(r) => { mostrar(r); setAbierto(null); }} alCerrar={() => setAbierto(null)} />}
      {abierto === 'eliminar' && (
        <Dialogo titulo="Eliminar plan" alCerrar={() => setAbierto(null)}>
          <p>Se eliminará «{plan.nombre}» con sus {plural(plan.tareas.length, 'tarea', 'tareas')}. No se puede deshacer.{registro.tablero?.url && ' El tablero de Trello y su proyecto no se borran.'}</p>
          <div className="fila">
            <button type="button" className="borrar" disabled={ocupado} onClick={eliminar}>Eliminar plan</button>
            <button type="button" onClick={() => setAbierto(null)}>Cancelar</button>
          </div>
        </Dialogo>
      )}
    </>
  );
}

function Datos({ plan, editable, ocupado, alGuardar }) {
  const [datos, setDatos] = useState(() => aFormulario(plan));
  const [errores, setErrores] = useState([]);
  const enviar = (e) => {
    e.preventDefault();
    const nuevos = desdeFormulario(datos);
    try {
      const nuevo = conDatos(plan, nuevos);
      setErrores([]);
      alGuardar(nuevo);
    } catch (error) {
      setErrores(problemas(error, nuevos));
    }
  };
  return (
    <form onSubmit={enviar}>
      <fieldset className="formulario" disabled={!editable}><DatosPlan datos={datos} alCambiar={setDatos} /></fieldset>
      {editable && <p className="suave">Las fechas se recalculan al guardar. Las tareas de quien quites se quedan sin esa persona.</p>}
      {errores.length > 0 && <Aviso>{errores.join('. ')}</Aviso>}
      {editable && <button className="principal" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Guardar datos'}</button>}
    </form>
  );
}

/** Pide un cambio al agente y enseña qué cambiaría. Nada se aplica sin pulsar el botón. */
function PedirCambios({ id, plan, alAplicar }) {
  const opciones = useDatos('/planes/opciones');
  const [peticion, setPeticion] = useState('');
  const [pidiendo, setPidiendo] = useState(false);
  const [error, setError] = useState(null);
  const [propuesta, setPropuesta] = useState(null); // Con `sobre`, el plan del que partió.
  const ia = opciones.datos?.ia;
  if (ia && !ia.disponible) return <Aviso tono="neutro">El agente no puede proponer cambios, pero puedes editar el plan a mano. {ia.motivo}</Aviso>;

  const pedirCambio = async (e) => {
    e.preventDefault();
    setPidiendo(true);
    setError(null);
    setPropuesta(null);
    try {
      setPropuesta({ sobre: plan, ...(await pedir(`/planes/${id}/ajustes`, { method: 'POST', cuerpo: { plan, peticion } })) });
    } catch (e2) {
      setError(e2.message);
    } finally {
      setPidiendo(false);
    }
  };
  const fin = propuesta && calcularCronograma(propuesta.plan).fin;

  return (
    <section className="pila-corta">
      <form className="redactar" onSubmit={pedirCambio}>
        <label htmlFor="peticion">Pedir un cambio al agente</label>
        <textarea id="peticion" rows={2} maxLength={1000} placeholder="Ej.: añade una fase de seguridad antes de las pruebas" value={peticion} onChange={(e) => setPeticion(e.target.value)} />
        <button disabled={pidiendo || !peticion.trim()}>{pidiendo ? 'Pensando…' : 'Proponer cambio'}</button>
      </form>
      {error && <Aviso>{error}</Aviso>}
      {propuesta && propuesta.sobre !== plan && (
        <Aviso tono="aviso" accion={<button type="button" onClick={() => setPropuesta(null)}>Cerrar</button>}>El plan cambió después de pedir la propuesta. Vuelve a pedirla.</Aviso>
      )}
      {propuesta && propuesta.sobre === plan && (
        <div className="caja pila-corta" role="status">
          {propuesta.avisos.map((a) => <Aviso key={a} tono="aviso">{a}</Aviso>)}
          {propuesta.comentario && <p className="texto">{propuesta.comentario}</p>}
          {propuesta.cambios.length === 0 ? <p className="suave">No propone ningún cambio.</p> : (
            <>
              <p><strong>{propuesta.finAnterior === fin ? `El final no cambia: ${dia(fin)}.` : `El final pasa del ${dia(propuesta.finAnterior)} al ${dia(fin)}.`}</strong></p>
              <ul className="cambios">
                {propuesta.cambios.map((c) => {
                  const { titulo, accion, tono, detalles } = describirCambio(c, plan, propuesta.plan);
                  return (
                    <li key={`${c.elemento}-${c.clave}`}>
                      <Insignia tono={tono}>{accion}</Insignia>
                      <div>{titulo}{detalles.map((d) => <p key={d} className="suave">{d}</p>)}</div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          <div className="fila">
            {propuesta.cambios.length > 0 && <button type="button" className="principal" onClick={() => { alAplicar(propuesta.plan); setPropuesta(null); setPeticion(''); }}>Aplicar al plan</button>}
            <button type="button" onClick={() => setPropuesta(null)}>{propuesta.cambios.length > 0 ? 'Descartar' : 'Cerrar'}</button>
          </div>
        </div>
      )}
    </section>
  );
}
