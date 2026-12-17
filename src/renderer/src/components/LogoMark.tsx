import { useId } from 'react';
import { appIconSvg, logoSvg } from '../../../shared/logo';
import { cx } from '../lib/format';

/**
 * Logo de Lithavo (dessin : shared/logo.ts). `tile` : icône de l'application (tuile sombre) au lieu du logo seul.
 * Le SVG est produit par notre propre code (aucune donnée extérieure) ; l'identifiant unique évite que deux
 * logos d'une même page partagent leurs dégradés.
 */
export function LogoMark({ size = 30, tile = false, className }: { size?: number; tile?: boolean; className?: string }) {
  const id = 'lv' + useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <span
      className={cx('logo-mark', className)}
      style={{ width: size, height: size }}
      aria-hidden
      dangerouslySetInnerHTML={{ __html: tile ? appIconSvg(size, id) : logoSvg(size, 'color', id) }}
    />
  );
}
