import { useEffect, useRef, useState } from 'react';
import { dia as formatearDia, diaCorto, escala, posiciones } from './formato.js';

const ALTO = 260;
const MARGEN = { arriba: 12, derecha: 16, abajo: 28, izquierda: 36 };

const unDecimal = (n) => n.toLocaleString('es', { maximumFractionDigits: 1 });
const trazar = (puntos) => puntos.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');

/** Tareas restantes día a día. La línea discontinua es el ritmo constante que llevaría a cero. */
export default function Burndown({ puntos }) {
  const caja = useRef(null);
  const [ancho, setAncho] = useState(0);
  const [activo, setActivo] = useState(null);

  // Se dibuja al ancho real, sin escalar: así el texto conserva su tamaño en móvil.
  useEffect(() => {
    const observador = new ResizeObserver(([e]) => setAncho(e.contentRect.width));
    observador.observe(caja.current);
    return () => observador.disconnect();
  }, []);

  const conIdeal = puntos.some((p) => p.ideal !== null);
  const reales = puntos.filter((p) => p.restantes !== null);
  const marcas = escala(Math.max(...puntos.map((p) => Math.max(p.restantes ?? 0, p.ideal ?? 0))));
  const x = (i) => MARGEN.izquierda + (puntos.length === 1 ? 0.5 : i / (puntos.length - 1)) * (ancho - MARGEN.izquierda - MARGEN.derecha);
  const y = (v) => MARGEN.arriba + (1 - v / marcas.at(-1)) * (ALTO - MARGEN.arriba - MARGEN.abajo);
  const punto = activo === null ? null : puntos[activo];

  const buscar = (evento) => {
    const dentro = evento.clientX - caja.current.getBoundingClientRect().left - MARGEN.izquierda;
    const paso = (ancho - MARGEN.izquierda - MARGEN.derecha) / Math.max(1, puntos.length - 1);
    setActivo(Math.min(puntos.length - 1, Math.max(0, Math.round(dentro / paso))));
  };
  const conTeclado = (evento) => {
    const salto = { ArrowLeft: -1, ArrowRight: 1 }[evento.key];
    if (!salto) return;
    evento.preventDefault();
    setActivo((a) => Math.min(puntos.length - 1, Math.max(0, (a ?? reales.length - 1 - salto) + salto)));
  };

  return (
    <div>
      {conIdeal && (
        <ul className="leyenda">
          <li><svg width="20" height="8" aria-hidden="true"><path d="M0 4H20" className="linea-real" /></svg>Tareas restantes</li>
          <li><svg width="20" height="8" aria-hidden="true"><path d="M0 4H20" className="linea-ideal" /></svg>Ritmo ideal</li>
        </ul>
      )}
      <div className="grafico" ref={caja}>
        {ancho > 0 && (
          <svg width={ancho} height={ALTO} role="img" tabIndex={0}
            aria-label={`Tareas restantes: de ${reales[0]?.restantes ?? 0} a ${reales.at(-1)?.restantes ?? 0}. Usa las flechas para recorrer los días.`}
            onPointerMove={buscar} onPointerDown={buscar} onPointerLeave={() => setActivo(null)}
            onKeyDown={conTeclado} onBlur={() => setActivo(null)}>
            {marcas.map((v) => (
              <g key={v}>
                <line x1={MARGEN.izquierda} x2={ancho - MARGEN.derecha} y1={y(v)} y2={y(v)} className="rejilla" />
                <text x={MARGEN.izquierda - 8} y={y(v)} dy="0.35em" textAnchor="end">{v}</text>
              </g>
            ))}
            {posiciones(puntos.length, Math.max(2, Math.floor(ancho / 110))).map((i) => (
              <text key={i} x={x(i)} y={ALTO - 8}
                textAnchor={puntos.length === 1 ? 'middle' : i === 0 ? 'start' : i === puntos.length - 1 ? 'end' : 'middle'}>
                {diaCorto(puntos[i].dia)}
              </text>
            ))}
            {conIdeal && <path d={trazar(puntos.map((p, i) => [x(i), y(p.ideal)]))} className="linea-ideal" />}
            <path d={trazar(reales.map((p, i) => [x(i), y(p.restantes)]))} className="linea-real" />
            {punto && <line x1={x(activo)} x2={x(activo)} y1={MARGEN.arriba} y2={ALTO - MARGEN.abajo} className="cursor" />}
            {punto?.restantes != null && <circle cx={x(activo)} cy={y(punto.restantes)} r="5" className="marca-real" />}
            {!punto && reales.length > 0 && (
              <circle cx={x(reales.length - 1)} cy={y(reales.at(-1).restantes)} r="4" className="marca-real" />
            )}
          </svg>
        )}
        {punto && (
          <div className={`globo ${x(activo) > ancho / 2 ? 'a-la-izquierda' : ''}`} style={{ left: x(activo) }} role="status">
            <strong>{punto.restantes === null ? 'Aún sin datos' : `${punto.restantes} restantes`}</strong>
            {punto.ideal !== null && <span>Ideal: {unDecimal(punto.ideal)}</span>}
            <span className="suave">{formatearDia(punto.dia)}</span>
          </div>
        )}
      </div>
      <details className="no-imprimir">
        <summary>Ver los datos en una tabla</summary>
        <table className="tabla compacta">
          <thead><tr><th scope="col">Día</th><th scope="col">Restantes</th>{conIdeal && <th scope="col">Ideal</th>}</tr></thead>
          <tbody>
            {puntos.map((p) => (
              <tr key={p.dia}>
                <td>{formatearDia(p.dia)}</td><td>{p.restantes ?? 'Sin datos'}</td>
                {conIdeal && <td>{unDecimal(p.ideal)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
