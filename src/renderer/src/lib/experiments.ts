// Fonction expérimentale allumée pour le compte actif (voir shared/experiments.ts).
import { experimentEnabled } from '../../../shared/experiments';
import { useStore } from './store';

export function useExperiment(id: string): boolean {
  const role = useStore((s) => s.role?.role);
  const chosen = useStore((s) => s.settings?.experiments);
  return experimentEnabled(id, role, chosen);
}
