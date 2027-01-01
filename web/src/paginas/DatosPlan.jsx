import { useState } from 'react';
import { dia } from '../formato.js';

const SEMANA = [[1, 'Lunes'], [2, 'Martes'], [3, 'Miércoles'], [4, 'Jueves'], [5, 'Viernes'], [6, 'Sábado'], [0, 'Domingo']];

/** Nombre, fechas, equipo y calendario. Lo comparten la creación y la edición de un plan. */
export default function DatosPlan({ datos, alCambiar }) {
  const cambiar = (cambio) => alCambiar({ ...datos, ...cambio });
  const campo = (nombre) => ({ value: datos[nombre], onChange: (e) => cambiar({ [nombre]: e.target.value }) });
  const persona = (id, cambio) => cambiar({ equipo: datos.equipo.map((p) => (p.id === id ? { ...p, ...cambio } : p)) });
  const [festivo, setFestivo] = useState('');

  return (
    <>
      <label>Nombre del proyecto<input required maxLength={120} {...campo('nombre')} /></label>
      <label>Qué hay que construir
        <textarea rows={5} maxLength={5000} aria-describedby="ayuda-descripcion" {...campo('descripcion')} />
        <span className="ayuda" id="ayuda-descripcion">Para quién es, qué funciones necesita, con qué tecnología y qué hay que entregar. Cuanto más concreto, mejor será el plan.</span>
      </label>
      <div className="dos-campos">
        <label>Inicio<input type="date" required {...campo('inicio')} /></label>
        <label>Entrega (opcional)<input type="date" min={datos.inicio || undefined} {...campo('entrega')} /></label>
      </div>

      <fieldset className="pila">
        <legend>Equipo</legend>
        <p className="ayuda">El correo servirá para avisar a cada persona de sus tareas; no se envía a la IA. Quita «Recibe tareas» a quien solo revisa, como el cliente.</p>
        {datos.equipo.length > 0 && (
          <table className="tabla equipo">
            <thead><tr><th scope="col">Nombre</th><th scope="col">Rol</th><th scope="col">Correo (opcional)</th><th scope="col">Dedicación</th><th scope="col">Recibe tareas</th><th scope="col"><span className="oculto">Quitar</span></th></tr></thead>
            <tbody>
              {datos.equipo.map((p, i) => {
                const quien = p.nombre || `persona ${i + 1}`;
                return (
                  <tr key={p.id}>
                    <td data-titulo="Nombre"><input required maxLength={100} aria-label={`Nombre de la persona ${i + 1}`} value={p.nombre} onChange={(e) => persona(p.id, { nombre: e.target.value })} /></td>
                    <td data-titulo="Rol"><input maxLength={60} aria-label={`Rol de ${quien}`} value={p.rol} onChange={(e) => persona(p.id, { rol: e.target.value })} /></td>
                    <td data-titulo="Correo (opcional)"><input type="email" autoComplete="off" aria-label={`Correo de ${quien}`} value={p.correo} onChange={(e) => persona(p.id, { correo: e.target.value })} /></td>
                    <td data-titulo="Dedicación">
                      <select aria-label={`Dedicación de ${quien}`} value={p.dedicacion} onChange={(e) => persona(p.id, { dedicacion: Number(e.target.value) })}>
                        {[...new Set([100, 75, 50, 25, p.dedicacion])].sort((a, b) => b - a).map((n) => <option key={n} value={n}>{n} %</option>)}
                      </select>
                    </td>
                    <td data-titulo="Recibe tareas"><input type="checkbox" aria-label={`${quien} recibe tareas`} checked={p.asignable} onChange={(e) => persona(p.id, { asignable: e.target.checked })} /></td>
                    <td><button type="button" className="enlace" aria-label={`Quitar a ${quien}`} onClick={() => cambiar({ equipo: datos.equipo.filter((o) => o.id !== p.id) })}>Quitar</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <button type="button" disabled={datos.equipo.length >= 50} onClick={() => cambiar({
          equipo: [...datos.equipo, { id: crypto.randomUUID(), nombre: '', rol: '', correo: '', dedicacion: 100, asignable: true }],
        })}>Añadir persona</button>
      </fieldset>

      <details>
        <summary>Días de trabajo y festivos</summary>
        <fieldset className="dias">
          <legend>Días laborables</legend>
          {SEMANA.map(([n, nombre]) => (
            <label key={n} className="opcion">
              <input type="checkbox" checked={datos.diasLaborables.includes(n)}
                onChange={(e) => cambiar({ diasLaborables: e.target.checked ? [...datos.diasLaborables, n] : datos.diasLaborables.filter((d) => d !== n) })} />
              {nombre}
            </label>
          ))}
        </fieldset>
        <div className="fila al-pie">
          <label>Festivo o día sin trabajo<input type="date" value={festivo} onChange={(e) => setFestivo(e.target.value)} /></label>
          <button type="button" disabled={!festivo} onClick={() => { cambiar({ festivos: [...new Set([...datos.festivos, festivo])].sort() }); setFestivo(''); }}>Añadir día</button>
        </div>
        {datos.festivos.length > 0 && (
          <ul className="fichas">
            {datos.festivos.map((f) => (
              <li key={f}>{dia(f)}<button type="button" className="enlace" aria-label={`Quitar el ${dia(f)}`} onClick={() => cambiar({ festivos: datos.festivos.filter((o) => o !== f) })}>Quitar</button></li>
            ))}
          </ul>
        )}
      </details>
    </>
  );
}
