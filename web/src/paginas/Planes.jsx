import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { pedir, useDatos } from '../api.js';
import { Aviso, Carga, Insignia, useTitulo } from '../componentes.jsx';
import { aCampoFecha, dia, fechaHora, plural } from '../formato.js';
import { aFormulario, desdeFormulario } from '../plan.js';
import DatosPlan from './DatosPlan.jsx';

export default function Planes() {
  useTitulo('Planes');
  const planes = useDatos('/planes');
  return (
    <>
      <div className="cabecera">
        <h1>Planes</h1>
        <Link className="boton principal" to="/planes/nuevo">Nuevo plan</Link>
      </div>
      <Carga de={planes}>
        {({ planes: lista }) => (lista.length === 0 ? (
          <div className="vacio"><p>Describe un proyecto y el agente propondrá sus fases, tareas y fechas para que las revises.</p></div>
        ) : (
          <ul className="lista">
            {lista.map((p) => (
              <li key={p.id}>
                <div>
                  <Link className="titulo" to={`/planes/${p.id}`}>{p.nombre}</Link>
                  <p className="suave">{p.fin ? `${plural(p.tareas, 'tarea', 'tareas')}, del ${dia(p.inicio)} al ${dia(p.fin)}` : 'Sin tareas todavía'}</p>
                </div>
                <div className="derecha">
                  <div className="fila">
                    {!p.cabe && <Insignia tono="mal">No cabe en el plazo</Insignia>}
                    {p.tablero === 'FALLIDA' && <Insignia tono="mal">Tablero sin terminar</Insignia>}
                    {p.tablero === 'CREADO' ? <Insignia tono="bien">En Trello</Insignia>
                      : p.aprobadoEn ? <Insignia tono="bien">Aprobado</Insignia> : <Insignia tono="neutro">Borrador</Insignia>}
                  </div>
                  <span className="suave">{fechaHora(p.actualizadoEn)}</span>
                </div>
              </li>
            ))}
          </ul>
        ))}
      </Carga>
    </>
  );
}

export function NuevoPlan() {
  useTitulo('Nuevo plan');
  const opciones = useDatos('/planes/opciones');
  return (
    <div className="medio pila">
      <div><Link to="/planes">Planes</Link><h1>Nuevo plan</h1></div>
      <Carga de={opciones}>{({ plantillas, ia }) => <Formulario plantillas={plantillas} ia={ia} />}</Carga>
    </div>
  );
}

function Formulario({ plantillas, ia }) {
  const navegar = useNavigate();
  const [datos, setDatos] = useState(() => aFormulario({ inicio: aCampoFecha(new Date()) }));
  const [plantilla, setPlantilla] = useState(plantillas[0].id);
  const [conAgente, setConAgente] = useState(ia.disponible);
  const [creando, setCreando] = useState(false);
  const [error, setError] = useState(null);
  const elegida = plantillas.find((p) => p.id === plantilla);

  const crear = async (evento) => {
    evento.preventDefault();
    setCreando(true);
    setError(null);
    try {
      const { id, comentario, avisos } = await pedir('/planes', { method: 'POST', cuerpo: { ...desdeFormulario(datos), plantilla, conAgente } });
      navegar(`/planes/${id}`, { state: { comentario, avisos } });
    } catch (e) {
      setError(e.message);
      setCreando(false);
    }
  };

  return (
    <form onSubmit={crear}>
      <DatosPlan datos={datos} alCambiar={setDatos} />
      <label>Punto de partida
        <select value={plantilla} onChange={(e) => setPlantilla(e.target.value)} aria-describedby="ayuda-plantilla">
          {plantillas.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
        </select>
        <span className="ayuda" id="ayuda-plantilla">{elegida.descripcion}</span>
      </label>
      <div>
        <label className="opcion">
          <input type="checkbox" checked={conAgente} disabled={!ia.disponible} onChange={(e) => setConAgente(e.target.checked)} aria-describedby="ayuda-agente" />
          Adaptarlo a mi proyecto con el agente
        </label>
        <span className="ayuda" id="ayuda-agente">{ia.disponible
          ? `Usa ${ia.nombre} (${ia.modelo}): recibe la descripción, las fechas y los nombres y roles del equipo. Sin el agente, el plan tendrá las tareas de la plantilla.`
          : ia.motivo}</span>
      </div>
      {conAgente && !datos.descripcion.trim() && <p className="suave">Describe qué hay que construir para que el agente pueda prepararlo.</p>}
      {error && <Aviso>{error}</Aviso>}
      <button className="principal" disabled={creando || (conAgente && !datos.descripcion.trim())}>
        {creando ? (conAgente ? 'Preparando el plan…' : 'Creando…') : 'Crear plan'}
      </button>
      {creando && conAgente && <p className="suave" role="status">Suele tardar menos de un minuto.</p>}
    </form>
  );
}
