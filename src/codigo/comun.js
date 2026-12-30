/** Cuatro semanas completas. */
export const VENTANA_DIAS = 28;
/** Ramas sin PR cuyos commits se consultan; cada una cuesta una petición. */
export const MAX_RAMAS = 15;

/**
 * Une los commits de varias ramas, con la principal primero. Descarta las fusiones,
 * que no son trabajo nuevo, y los repetidos: un commit puede estar en varias ramas.
 *
 * @param {{rama: string, commits: Object[]}[]} porRama
 * @param {Function} traducir - Commit de la aplicación -> { sha, mensaje, autor, fecha, url, padres }
 */
export function reunirCommits(porRama, traducir) {
  const commits = new Map();
  for (const { rama, commits: lista } of porRama) {
    for (const { padres, ...commit } of lista.map(traducir)) {
      if (padres <= 1 && !commits.has(commit.sha)) commits.set(commit.sha, { ...commit, rama });
    }
  }
  return [...commits.values()];
}
