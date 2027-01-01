import { useState } from 'react';
import { pedir } from './api.js';
import { Aviso } from './componentes.jsx';

/** Guarda y muestra el resultado; común a los formularios de ajustes. */
export function useGuardar(ruta, alGuardar) {
  const [estado, setEstado] = useState({});
  const guardar = async (cuerpo) => {
    setEstado({ guardando: true });
    try {
      alGuardar(await pedir(ruta, { method: 'PUT', cuerpo }));
      setEstado({ guardado: true });
    } catch (e) {
      setEstado({ error: e.message });
    }
  };
  const mensaje = (estado.error && <Aviso>{estado.error}</Aviso>) || (estado.guardado && <Aviso tono="bien">Cambios guardados.</Aviso>);
  return { guardar, guardando: Boolean(estado.guardando), mensaje };
}
