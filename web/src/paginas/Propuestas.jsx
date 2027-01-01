import { Link } from 'react-router-dom';
import { useApp } from '../App.jsx';
import { Carga, EstadoPropuesta, Nivel, useTitulo } from '../componentes.jsx';
import { porDecidir } from '../formato.js';

export default function Propuestas() {
  useTitulo('Aprobaciones');
  const { propuestas } = useApp();
  return (
    <>
      <div>
        <h1>Aprobaciones</h1>
        <p className="suave">Ningún cambio llega al tablero hasta que alguien con permiso lo aprueba.</p>
      </div>
      <Carga de={propuestas}>
        {({ acciones }) => {
          const lista = acciones.filter(porDecidir);
          return lista.length === 0 ? (
            <div className="vacio">
              <p>No hay propuestas por decidir. Aparecerán aquí cuando audites un proyecto.</p>
              <Link className="boton" to="/">Ver proyectos</Link>
            </div>
          ) : (
            <ul className="lista">
              {lista.map((a) => (
                <li key={a.id}>
                  <div>
                    <Link className="titulo" to={`/propuestas/${a.id}`}>{a.tareaNombre}</Link>
                    <p>{a.cambio}</p>
                    <p className="suave">{a.proyectoNombre}</p>
                  </div>
                  <div className="derecha">
                    {a.estado === 'FALLIDA' && <EstadoPropuesta estado={a.estado} />}
                    <Nivel que="Impacto" nivel={a.impacto} />
                  </div>
                </li>
              ))}
            </ul>
          );
        }}
      </Carga>
    </>
  );
}
