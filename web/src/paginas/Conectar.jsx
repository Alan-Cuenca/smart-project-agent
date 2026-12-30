import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { pedir, useDatos } from '../api.js';
import { useApp } from '../App.jsx';
import { Aviso, Carga, useTitulo } from '../componentes.jsx';
import { plural } from '../formato.js';
import EditorEstados, { mapaInicial } from './EditorEstados.jsx';

/** Dos pasos: leer el tablero sin guardar nada y, tras revisarlo, crear el proyecto. */
export default function Conectar() {
  useTitulo('Conectar proyecto');
  const { usuario } = useApp();
  const conectores = useDatos('/conectores');
  const [prueba, setPrueba] = useState(null);

  if (!usuario.esAdmin) return <Aviso>Solo un administrador puede conectar proyectos.</Aviso>;
  return (
    <div className="estrecho pila">
      <div>
        <Link to="/">Proyectos</Link>
        <h1>Conectar proyecto</h1>
      </div>
      {prueba
        ? <Revisar prueba={prueba} alVolver={() => setPrueba(null)} />
        : <Carga de={conectores}>{(d) => <Elegir conectores={d.conectores} ia={d.ia} alLeer={setPrueba} />}</Carga>}
    </div>
  );
}

function Elegir({ conectores, ia, alLeer }) {
  const [tipo, setTipo] = useState((conectores.find((c) => c.disponible && c.tipo !== 'demo') ?? conectores.find((c) => c.disponible) ?? conectores[0]).tipo);
  const [config, setConfig] = useState({});
  const [error, setError] = useState(null);
  const [leyendo, setLeyendo] = useState(false);
  const conector = conectores.find((c) => c.tipo === tipo);

  const leer = async (evento) => {
    evento.preventDefault();
    setLeyendo(true);
    setError(null);
    try {
      const fuente = { tipo, config };
      alLeer({ fuente, ...(await pedir('/conexiones/probar', { method: 'POST', cuerpo: fuente })) });
    } catch (e) {
      setError(e.message);
      setLeyendo(false);
    }
  };

  return (
    <form onSubmit={leer}>
      <label>Aplicación
        <select value={tipo} onChange={(e) => { setTipo(e.target.value); setConfig({}); setError(null); }}>
          {conectores.map((c) => <option key={c.tipo} value={c.tipo}>{c.nombre}</option>)}
        </select>
      </label>
      {!conector.disponible && (
        <Aviso tono="aviso">Faltan las credenciales de {conector.nombre} en el archivo <code>.env</code> del servidor.</Aviso>
      )}
      {conector.disponible && tipo !== 'demo' && (ia.disponible
        ? (
          <>
            <p className="ayuda">
              IA para las auditorías y preguntas: {ia.nombre} ({ia.modelo}).
              {ia.respaldos.length > 0 && ` Si falla, se probará con ${ia.respaldos.join(', ')}.`}
            </p>
            {ia.avisos.map((a) => <Aviso key={a} tono="aviso">{a}</Aviso>)}
          </>
        )
        : <Aviso tono="aviso">Puedes conectar el proyecto, pero no auditarlo ni hacer preguntas. {ia.motivo}</Aviso>)}
      {conector.disponible && conector.campos.map((campo) => (campo.esTablero && conector.listaTableros
        ? <ElegirTablero key={`${tipo}-${campo.nombre}`} tipo={tipo} campo={campo} valor={config[campo.nombre] ?? ''}
            alCambiar={(valor) => setConfig({ ...config, [campo.nombre]: valor })} />
        : <Campo key={`${tipo}-${campo.nombre}`} campo={campo} valor={config[campo.nombre] ?? ''}
            alCambiar={(valor) => setConfig({ ...config, [campo.nombre]: valor })} />))}
      {error && <Aviso>{error}</Aviso>}
      <button className="principal" disabled={leyendo || !conector.disponible}>
        {leyendo ? 'Leyendo tablero…' : 'Leer tablero'}
      </button>
    </form>
  );
}

const Campo = ({ campo, valor, alCambiar }) => (
  <label>{campo.etiqueta}<input required value={valor} onChange={(e) => alCambiar(e.target.value)} /></label>
);

const OTRO = '__otro';

