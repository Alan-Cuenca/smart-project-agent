import { useEffect } from 'react';
import { ESTADOS_PROPUESTA, NIVELES } from './formato.js';

export function Insignia({ tono, children }) {
  return <span className={`insignia ${tono}`}>{children}</span>;
}

export const EstadoPropuesta = ({ estado }) => (
  <Insignia tono={ESTADOS_PROPUESTA[estado].tono}>{ESTADOS_PROPUESTA[estado].texto}</Insignia>
);

export const Nivel = ({ que, nivel }) => (
  <Insignia tono={NIVELES[nivel].tono}>{que} {NIVELES[nivel].texto}</Insignia>
);

export function Aviso({ tono = 'mal', children, accion }) {
  return (
    <div className={`mensaje ${tono}`} role={tono === 'mal' ? 'alert' : 'status'}>
      <span>{children}</span>{accion}
    </div>
  );
}

/** Cubre los tres casos de una lectura: cargando, error sin datos y listo. */
export function Carga({ de, children }) {
  if (de.datos) return <>{de.error && <Aviso>{de.error.message}</Aviso>}{children(de.datos)}</>;
  if (de.error) {
    return <Aviso accion={<button type="button" onClick={de.recargar}>Reintentar</button>}>{de.error.message}</Aviso>;
  }
  return <p className="suave" role="status">Cargando…</p>;
}

export function useTitulo(titulo) {
  useEffect(() => {
    document.title = titulo ? `${titulo} · Smart Project Agent` : 'Smart Project Agent';
  }, [titulo]);
}

/** Barras horizontales de una sola serie. El valor va escrito, así que no dependen del color. */
export function Barras({ titulo, filas, vacio }) {
  const maximo = Math.max(1, ...filas.map((f) => f.valor));
  return (
    <section className="panel">
      <h2>{titulo}</h2>
      {filas.length === 0 ? <p className="suave">{vacio}</p> : (
        <table className="barras">
          <caption className="oculto">{titulo}</caption>
          <tbody>
            {filas.map((f) => (
              <tr key={f.id}>
                <th scope="row">{f.nombre}</th>
                <td>
                  <span className="barra" style={{ width: `calc((100% - 2.5rem) * ${f.valor / maximo})` }} aria-hidden="true" />
                  <span className="valor">{f.valor}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
