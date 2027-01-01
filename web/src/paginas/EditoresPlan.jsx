import { useEffect, useRef, useState } from 'react';
import { Aviso } from '../componentes.jsx';
import { plural } from '../formato.js';
import { problemas } from '../plan.js';

/** Ventana modal nativa: el navegador se ocupa del foco y de cerrarla con Escape. */
export function Dialogo({ titulo, alCerrar, children }) {
  const ref = useRef(null);
  useEffect(() => { ref.current.showModal(); }, []);
  return (
    <dialog ref={ref} onClose={alCerrar} aria-labelledby="titulo-dialogo">
      <h2 id="titulo-dialogo">{titulo}</h2>
      {children}
    </dialog>
  );
}

/** Aplica un cambio y, si el plan resultante no es válido, lo explica sin cerrar. */
function useAplicar(plan, alAplicar) {
  const [errores, setErrores] = useState([]);
  const aplicar = (cambiar) => {
    try {
      alAplicar(cambiar(plan));
    } catch (e) {
      setErrores([...new Set(problemas(e, plan))]);
    }
  };
  return { aplicar, aviso: errores.length > 0 && <Aviso>{errores.join('. ')}</Aviso> };
}

const alternar = (lista, clave, activo) => (activo ? [...lista, clave] : lista.filter((c) => c !== clave));

const Casillas = ({ titulo, ayuda, opciones, elegidas, alCambiar, vacio }) => (
  <fieldset>
    <legend>{titulo}</legend>
    {ayuda && <p className="ayuda">{ayuda}</p>}
    {opciones.length === 0 ? <p className="suave">{vacio}</p> : (
      <div className="casillas">
        {opciones.map((o) => (
          <label key={o.clave} className="opcion">
            <input type="checkbox" checked={elegidas.includes(o.clave)} onChange={(e) => alCambiar(alternar(elegidas, o.clave, e.target.checked))} />{o.nombre}
          </label>
        ))}
      </div>
    )}
  </fieldset>
);

const Botones = ({ alCerrar, alEliminar, children }) => (
  <div className="fila">
    <button className="principal">Aplicar</button>
    <button type="button" onClick={alCerrar}>Cancelar</button>
    {alEliminar && <button type="button" className="enlace peligro" onClick={alEliminar}>{children}</button>}
  </div>
);

export function EditorTarea({ plan, tarea, alAplicar, alCerrar, guardar, eliminar }) {
  const [t, setT] = useState({ ...tarea, noAntesDe: tarea.noAntesDe ?? '' });
  const { aplicar, aviso } = useAplicar(plan, alAplicar);
  const campo = (nombre) => ({ value: t[nombre], onChange: (e) => setT({ ...t, [nombre]: e.target.value }) });
  const esperadas = plan.tareas.filter((o) => o.dependeDe.includes(t.clave));
  const enviar = (e) => { e.preventDefault(); aplicar((p) => guardar(p, { ...t, dias: Number(t.dias) })); };

  return (
    <Dialogo titulo={tarea.clave ? 'Editar tarea' : 'Nueva tarea'} alCerrar={alCerrar}>
      <form onSubmit={enviar}>
        <label>Nombre<input required maxLength={200} {...campo('nombre')} /></label>
        <label>Descripción (opcional)<textarea rows={3} maxLength={2000} {...campo('descripcion')} /></label>
        <div className="dos-campos">
          <label>Fase<select {...campo('fase')}>{plan.fases.map((f) => <option key={f.clave} value={f.clave}>{f.nombre}</option>)}</select></label>
          <label>Duración en días de trabajo<input type="number" required min={1} max={60} step={1} {...campo('dias')} /></label>
        </div>
        <Casillas titulo="Responsables" opciones={plan.equipo.filter((p) => p.asignable)} elegidas={t.responsables}
          alCambiar={(responsables) => setT({ ...t, responsables })} vacio="Añade personas en «Datos y equipo»." />
        <details open={t.dependeDe.length > 0 || Boolean(t.noAntesDe)}>
          <summary>Cuándo puede empezar</summary>
          <Casillas titulo="Espera a que terminen" ayuda="Además de las fases anteriores a la suya."
            opciones={plan.tareas.filter((o) => o.clave !== t.clave)} elegidas={t.dependeDe}
            alCambiar={(dependeDe) => setT({ ...t, dependeDe })} vacio="No hay otras tareas." />
          <label>No empezar antes de (opcional)<input type="date" {...campo('noAntesDe')} /></label>
        </details>
        {esperadas.length > 0 && <p className="suave">La esperan: {esperadas.map((o) => o.nombre).join(', ')}.</p>}
        {aviso}
        <Botones alCerrar={alCerrar} alEliminar={tarea.clave && (() => aplicar((p) => eliminar(p, tarea.clave)))}>Eliminar tarea</Botones>
      </form>
    </Dialogo>
  );
}

export function EditorFase({ plan, fase, alAplicar, alCerrar, guardar, eliminar }) {
  const [f, setF] = useState(fase);
  const { aplicar, aviso } = useAplicar(plan, alAplicar);
  const tareas = plan.tareas.filter((t) => t.fase === fase.clave).length;
  return (
    <Dialogo titulo={fase.clave ? 'Editar fase' : 'Nueva fase'} alCerrar={alCerrar}>
      <form onSubmit={(e) => { e.preventDefault(); aplicar((p) => guardar(p, f)); }}>
        <label>Nombre<input required maxLength={100} value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} /></label>
        <Casillas titulo="Empieza cuando terminen" ayuda="Sin ninguna, puede hacerse a la vez que las demás."
          opciones={plan.fases.filter((o) => o.clave !== f.clave)} elegidas={f.dependeDe}
          alCambiar={(dependeDe) => setF({ ...f, dependeDe })} vacio="No hay otras fases." />
        {aviso}
        <Botones alCerrar={alCerrar} alEliminar={fase.clave && (() => aplicar((p) => eliminar(p, fase.clave)))}>
          {tareas > 0 ? `Eliminar fase y ${plural(tareas, 'tarea', 'tareas')}` : 'Eliminar fase'}
        </Botones>
      </form>
    </Dialogo>
  );
}
