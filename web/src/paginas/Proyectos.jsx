import { Link } from 'react-router-dom';
import { useApp } from '../App.jsx';
import { Carga, Insignia, Nivel, useTitulo } from '../componentes.jsx';
import { fechaHora, plural } from '../formato.js';

export default function Proyectos() {
  useTitulo('Proyectos');
  const { usuario, proyectos } = useApp();
  return (
    <>
      <div className="cabecera">
        <h1>Proyectos</h1>
        {usuario.esAdmin && <Link className="boton principal" to="/proyectos/nuevo">Conectar proyecto</Link>}
      </div>
      <Carga de={proyectos}>
        {({ proyectos: lista }) => (lista.length === 0 ? (
          <div className="vacio">
            <p>{usuario.esAdmin
              ? 'Conecta tu primer tablero para ver su avance y recibir propuestas.'
              : 'Todavía no hay proyectos. Un administrador debe conectar el primero.'}</p>
          </div>
        ) : (
          <ul className="lista">{lista.map((p) => <Fila key={p.id} proyecto={p} />)}</ul>
        ))}
      </Carga>
    </>
  );
}

function Fila({ proyecto }) {
  const { ultimaAuditoria: ultima, auditando, ultimoIntento } = proyecto;
  return (
    <li>
      <div>
        <Link className="titulo" to={`/proyectos/${proyecto.id}`}>{proyecto.nombre}</Link>
        <p className="suave">{ultima
          ? `${ultima.metricas.porcentajeAvance}% completado, ${plural(ultima.metricas.retrasadas, 'tarea retrasada', 'tareas retrasadas')}`
          : 'Sin auditorías todavía'}</p>
      </div>
      <div className="derecha">
        {auditando ? <Insignia tono="neutro">Auditando</Insignia>
          : ultimoIntento?.estado === 'FALLIDA' ? <Insignia tono="mal">Falló la última auditoría</Insignia>
            : ultima && <Nivel que="Riesgo" nivel={ultima.riesgo} />}
        {ultima && <span className="suave">{fechaHora(ultima.fecha)}</span>}
      </div>
    </li>
  );
}
