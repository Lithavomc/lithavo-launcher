// Fonctions expérimentales : une nouveauté du launcher peut d'abord arriver ici, derrière un interrupteur réservé aux
// rôles Lithavo (bêta-testeurs, partenaires, administrateur), avant d'être proposée à tous.
//
// Pour en ajouter une : une entrée dans EXPERIMENTS, puis `experimentOn('id')` (processus principal) ou
// `useExperiment('id')` (interface) là où la nouveauté se branche. Quand elle sort pour tous, on retire l'entrée et
// ces appels. La section des paramètres reste cachée tant que la liste est vide : aucun interrupteur sans effet.

export interface Experiment {
  id: string;
  /** titre et description, avec le `tr` du processus appelant */
  title: (tr: (fr: string) => string) => string;
  desc: (tr: (fr: string) => string) => string;
}

export const EXPERIMENTS: Experiment[] = [];

/** Activée : le compte a un rôle Lithavo, la fonction existe encore, et le joueur l'a allumée. */
export function experimentEnabled(id: string, role: string | undefined, chosen: Record<string, boolean> | undefined): boolean {
  return !!role && EXPERIMENTS.some((e) => e.id === id) && chosen?.[id] === true;
}
