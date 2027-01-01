import { useState } from 'react';
import { Link } from 'react-router-dom';
import { pedir, useDatos } from '../api.js';
import { Aviso, Carga } from '../componentes.jsx';
import { plural } from '../formato.js';
import { Dialogo } from './EditoresPlan.jsx';

/** Situación del tablero de un plan aprobado: por crear, creándose, a medias o listo. */
export function EstadoTablero({ registro, esAdmin, alCrear }) {
  const { tablero, proyectoId, plan } = registro;
  const total = plan.tareas.length;
  if (!tablero) {
    return (
      <Aviso tono="bien" accion={esAdmin && <button type="button" className="principal" onClick={alCrear}>Crear en Trello</button>}>
        Plan aprobado. {esAdmin ? 'Ya puedes crear su tablero en Trello.' : 'Un administrador puede crear su tablero en Trello.'} Si lo cambias, tendrás que aprobarlo otra vez.
      </Aviso>
    );
  }
  if (tablero.estado === 'CREADO') {
    return (
      <Aviso tono="bien" accion={<div className="fila"><a className="boton" href={tablero.url} target="_blank" rel="noreferrer">Abrir en Trello</a><Link className="boton" to={`/proyectos/${proyectoId}/equipo`}>Avisar al equipo</Link><Link className="boton principal" to={`/proyectos/${proyectoId}`}>Ver proyecto</Link></div>}>
        Tablero creado con {plural(total, 'tarjeta', 'tarjetas')}. Desde ahora, los cambios se hacen en Trello; aquí queda el plan aprobado. En la pestaña Plan del proyecto verás si se cumple.
      </Aviso>
    );
  }
  if (tablero.estado === 'CREANDO') {
    return (
      <div className="nota pila-corta">
        <label htmlFor="avance-tablero">Creando el tablero en Trello: {tablero.hechas} de {plural(total, 'tarjeta', 'tarjetas')}</label>
        <progress id="avance-tablero" max={total} value={tablero.hechas} />
        <p className="suave">Puedes salir de esta página; seguirá creándose.</p>
      </div>
    );
  }
  return (
    <Aviso accion={esAdmin && <button type="button" onClick={alCrear}>{registro.editable ? 'Volver a intentarlo' : 'Continuar'}</button>}>
      No se terminó de crear el tablero{registro.editable ? '' : ` (${tablero.hechas} de ${plural(total, 'tarjeta', 'tarjetas')})`}. {tablero.error}
      {!registro.editable && !tablero.puedeEmpezarDeCero && ' Al continuar no se repetirá lo que ya existe.'}
    </Aviso>
  );
}

export function CrearTablero({ registro, alIniciar, alCerrar }) {
  const opciones = useDatos(`/planes/${registro.id}/tablero`);
  return (
    <Dialogo titulo="Crear en Trello" alCerrar={alCerrar}>
      <Carga de={opciones}>{(d) => <Formulario registro={registro} opciones={d} alIniciar={alIniciar} alCerrar={alCerrar} />}</Carga>
    </Dialogo>
  );
}

function Formulario({ registro, opciones: { aplicaciones: [aplicacion], cuenta, simulacion }, alIniciar, alCerrar }) {
  const { id, version, plan, tablero } = registro;
  const personas = plan.equipo.filter((p) => p.asignable);
  const [usuarios, setUsuarios] = useState(tablero?.usuarios ?? {});
  const [programar, setProgramar] = useState(tablero?.programar ?? false);
  const [creando, setCreando] = useState(false);
  const [error, setError] = useState(null);

  if (!aplicacion.disponible) return <Aviso tono="aviso">Faltan las credenciales de Trello en el archivo <code>.env</code> del servidor.</Aviso>;
  if (simulacion) return <Aviso tono="aviso">El servidor está en modo simulación: no se puede crear el tablero.</Aviso>;

  const crear = async (e) => {
    e.preventDefault();
    setCreando(true);
    setError(null);
    try {
      alIniciar(await pedir(`/planes/${id}/tablero`, {
        method: 'POST',
        cuerpo: {
          tipo: aplicacion.tipo, version, usuarios, programar, zona: Intl.DateTimeFormat().resolvedOptions().timeZone,
          desdeCero: Boolean(tablero?.puedeEmpezarDeCero),
        },
      }));
    } catch (e2) {
      setError(e2.message);
      setCreando(false);
    }
  };

  return (
    <form onSubmit={crear}>
      <p>
        {registro.editable || tablero?.puedeEmpezarDeCero
          ? <>Se creará un tablero privado en la cuenta <strong>@{cuenta.usuario}</strong> con {plural(plan.fases.length, 'lista', 'listas')}, una por fase, y {plural(plan.tareas.length, 'tarjeta', 'tarjetas')} con sus fechas.</>
          : <>Se completará el tablero empezado en la cuenta <strong>@{cuenta.usuario}</strong>.</>}
        {' '}También quedará conectado como proyecto.
      </p>
      {personas.length > 0 && (
        <fieldset className="pila">
          <legend>Usuarios de Trello (opcional)</legend>
          <p className="ayuda">Quien tenga usuario se añadirá al tablero con sus tarjetas asignadas, y Trello puede avisarle. El tuyo es @{cuenta.usuario}. Los demás aparecerán solo en la descripción de cada tarjeta.</p>
          <div className="dos-campos">
            {personas.map((p) => (
              <label key={p.clave}>{p.nombre}
                <input autoComplete="off" placeholder="@usuario" maxLength={101} value={usuarios[p.clave] ?? ''} onChange={(e) => setUsuarios({ ...usuarios, [p.clave]: e.target.value })} />
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div>
        <label className="opcion"><input type="checkbox" checked={programar} onChange={(e) => setProgramar(e.target.checked)} aria-describedby="ayuda-programar" />Auditar y enviar informes automáticamente</label>
        <span className="ayuda" id="ayuda-programar">Te escribirá por correo. Puedes activarlo más tarde en los ajustes del proyecto.</span>
      </div>
      {error && <Aviso>{error}</Aviso>}
      <div className="fila">
        <button className="principal" disabled={creando}>{creando ? 'Empezando…' : registro.editable || tablero?.puedeEmpezarDeCero ? 'Crear tablero' : 'Continuar'}</button>
        <button type="button" onClick={alCerrar}>Cancelar</button>
      </div>
    </form>
  );
}
