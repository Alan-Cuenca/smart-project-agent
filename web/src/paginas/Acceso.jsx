import { useState } from 'react';
import { pedir } from '../api.js';
import { Aviso, useTitulo } from '../componentes.jsx';

export default function Acceso({ sinUsuarios, alEntrar }) {
  useTitulo('Iniciar sesión');
  const [error, setError] = useState(null);
  const [enviando, setEnviando] = useState(false);

  const entrar = async (evento) => {
    evento.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      const { usuario } = await pedir('/sesion', {
        method: 'POST', cuerpo: Object.fromEntries(new FormData(evento.target)),
      });
      alEntrar(usuario);
    } catch (e) {
      setError(e.message);
      setEnviando(false);
    }
  };

  return (
    <main className="acceso">
      <div className="marca"><img src="/icono.svg" alt="" width="28" height="28" />Smart Project Agent</div>
      <h1>Iniciar sesión</h1>
      {sinUsuarios && (
        <Aviso tono="aviso">Todavía no hay usuarios. Crea el primero en la consola: <code>docker compose exec app node usuario.js tu@correo.com</code> o, sin Docker, <code>npm run usuario -- tu@correo.com</code></Aviso>
      )}
      {error && <Aviso>{error}</Aviso>}
      <form onSubmit={entrar}>
        <label>Correo<input name="email" type="email" autoComplete="username" required autoFocus /></label>
        <label>Contraseña<input name="clave" type="password" autoComplete="current-password" required /></label>
        <button className="principal" disabled={enviando}>{enviando ? 'Entrando…' : 'Entrar'}</button>
      </form>
    </main>
  );
}
