import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { NavLink, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { avisarSesionPerdida, pedir, useDatos } from './api.js';
import { Aviso, useTitulo } from './componentes.jsx';
import { porDecidir } from './formato.js';
import Acceso from './paginas/Acceso.jsx';
import Conectar from './paginas/Conectar.jsx';
import Agente from './paginas/Agente.jsx';
import Codigo from './paginas/Codigo.jsx';
import Informes from './paginas/Informes.jsx';
import Plan from './paginas/Plan.jsx';
import Planes, { NuevoPlan } from './paginas/Planes.jsx';
import Consumo from './paginas/Consumo.jsx';
import Equipo from './paginas/Equipo.jsx';
import Seguimiento from './paginas/Seguimiento.jsx';
import Proyecto, { Ajustes, Historial, Resumen } from './paginas/Proyecto.jsx';
import Proyectos from './paginas/Proyectos.jsx';
import Propuesta from './paginas/Propuesta.jsx';
import Propuestas from './paginas/Propuestas.jsx';

const Contexto = createContext(null);
/** { usuario, proyectos, propuestas } compartidos por la barra lateral y las páginas. */
export const useApp = () => useContext(Contexto);

export default function App() {
  const [sesion, setSesion] = useState(null);
  const [error, setError] = useState(null);

  const comprobar = useCallback(() => {
    setError(null);
    pedir('/sesion').then(setSesion, setError);
  }, []);
  useEffect(() => {
    avisarSesionPerdida(() => setSesion({ usuario: null, sinUsuarios: false }));
    comprobar();
  }, [comprobar]);

  if (error) {
    return <main className="acceso"><Aviso accion={<button type="button" onClick={comprobar}>Reintentar</button>}>{error.message}</Aviso></main>;
  }
  if (!sesion) return null;
  // Sin cambiar la dirección: tras entrar se ve la página que se había pedido.
  if (!sesion.usuario) return <Acceso sinUsuarios={sesion.sinUsuarios} alEntrar={(usuario) => setSesion({ usuario })} />;

  return (
    <Routes>
      <Route element={<Marco usuario={sesion.usuario} alSalir={() => setSesion({ usuario: null })} />}>
        <Route index element={<Proyectos />} />
        <Route path="proyectos/nuevo" element={<Conectar />} />
        <Route path="proyectos/:id" element={<Proyecto />}>
          <Route index element={<Resumen />} />
          <Route path="plan" element={<Seguimiento />} />
          <Route path="informes" element={<Informes />} />
          <Route path="agente" element={<Agente />} />
          <Route path="codigo" element={<Codigo />} />
          <Route path="historial" element={<Historial />} />
          <Route path="equipo" element={<Equipo />} />
          <Route path="ajustes" element={<Ajustes />} />
        </Route>
        <Route path="planes" element={<Planes />} />
        <Route path="planes/nuevo" element={<NuevoPlan />} />
        <Route path="planes/:id" element={<Plan />} />
        <Route path="consumo" element={<Consumo />} />
        <Route path="propuestas" element={<Propuestas />} />
        <Route path="propuestas/:id" element={<Propuesta />} />
        <Route path="*" element={<NoEncontrada />} />
      </Route>
    </Routes>
  );
}

function Marco({ usuario, alSalir }) {
  const proyectos = useDatos('/proyectos');
  const propuestas = useDatos('/acciones');
  const { pathname } = useLocation();
  const [errorSalir, setErrorSalir] = useState(null);

  // Al cambiar de página, la vista empieza arriba y la lista de pendientes se pone al día.
  const recargarPropuestas = propuestas.recargar;
  useEffect(() => {
    window.scrollTo(0, 0);
    recargarPropuestas();
  }, [pathname, recargarPropuestas]);

  const pendientes = propuestas.datos?.acciones.filter(porDecidir).length ?? 0;
  const salir = () => pedir('/sesion', { method: 'DELETE' }).then(alSalir, (e) => setErrorSalir(e.message));

  return (
    <Contexto.Provider value={{ usuario, proyectos, propuestas }}>
      <a className="saltar" href="#contenido">Saltar al contenido</a>
      <div className="marco">
        <aside>
          <div className="marca"><img src="/icono.svg" alt="" width="24" height="24" />Smart Project Agent</div>
          <nav aria-label="Principal">
            <NavLink to="/" end>Proyectos</NavLink>
            <NavLink to="/planes">Planes</NavLink>
            <NavLink to="/propuestas">
              Aprobaciones
              {pendientes > 0 && <span className="cuenta" aria-label={`${pendientes} por decidir`}>{pendientes}</span>}
            </NavLink>
            {usuario.esAdmin && <NavLink to="/consumo">Consumo</NavLink>}
          </nav>
          <div className="sesion">
            <span title={usuario.email}>{usuario.email}</span>
            <button type="button" className="enlace" onClick={salir}>Salir</button>
          </div>
        </aside>
        <main id="contenido" tabIndex={-1}>
          {errorSalir && <Aviso>{errorSalir}</Aviso>}
          <Outlet />
        </main>
      </div>
    </Contexto.Provider>
  );
}

function NoEncontrada() {
  useTitulo('Página no encontrada');
  return <><h1>Página no encontrada</h1><p>Revisa la dirección o vuelve a <NavLink to="/">tus proyectos</NavLink>.</p></>;
}
