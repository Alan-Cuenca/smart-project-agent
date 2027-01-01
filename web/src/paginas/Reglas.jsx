import { useState } from 'react';
import { Aviso } from '../componentes.jsx';
import { ALERTAS, fechaHora } from '../formato.js';
import { useGuardar } from '../useGuardar.jsx';

const ZONAS = Intl.supportedValuesOf('timeZone');
const VACIA = { rol: '', asignable: true, git: [], correo: null };
// Los números son los de JavaScript: 0 es domingo.
const DIAS = [[1, 'Lunes'], [2, 'Martes'], [3, 'Miércoles'], [4, 'Jueves'], [5, 'Viernes'], [6, 'Sábado'], [0, 'Domingo']];
const RESULTADOS = { EN_CURSO: 'en curso', COMPLETADA: 'completada', FALLIDA: 'falló' };
const claveUsuario = (persona) => `@${persona.usuario?.toLowerCase()}`;

/** Resultado de la última vez que se ejecutó una tarea. */
function Ultima({ tarea }) {
  if (!tarea) return null;
  return <p className="suave">Última vez: {fechaHora(tarea.fecha)}, {RESULTADOS[tarea.estado]}.{tarea.detalle && ` ${tarea.detalle}`}</p>;
}

/** Entrega, zona horaria, simulación, equipo, tareas programadas y alertas. Se guardan juntos. */
export default function Reglas({ proyecto, tablero }) {
  const p = proyecto.datos;
  const { ajustes } = p;
  const { diaria, semanal, equipo: pendientes } = ajustes.programacion;
  const { personas, zona } = tablero.datos;
  const { guardar, guardando, mensaje } = useGuardar(`/proyectos/${p.id}/ajustes`, (nuevo) => { proyecto.fijar(nuevo); tablero.recargar(); });
  const [equipo, setEquipo] = useState(() => personas.map((persona) => {
    const { git, ...datos } = ajustes.equipo[persona.id] ?? ajustes.equipo[claveUsuario(persona)] ?? VACIA;
    return { persona, ...datos, correo: datos.correo ?? '', git: git.join(', ') };
  }));
  const [externos, setExternos] = useState(() => ajustes.externos.map((e) => ({ ...e, correo: e.correo ?? '' })));
  const cambiar = (id, cambio) => setEquipo((filas) => filas.map((f) => (f.persona.id === id ? { ...f, ...cambio } : f)));

  const enviar = (evento) => {
    evento.preventDefault();
    const datos = new FormData(evento.target);
    const activas = datos.getAll('alerta');
    // Se conserva lo configurado para quien no aparece ahora en el tablero.
    const presentes = new Set(personas.flatMap((persona) => [persona.id, claveUsuario(persona)]));
    const ausentes = Object.entries(ajustes.equipo).filter(([clave]) => !presentes.has(clave));
    const configurados = equipo
      .map(({ persona, rol, asignable, git, correo }) =>
        [persona.id, { rol: rol.trim(), asignable, correo: correo.trim() || null, git: git.split(',').map((g) => g.trim()).filter(Boolean) }])
      .filter(([, f]) => f.rol || !f.asignable || f.git.length || f.correo);
    guardar({
      entrega: datos.get('entrega') || null,
      zona: datos.get('zona').trim() || null,
      // Desactivada en el formulario si la impone el servidor: se conserva la del proyecto.
      simulacion: p.simulacion.global ? ajustes.simulacion : datos.has('simulacion'),
      programacion: {
        diaria: { activa: datos.has('diaria'), hora: datos.get('horaDiaria'), dias: datos.getAll('dias').map(Number) },
        semanal: { activa: datos.has('semanal'), hora: datos.get('horaSemanal'), dia: Number(datos.get('diaSemanal')) },
        equipo: { activa: datos.has('pendientes'), hora: datos.get('horaPendientes'), dia: Number(datos.get('diaPendientes')) },
      },
      externos: externos.map((e) => ({ ...e, correo: e.correo.trim() || null })),
      equipo: Object.fromEntries([...ausentes, ...configurados]),
      alertas: {
        desactivadas: Object.keys(ALERTAS).filter((codigo) => !activas.includes(codigo)),
        horasAviso: Number(datos.get('horasAviso')),
        diasInactividad: Number(datos.get('diasInactividad')),
      },
    });
  };

  return (
    <form onSubmit={enviar}>
      <h2>Reglas del proyecto</h2>
      <fieldset className="reglas" disabled={!p.puedeGestionar}>
        <div className="dos-campos">
          <label>Fecha de entrega (opcional)
            <input type="date" name="entrega" defaultValue={ajustes.entrega ?? ''} aria-describedby="ayuda-entrega" />
            <span className="ayuda" id="ayuda-entrega">Ninguna propuesta podrá fijar una fecha posterior.</span>
          </label>
          <label>Zona horaria
            <input name="zona" list="zonas" defaultValue={ajustes.zona ?? ''} placeholder={zona} autoComplete="off" aria-describedby="ayuda-zona" />
            <span className="ayuda" id="ayuda-zona">Decide a qué día pertenece cada fecha. Vacía, usa la del servidor.</span>
          </label>
          <datalist id="zonas">{ZONAS.map((z) => <option key={z} value={z} />)}</datalist>
        </div>

        <div>
          <label className="opcion">
            <input type="checkbox" name="simulacion" disabled={p.simulacion.global} defaultChecked={p.simulacion.activa} aria-describedby="ayuda-simulacion" />
            Modo simulación
          </label>
          <span className="ayuda" id="ayuda-simulacion">
            {p.simulacion.global
              ? 'Está activado para todo el servidor con MODO_SIMULACION.'
              : 'Aprobar una propuesta comprueba el cambio, pero no modifica el tablero.'}
          </span>
        </div>

        <h3>Equipo</h3>
        {equipo.length === 0 ? <p className="suave">El tablero no tiene miembros.</p> : (
          <>
            <p className="suave">Quita «Recibe tareas» a quien solo revisa o supervisa. El correo sirve para avisarle de sus tareas y no se envía a la IA. En Git, escribe los usuarios o correos de sus commits, separados por comas.</p>
            <table className="tabla equipo">
              <thead><tr><th scope="col">Persona</th><th scope="col">Rol</th><th scope="col">Correo</th><th scope="col">Git</th><th scope="col">Recibe tareas</th></tr></thead>
              <tbody>
                {equipo.map(({ persona, rol, asignable, git, correo }) => (
                  <tr key={persona.id}>
                    <td>{persona.nombre}</td>
                    <td data-titulo="Rol"><input aria-label={`Rol de ${persona.nombre}`} value={rol} maxLength={60} onChange={(e) => cambiar(persona.id, { rol: e.target.value })} /></td>
                    <td data-titulo="Correo"><input type="email" autoComplete="off" aria-label={`Correo de ${persona.nombre}`} value={correo} onChange={(e) => cambiar(persona.id, { correo: e.target.value })} /></td>
                    <td data-titulo="Git"><input aria-label={`Git de ${persona.nombre}`} value={git} onChange={(e) => cambiar(persona.id, { git: e.target.value })} /></td>
                    <td data-titulo="Recibe tareas"><input type="checkbox" aria-label={`${persona.nombre} recibe tareas`} checked={asignable} onChange={(e) => cambiar(persona.id, { asignable: e.target.checked })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        {externos.length > 0 && (
          <>
            <h3>Personas sin cuenta en el tablero</h3>
            <p className="suave">Reciben por correo las tareas que les dio el plan. Si alguna se une al tablero o deja el proyecto, quítala de aquí.</p>
            <table className="tabla equipo">
              <thead><tr><th scope="col">Persona</th><th scope="col">Correo</th><th scope="col"><span className="oculto">Quitar</span></th></tr></thead>
              <tbody>
                {externos.map((e) => (
                  <tr key={e.clave}>
                    <td>{e.nombre}</td>
                    <td data-titulo="Correo"><input type="email" autoComplete="off" aria-label={`Correo de ${e.nombre}`} value={e.correo}
                      onChange={(ev) => setExternos((x) => x.map((o) => (o.clave === e.clave ? { ...o, correo: ev.target.value } : o)))} /></td>
                    <td><button type="button" className="enlace" aria-label={`Quitar a ${e.nombre}`} onClick={() => setExternos((x) => x.filter((o) => o.clave !== e.clave))}>Quitar</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        <h3>Tareas programadas</h3>
        {!p.tareas.enServidor && <Aviso tono="neutro">Las ejecuta otro programa, como GitHub Actions, así que pueden empezar algo después de la hora elegida.</Aviso>}
        {p.tareas.enServidor && p.tareas.sinAuditoria && <Aviso tono="aviso">No se harán auditorías automáticas. {p.tareas.sinAuditoria}</Aviso>}
        {p.tareas.enServidor && !p.tareas.correo && <Aviso tono="neutro">Este servidor no tiene correo configurado: no se avisará de las auditorías ni se enviarán el informe semanal y los pendientes.</Aviso>}
        <div className="programada">
          <label className="opcion"><input type="checkbox" name="diaria" defaultChecked={diaria.activa} />Auditar automáticamente</label>
          <p className="ayuda">Escribe al gestor solo si hay propuestas o alertas graves. Cada auditoría usa la IA y sustituye las propuestas sin decidir.</p>
          <div className="fila">
            <label>Hora<input type="time" name="horaDiaria" required defaultValue={diaria.hora} /></label>
            <fieldset className="dias">
              <legend>Días</legend>
              {DIAS.map(([n, nombre]) => (
                <label key={n} className="opcion"><input type="checkbox" name="dias" value={n} defaultChecked={diaria.dias.includes(n)} />{nombre}</label>
              ))}
            </fieldset>
          </div>
          <Ultima tarea={p.tareas.ultimas.find((t) => t.tarea === 'diaria')} />
        </div>
        <div className="programada">
          <label className="opcion"><input type="checkbox" name="semanal" defaultChecked={semanal.activa} />Enviar el informe semanal al gestor</label>
          <p className="ayuda">Avance, alertas, próximas entregas y equipo. No usa la IA.</p>
          <div className="fila">
            <label>Hora<input type="time" name="horaSemanal" required defaultValue={semanal.hora} /></label>
            <label>Día
              <select name="diaSemanal" defaultValue={semanal.dia}>{DIAS.map(([n, nombre]) => <option key={n} value={n}>{nombre}</option>)}</select>
            </label>
          </div>
          <Ultima tarea={p.tareas.ultimas.find((t) => t.tarea === 'semanal')} />
        </div>
        <div className="programada">
          <label className="opcion"><input type="checkbox" name="pendientes" defaultChecked={pendientes.activa} />Enviar a cada persona sus pendientes</label>
          <p className="ayuda">Escribe al equipo cada semana sin pedir confirmación, solo a quien tenga tareas abiertas y correo. En modo simulación no se envía.</p>
          <div className="fila">
            <label>Hora<input type="time" name="horaPendientes" required defaultValue={pendientes.hora} /></label>
            <label>Día
              <select name="diaPendientes" defaultValue={pendientes.dia}>{DIAS.map(([n, nombre]) => <option key={n} value={n}>{nombre}</option>)}</select>
            </label>
          </div>
          <Ultima tarea={p.tareas.ultimas.find((t) => t.tarea === 'equipo')} />
        </div>

        <h3>Alertas activas</h3>
        <div className="lista-alertas">
          {Object.entries(ALERTAS).map(([codigo, texto]) => (
            <label key={codigo} className="opcion">
              <input type="checkbox" name="alerta" value={codigo} defaultChecked={!ajustes.alertas.desactivadas.includes(codigo)} />{texto}
            </label>
          ))}
        </div>
        <div className="dos-campos">
          <label>Avisar de vencimientos (horas antes)
            <input type="number" name="horasAviso" required min={1} max={336} defaultValue={ajustes.alertas.horasAviso} />
          </label>
          <label>Repositorio inactivo (días sin commits)
            <input type="number" name="diasInactividad" required min={1} max={28} defaultValue={ajustes.alertas.diasInactividad} />
          </label>
        </div>
      </fieldset>
      {mensaje}
      {p.puedeGestionar && <button disabled={guardando}>Guardar reglas</button>}
    </form>
  );
}
