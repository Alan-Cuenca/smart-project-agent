import { useCallback, useEffect, useRef, useState } from 'react';

export class ErrorApi extends Error {
  constructor(estado, datos) {
    const detalles = datos?.detalles?.map((d) => d.mensaje).join(' ');
    super(detalles || datos?.error || 'No se pudo completar la operación.');
    this.estado = estado;
    this.datos = datos;
  }
}

let alPerderSesion = () => {};
export const avisarSesionPerdida = (fn) => { alPerderSesion = fn; };

export async function pedir(ruta, { method = 'GET', cuerpo } = {}) {
  let respuesta;
  try {
    respuesta = await fetch(`/api${ruta}`, {
      method,
      headers: cuerpo === undefined ? undefined : { 'content-type': 'application/json' },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
  } catch {
    throw new ErrorApi(0, { error: 'No hay conexión con el servidor.' });
  }
  const datos = await respuesta.json().catch(() => null);
  if (respuesta.status === 401 && ruta !== '/sesion') alPerderSesion();
  if (!respuesta.ok) throw new ErrorApi(respuesta.status, datos);
  return datos;
}

/** Lee una ruta y permite volver a pedirla. Descarta respuestas de rutas anteriores. */
export function useDatos(ruta) {
  const [estado, setEstado] = useState({ ruta: null, datos: null, error: null });
  const turno = useRef(0);

  const recargar = useCallback(async () => {
    const mio = ++turno.current;
    try {
      const datos = await pedir(ruta);
      if (mio === turno.current) setEstado({ ruta, datos, error: null });
    } catch (error) {
      // Si ya había datos de esta ruta, se conservan junto al error.
      if (mio === turno.current) setEstado((e) => ({ ruta, datos: e.ruta === ruta ? e.datos : null, error }));
    }
  }, [ruta]);

  useEffect(() => {
    recargar();
    return () => { turno.current++; };
  }, [recargar]);

  const vigente = estado.ruta === ruta;
  return {
    datos: vigente ? estado.datos : null,
    error: vigente ? estado.error : null,
    cargando: !vigente,
    recargar,
    fijar: (datos) => { turno.current++; setEstado({ ruta, datos, error: null }); },
  };
}
