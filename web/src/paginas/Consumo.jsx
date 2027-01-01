import { useDatos } from '../api.js';
import { Carga, useTitulo } from '../componentes.jsx';
import { plural } from '../formato.js';

const OPERACIONES = { auditoria: 'Auditorías', pregunta: 'Preguntas al agente', resumen: 'Resúmenes de sprint', plan: 'Planes' };
const numero = (n) => Math.round(n).toLocaleString('es');
const segundos = (ms) => (ms === null ? '—' : `${(ms / 1000).toLocaleString('es', { maximumFractionDigits: 1 })} s`);
const dolares = (n) => (n === null ? 'Sin precio' : n > 0 && n < 0.01 ? 'Menos de 0,01 US$' : `${n.toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} US$`);
const sumar = (filas, campo) => filas.reduce((total, f) => total + f[campo], 0);

/** Cuántos tokens gasta cada función, para decidir qué modelo usar. Solo lo ven los administradores. */
export default function Consumo() {
  useTitulo('Consumo de IA');
  const datos = useDatos('/consumo');
  return (
    <>
      <h1>Consumo de IA</h1>
      <Carga de={datos}>{({ dias, filas }) => {
        if (filas.length === 0) return <p>No se ha consultado a la IA en los últimos {dias} días. Los datos de demostración no la usan.</p>;
        const conPrecio = filas.filter((f) => f.coste !== null);
        return (
          <div className="pila">
            <p className="suave">Últimos {dias} días, en todos los proyectos.</p>
            <dl className="cifras tres apilables">
              <div><dt>Consultas</dt><dd>{numero(sumar(filas, 'consultas'))}</dd><p className="suave">{plural(sumar(filas, 'fallidas'), 'fallida', 'fallidas')}</p></div>
              <div><dt>Tokens</dt><dd>{numero(sumar(filas, 'entrada') + sumar(filas, 'salida'))}</dd><p className="suave">{numero(sumar(filas, 'salida'))} de salida</p></div>
              <div>
                <dt>Coste estimado</dt><dd>{conPrecio.length ? dolares(sumar(conPrecio, 'coste')) : 'Sin calcular'}</dd>
                {conPrecio.length < filas.length && <p className="suave">{conPrecio.length ? 'Faltan precios de algunos modelos' : 'Indica los precios en IA_PRECIOS'}</p>}
              </div>
            </dl>
            <table className="tabla consumo">
              <thead><tr>
                <th scope="col">Uso</th><th scope="col">Modelo</th><th scope="col">Consultas</th><th scope="col">Entrada</th>
                <th scope="col">Salida</th><th scope="col">Tiempo medio</th><th scope="col">Coste</th>
              </tr></thead>
              <tbody>{filas.map((f) => (
                <tr key={`${f.operacion}|${f.proveedor}|${f.modelo}`}>
                  <td>{OPERACIONES[f.operacion] ?? f.operacion}</td>
                  <td data-titulo="Modelo">{f.modelo}</td>
                  <td data-titulo="Consultas">{numero(f.consultas)}{f.fallidas > 0 && ` (${plural(f.fallidas, 'fallida', 'fallidas')})`}</td>
                  <td data-titulo="Entrada">{numero(f.entrada)}</td>
                  <td data-titulo="Salida">{numero(f.salida)}</td>
                  <td data-titulo="Tiempo medio">{segundos(f.ms)}</td>
                  <td data-titulo="Coste">{dolares(f.coste)}</td>
                </tr>
              ))}</tbody>
            </table>
            <p className="suave">Entrada y salida, en tokens. De una consulta que no llegó a responder no se conocen los tokens, así que no se suman.</p>
          </div>
        );
      }}</Carga>
    </>
  );
}
