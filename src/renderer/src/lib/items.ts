// Noms affichés des objets de la boutique (page Cosmétiques, accueil).
import { itemNames } from '../../../shared/names';
import { tr } from './i18n';

const ITEM_NAMES = itemNames(tr);

export const itemName = (id: string) => ITEM_NAMES[id] || id;
