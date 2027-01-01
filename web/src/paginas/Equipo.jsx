import { useEffect, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { pedir, useDatos } from '../api.js';
import { Aviso, Carga } from '../componentes.jsx';
import { fechaHora, plural } from '../formato.js';
import { Dialogo } from './EditoresPlan.jsx';

const TIPOS = {
  tareas: { nombre: 'Tareas asignadas', ayuda: 'Todas las tareas abiertas de cada persona, con su detalle. Para empezar el proyecto.' },
  pendientes: { nombre: 'Pendientes', ayuda: 'Lo que queda por hacer, primero lo retrasado y lo de los próximos siete días.' },
};
const RESULTADOS = { ENVIADO: 'Enviado', ENVIANDO: 'Sin confirmar', FALLIDO: 'Falló' };

/** Correos al equipo: se elige a quién, se lee el texto de cada uno y se envía. */
export default function Equipo() {
  const { proyecto: { datos: proyecto } } = useOutletContext();
  const [tipo, setTipo] = useState('tareas');
  const correos = useDatos(`/proyectos/${proyecto.id}/correos?tipo=${tipo}`);
  if (!proyecto.puedeGestionar) return <Aviso tono="neutro">Solo el gestor del proyecto puede escribir al equipo.</Aviso>;
  return (
    <div className="pila">
      <div>
        <h2>Correos al equipo</h2>
        <p className="suave">Cada persona recibe solo sus tareas abiertas. Las respuestas llegan a {proyecto.emailGestor}.</p>
      </div>
      <fieldset className="dias">
        <legend>Qué enviar</legend>
        {Object.entries(TIPOS).map(([id, { nombre }]) => (
          <label key={id} className="opcion"><input type="radio" name="tipo" checked={tipo === id} onChange={() => setTipo(id)} />{nombre}</label>
        ))}
      </fieldset>
      <p className="ayuda">{TIPOS[tipo].ayuda}</p>
      <Carga de={correos}>{(d) => <Envio key={tipo} proyecto={proyecto} tipo={tipo} datos={d} recargar={correos.recargar} />}</Carga>
    </div>
  );
}

/** El mismo lugar en que la pone el servidor: después del saludo. */
const conNota = (texto, nota) => (nota.trim() ? texto.replace('\n\n', () => `\n\n${nota.trim()}\n\n`) : texto);

function Envio({ proyecto, tipo, datos, recargar }) {
  const { destinatarios, sinPersona, correo, simulacion } = datos;
  const posibles = destinatarios.filter((d) => d.correo && d.tareas > 0);
  const [excluidos, setExcluidos] = useState([]);
  const [nota, setNota] = useState('');
  const [confirmar, setConfirmar] = useState(false);
  // Se mantiene hasta tener respuesta: si se pierde la conexión, repetir no escribe dos veces a nadie.
  const [envio, setEnvio] = useState(() => crypto.randomUUID());
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState(null);
  const elegidos = posibles.filter((d) => !excluidos.includes(d.clave));
  const impedimento = (!correo && 'Este servidor no tiene correo configurado: completa las variables SMTP_* en el archivo .env.')
    || (simulacion && 'El proyecto está en modo simulación: puedes leer los correos, pero no enviarlos.');

  // Si las tareas cambian con el diálogo abierto, lo confirmado ya no es lo que se ve.
  useEffect(() => setConfirmar(false), [datos]);

  const enviar = async () => {
    setEnviando(true);
    setResultado(null);
    try {
      const r = await pedir(`/proyectos/${proyecto.id}/correos`, {
        method: 'POST', cuerpo: { tipo, nota, envio, destinatarios: elegidos.map(({ clave, revision }) => ({ clave, revision })) },
      });
      setResultado(r);
      setEnvio(crypto.randomUUID());
      // Quedan marcados solo los que no lo recibieron.
      const recibieron = elegidos.map((d) => d.clave).filter((clave) => !r.fallidos.some((f) => f.clave === clave));
      setExcluidos((x) => [...new Set([...x, ...recibieron])]);
    } catch (e) {
      setResultado({ error: e.message });
    }
    setConfirmar(false);
    setEnviando(false);
    recargar();
  };

  if (destinatarios.every((d) => d.tareas === 0)) {
    return <p className="suave">Nadie tiene tareas abiertas asignadas.{sinPersona > 0 && ` Hay ${plural(sinPersona, 'tarea', 'tareas')} sin responsable.`}</p>;
  }
  return (
    <div className="pila">
      {impedimento && <Aviso tono="aviso">{impedimento}</Aviso>}
      {resultado?.error && <Aviso>{resultado.error}</Aviso>}
      {resultado?.enviados > 0 && <Aviso tono="bien">{plural(resultado.enviados, 'correo enviado', 'correos enviados')}.</Aviso>}
      {resultado?.fallidos?.length > 0 && <Aviso>No se pudo escribir a {resultado.fallidos.map((f) => f.nombre).join(', ')}. {resultado.fallidos[0].error}</Aviso>}
      <label>Mensaje para todos (opcional)
        <textarea rows={3} maxLength={2000} value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Por ejemplo, cuándo es la primera reunión" />
      </label>
      <ul className="destinatarios">
        {destinatarios.filter((d) => d.tareas > 0).map((d) => (
          <li key={d.clave}>
            <label className="opcion">
              <input type="checkbox" disabled={!d.correo} checked={Boolean(d.correo) && !excluidos.includes(d.clave)}
                onChange={(e) => setExcluidos((x) => (e.target.checked ? x.filter((c) => c !== d.clave) : [...x, d.clave]))} />
              <strong>{d.nombre}</strong>
            </label>
            <p className="suave">
              {d.correo ?? <>Sin correo. <Link to={`/proyectos/${proyecto.id}/ajustes`}>Añadirlo en Ajustes</Link></>} · {plural(d.tareas, 'tarea abierta', 'tareas abiertas')}
              {d.ultimo && ` · ${RESULTADOS[d.ultimo.estado]} (${TIPOS[d.ultimo.tipo].nombre.toLowerCase()}), ${fechaHora(d.ultimo.fecha)}`}
            </p>
            <details>
              <summary>Leer el correo</summary>
              <p><strong>Asunto:</strong> {d.asunto}</p>
              <pre className="correo">{conNota(d.texto, nota)}</pre>
            </details>
          </li>
        ))}
      </ul>
      {sinPersona > 0 && <p className="suave">{plural(sinPersona, 'tarea abierta no tiene', 'tareas abiertas no tienen')} responsable y no aparece en ningún correo.</p>}
      <button type="button" className="principal" disabled={Boolean(impedimento) || elegidos.length === 0} onClick={() => setConfirmar(true)}>
        {elegidos.length ? `Enviar a ${plural(elegidos.length, 'persona', 'personas')}` : 'Elige a quién escribir'}
      </button>
      {confirmar && (
        <Dialogo titulo={`¿Enviar ${plural(elegidos.length, 'correo', 'correos')}?`} alCerrar={() => !enviando && setConfirmar(false)}>
          <ul>{elegidos.map((d) => <li key={d.clave}>{d.nombre}, {d.correo}</li>)}</ul>
          <p className="suave">Un correo enviado no se puede retirar.</p>
          <div className="fila">
            <button type="button" className="principal" disabled={enviando} onClick={enviar}>{enviando ? 'Enviando…' : 'Enviar ahora'}</button>
            <button type="button" disabled={enviando} onClick={() => setConfirmar(false)}>Cancelar</button>
          </div>
        </Dialogo>
      )}
    </div>
  );
}
