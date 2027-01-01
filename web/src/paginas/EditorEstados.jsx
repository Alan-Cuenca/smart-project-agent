import { ESTADOS_TAREA } from '../formato.js';

/** Estado inicial de cada columna: el configurado o sugerido; si no hay pista, lo decide cada tarea. */
export const mapaInicial = (columnas, configurado = {}) => Object.fromEntries(columnas.map((c) => [
  c.id, configurado[c.id] ?? (c.origenEstado === 'sin_clasificar' ? 'por_tarea' : c.estado),
]));

export default function EditorEstados({ columnas, mapa, alCambiar, deshabilitado }) {
  return (
    <fieldset disabled={deshabilitado} className="pila">
      <legend>Qué significa cada columna</legend>
      <p className="suave">
        Elige «Depende de cada tarea» si la columna es una fase o un sprint: sus tareas cuentan como
        pendientes hasta que se marquen como completadas en el tablero.
      </p>
      <table className="tabla">
        <thead><tr><th scope="col">Columna</th><th scope="col">Estado</th></tr></thead>
        <tbody>
          {columnas.map((c) => (
            <tr key={c.id}>
              <td id={`col-${c.id}`}>{c.nombre}</td>
              <td>
                <select aria-labelledby={`col-${c.id}`} value={mapa[c.id]}
                  onChange={(e) => alCambiar({ ...mapa, [c.id]: e.target.value })}>
                  {Object.entries(ESTADOS_TAREA).map(([valor, texto]) => <option key={valor} value={valor}>{texto}</option>)}
                  <option value="por_tarea">Depende de cada tarea</option>
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </fieldset>
  );
}