function ElegirTablero({ tipo, campo, valor, alCambiar }) {
  const tableros = useDatos(`/conectores/${tipo}/tableros`);
  const [manual, setManual] = useState(false);

  // Si la lista no se puede leer, siempre queda la opción de pegar el enlace.
  if (manual || tableros.error) {
    return (
      <>
        {tableros.error && <Aviso tono="aviso">No se pudo leer la lista. {tableros.error.message}</Aviso>}
        <Campo campo={campo} valor={valor} alCambiar={alCambiar} />
      </>
    );
  }
  return (
    <label>{campo.etiquetaLista ?? 'Tablero'}
      <select required disabled={tableros.cargando} value={valor}
        onChange={(e) => (e.target.value === OTRO ? (setManual(true), alCambiar('')) : alCambiar(e.target.value))}>
        <option value="">{tableros.cargando ? 'Cargando lista…' : 'Elige una opción'}</option>
        {tableros.datos?.tableros.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
        <option value={OTRO}>Otro: pegar enlace</option>
      </select>
    </label>
  );
}

function Revisar({ prueba, alVolver }) {
  const { usuario, proyectos } = useApp();
  const navegar = useNavigate();
  const [mapa, setMapa] = useState(() => mapaInicial(prueba.columnas));
  const [error, setError] = useState(null);
  const [guardando, setGuardando] = useState(false);

  const crear = async (evento) => {
    evento.preventDefault();
    const { nombre, emailGestor, repositorioUrl, simulacion, programar } = Object.fromEntries(new FormData(evento.target));
    setGuardando(true);
    setError(null);
    try {
      const proyecto = await pedir('/proyectos', {
        method: 'POST',
        cuerpo: { nombre, emailGestor, repositorioUrl: repositorioUrl.trim() || null, fuente: prueba.fuente, mapaEstados: mapa,
          // La de quien conecta es mejor suposición que la del servidor, que suele ser UTC.
          ajustes: { zona: Intl.DateTimeFormat().resolvedOptions().timeZone, simulacion: simulacion === 'on',
            programacion: { diaria: { activa: programar === 'on' }, semanal: { activa: programar === 'on' } },
          },
        },
      });
      proyectos.recargar();
      navegar(`/proyectos/${proyecto.id}`);
    } catch (e) {
      setError(e.message);
      setGuardando(false);
    }
  };

  return (
    <form onSubmit={crear}>
      <Aviso tono="bien" accion={<button type="button" onClick={alVolver}>Cambiar tablero</button>}>
        Conexión correcta con «{prueba.tablero.nombre}»: {plural(prueba.metricas.total, 'tarea', 'tareas')} en {plural(prueba.columnas.length, 'columna', 'columnas')}.
      </Aviso>
      <label>Nombre del proyecto<input name="nombre" required defaultValue={prueba.tablero.nombre} /></label>
      <label>Correo del gestor
        <input name="emailGestor" type="email" required defaultValue={usuario.email} aria-describedby="ayuda-gestor" />
        <span className="ayuda" id="ayuda-gestor">Recibe las propuestas y puede aprobarlas. Necesita un usuario con este correo.</span>
      </label>
      <label>Repositorio de GitHub o GitLab (opcional)
        <input name="repositorioUrl" type="url" placeholder="https://github.com/org/repo" aria-describedby="ayuda-repo"
          defaultValue={['github', 'gitlab'].includes(prueba.fuente.tipo) ? prueba.tablero.url : ''} />
        <span className="ayuda" id="ayuda-repo">Sirve para comparar el tablero con la actividad del código.</span>
      </label>
      <div>
        <label className="opcion"><input type="checkbox" name="programar" defaultChecked aria-describedby="ayuda-programar" />Auditar y enviar informes automáticamente</label>
        <span className="ayuda" id="ayuda-programar">Auditoría de lunes a viernes a las 08:00 e informe los viernes a las 17:00. Puedes cambiarlo en Ajustes.</span>
      </div>
      <div>
        <label className="opcion"><input type="checkbox" name="simulacion" aria-describedby="ayuda-simulacion" />Empezar en modo simulación</label>
        <span className="ayuda" id="ayuda-simulacion">Podrás probar todo el proceso sin que ninguna aprobación modifique el tablero.</span>
      </div>
      <EditorEstados columnas={prueba.columnas} mapa={mapa} alCambiar={setMapa} />
      {error && <Aviso>{error}</Aviso>}
      <button className="principal" disabled={guardando}>{guardando ? 'Creando…' : 'Crear proyecto'}</button>
    </form>
  );
}
