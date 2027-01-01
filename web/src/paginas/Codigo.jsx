import { Link, useOutletContext, useParams } from 'react-router-dom';
import { useDatos } from '../api.js';
import { Aviso, Barras, Carga, Insignia } from '../componentes.jsx';
import { aCampoFecha, diaCorto, DISCREPANCIAS, fecha, fechaHora } from '../formato.js';

const Enlace = ({ url, children }) => (url ? <a href={url} target="_blank" rel="noreferrer">{children}</a> : children);
const corto = (iso) => diaCorto(aCampoFecha(iso));

export default function Codigo() {
  const { id } = useParams();
  const { proyecto } = useOutletContext();
  const lectura = useDatos(`/proyectos/${id}/codigo`);
  return (
    <Carga de={lectura}>
      {({ codigo }) => (codigo ? <Actividad codigo={codigo} /> : <SinRepositorio proyecto={proyecto.datos} />)}
    </Carga>
  );
}

function SinRepositorio({ proyecto }) {
  return (
    <div className="vacio">
      <p>{proyecto.repositorioUrl
        ? 'Solo se puede leer la actividad de repositorios de GitHub o del GitLab configurado en el servidor.'
        : 'Añade el repositorio de GitHub o GitLab para comparar el tablero con el código.'}</p>
      <Link className="boton" to={`/proyectos/${proyecto.id}/ajustes`}>Ir a ajustes</Link>
    </div>
  );
}

function Actividad({ codigo: c }) {
  const siglas = c.repositorio.siglas ?? 'PR'; // GitLab los llama MR.
  return (
    <div className="pila">
      {c.avisos.map((a) => <Aviso key={a} tono="aviso">{a}</Aviso>)}
      <Discrepancias codigo={c} siglas={siglas} />
      <dl className="cifras tres">
        <div><dt>Commits en 4 semanas</dt><dd>{c.commits}</dd></div>
        <div><dt>{siglas} abiertos</dt><dd>{c.prsAbiertos.length}</dd></div>
        <div><dt>{siglas} fusionados en 4 semanas</dt><dd>{c.prsFusionados}</dd></div>
      </dl>
      <div className="dos">
        <Barras titulo="Commits por semana"
          filas={c.semanas.map((s) => ({ id: s.inicio, nombre: `${corto(s.inicio)} a ${corto(s.fin)}`, valor: s.commits }))} />
        <Barras titulo="Commits por persona" vacio="No hay commits en las últimas 4 semanas."
          filas={c.personas.map((p) => ({ id: p.nombre, nombre: p.nombre, valor: p.commits }))} />
      </div>
      {c.prsAbiertos.length > 0 && (
        <section className="panel">
          <h2>{siglas} abiertos</h2>
          <table className="tabla">
            <thead><tr><th scope="col">{siglas}</th><th scope="col">Autor</th><th scope="col">Último cambio</th></tr></thead>
            <tbody>
              {c.prsAbiertos.map((p) => (
                <tr key={p.numero}>
                  <td><Enlace url={p.url}>{p.nombre}: {p.titulo}</Enlace> {p.borrador && <Insignia tono="neutro">Borrador</Insignia>}</td>
                  <td>{p.autor}</td>
                  <td>{fecha(p.actualizado)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <p className="suave">
        <Enlace url={c.repositorio.url}>{c.repositorio.nombre}</Enlace>, leído el {fechaHora(c.leidoEn)}. Los commits no miden el
        esfuerzo de una persona: no incluyen diseño, revisión ni documentación.
      </p>
    </div>
  );
}

function Discrepancias({ codigo: { discrepancias, tareasRelacionadas }, siglas }) {
  return (
    <section className="panel">
      <h2>Discrepancias entre el tablero y el código</h2>
      {discrepancias.length === 0 && <p className="suave">No se encontró ninguna.</p>}
      {tareasRelacionadas === 0 && (
        <Aviso tono="neutro">
          Ningún commit ni {siglas} reciente se relaciona con una tarea, así que la comparación es limitada. Incluye en el {siglas} el
          enlace de la tarea, su clave de Jira (ABC-12) o su número de Issue (#12).
        </Aviso>
      )}
      {discrepancias.length > 0 && (
        <table className="tabla">
          <thead><tr><th scope="col">Qué ocurre</th><th scope="col">Tarea</th><th scope="col">Detalle</th></tr></thead>
          <tbody>
            {discrepancias.map((d, i) => (
              <tr key={i}>
                <td><Insignia tono={DISCREPANCIAS[d.tipo].tono}>{DISCREPANCIAS[d.tipo].texto}</Insignia></td>
                <td>{d.tareaNombre ? <Enlace url={d.tareaUrl}>{d.tareaNombre}</Enlace> : 'Ninguna'}</td>
                <td>
                  {d.mensaje}
                  {d.evidencia && <p className="suave"><Enlace url={d.evidencia.url}>{d.evidencia.texto}</Enlace></p>}
                  {d.porNombre && <p className="suave">Relación probable: solo coinciden los nombres.</p>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
