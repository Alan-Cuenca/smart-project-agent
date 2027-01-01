import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { pedir, useDatos } from '../api.js';
import { Aviso, Carga } from '../componentes.jsx';

const EJEMPLOS = ['¿Qué tareas están retrasadas?', '¿Cómo está repartida la carga?', '¿Qué debería atender primero?'];

export default function Agente() {
  const { id } = useParams();
  const conversacion = useDatos(`/proyectos/${id}/conversacion`);
  return (
    <Carga de={conversacion}>
      {({ mensajes }) => <Conversacion ruta={`/proyectos/${id}/conversacion`} mensajes={mensajes} fijar={conversacion.fijar} />}
    </Carga>
  );
}

function Conversacion({ ruta, mensajes, fijar }) {
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(null); // La pregunta que espera respuesta.
  const [error, setError] = useState(null);
  const final = useRef(null);

  useEffect(() => {
    if (mensajes.length > 0 || enviando) final.current?.scrollIntoView({ block: 'end' });
  }, [mensajes.length, enviando]);

  const preguntar = async (pregunta) => {
    if (!pregunta.trim() || enviando) return;
    setEnviando(pregunta);
    setTexto('');
    setError(null);
    try {
      const mensaje = await pedir(ruta, { method: 'POST', cuerpo: { pregunta } });
      fijar({ mensajes: [...mensajes, mensaje] });
    } catch (e) {
      setError(e.message);
      setTexto(pregunta);
    } finally {
      setEnviando(null);
    }
  };
  const borrar = async () => {
    try {
      await pedir(ruta, { method: 'DELETE' });
      fijar({ mensajes: [] });
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div className="conversacion">
      {mensajes.length === 0 && !enviando && (
        <div className="vacio">
          <h2>Pregunta sobre este proyecto</h2>
          <p>El agente consulta el tablero, el código y los sprints. No puede cambiar nada.</p>
          <div className="fila">
            {EJEMPLOS.map((e) => <button key={e} type="button" onClick={() => preguntar(e)}>{e}</button>)}
          </div>
        </div>
      )}
      <ol className="mensajes" aria-live="polite">
        {mensajes.map((m) => (
          <li key={m.id}>
            <p className="pregunta"><span className="oculto">Tú: </span>{m.pregunta}</p>
            <div className="respuesta">
              <span className="oculto">Agente: </span>
              <p className="texto">{m.respuesta}</p>
              {m.tareas.length > 0 && (
                <p className="suave">Tareas: {m.tareas.map((t, i) => (
                  <span key={t.id}>{i > 0 && ', '}{t.url ? <a href={t.url} target="_blank" rel="noreferrer">{t.nombre}</a> : t.nombre}</span>
                ))}</p>
              )}
            </div>
          </li>
        ))}
        {enviando && <li><p className="pregunta">{enviando}</p><p className="suave">Consultando los datos…</p></li>}
      </ol>
      {error && <Aviso>{error}</Aviso>}
      <form className="redactar" ref={final} onSubmit={(e) => { e.preventDefault(); preguntar(texto); }}>
        <label className="oculto" htmlFor="pregunta">Tu pregunta</label>
        <textarea id="pregunta" rows={2} maxLength={1000} placeholder="Escribe una pregunta" value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            // Mayús+Intro hace un salto de línea. isComposing evita enviar a medias con teclados asiáticos.
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); preguntar(texto); }
          }} />
        <button className="principal" disabled={Boolean(enviando) || !texto.trim()}>Preguntar</button>
        <p className="suave">
          La respuesta puede contener errores: compruébala antes de decidir. Solo tú ves esta conversación.{' '}
          {mensajes.length > 0 && <button type="button" className="enlace" onClick={borrar} disabled={Boolean(enviando)}>Borrar conversación</button>}
        </p>
      </form>
    </div>
  );
}
