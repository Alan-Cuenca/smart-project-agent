const DIA = 24 * 60 * 60 * 1000;

/** Actividad ficticia que contradice al tablero de demostración en varios puntos. */
export function crearActividadDemo(ahora = new Date()) {
  const hace = (dias) => new Date(ahora.getTime() - dias * DIA).toISOString();
  const commit = (sha, mensaje, autor, dias, rama = 'main') => ({ sha, mensaje, autor, fecha: hace(dias), rama, url: null });
  const pr = (numero, titulo, rama, autor, estado, dias) => ({
    numero, titulo, descripcion: '', rama, autor, esBot: false, estado, borrador: false,
    actualizado: hace(dias), fusionado: estado === 'fusionado' ? hace(dias) : null, url: null,
  });
  return {
    repositorio: { nombre: 'demo/tienda', url: null, ramaPrincipal: 'main' },
    commits: [
      commit('a1', 'feat: modelo de pedidos (DEMO-2)', 'Persona A', 2),
      commit('a2', 'feat: rutas de pedidos (DEMO-2)', 'Persona A', 5),
      commit('a3', 'test: inicio de sesión (DEMO-4)', 'Persona B', 3),
      commit('a4', 'test: sesión expirada (DEMO-4)', 'Persona B', 9),
      commit('a5', 'docs: borrador de despliegue (DEMO-5)', 'Persona C', 1, 'docs/despliegue'),
      commit('a6', 'chore: configurar proyecto', 'Persona A', 20),
    ],
    prs: [
      pr(12, 'Pantalla de inicio (DEMO-1)', 'feat/inicio', 'Persona A', 'abierto', 2),
      pr(11, 'Pruebas de inicio de sesión (DEMO-4)', 'test/sesion', 'Persona B', 'fusionado', 3),
      pr(10, 'Cambiar biblioteca de iconos', 'chore/iconos', 'Persona C', 'abierto', 11),
    ],
    issuesAbiertas: [],
    ci: { fallidos: [{ nombre: 'Pruebas', fecha: hace(1), url: null }] },
    avisos: [],
    leidoEn: ahora.toISOString(),
  };
}
