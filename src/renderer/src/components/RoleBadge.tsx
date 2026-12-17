// Badge du rôle Lithavo dans le launcher : le même logo de 9 × 9 pixels que dans le jeu, aux couleurs du rôle.
import { LOGO_PIXELS } from '../../../shared/logo';
import { badgeColors, roleName, type Role } from '../../../shared/role-badges';

import { tr } from '../lib/i18n';

export function RoleBadge({ role, size = 14, label = false }: { role: Role; size?: number; label?: boolean }) {
  const colors = badgeColors(role);
  const name = roleName(role, tr);
  const icon = (
    <svg width={size} height={size} viewBox="0 0 9 9" shapeRendering="crispEdges" role="img" aria-label={name}>
      <title>{name}</title>
      {LOGO_PIXELS.flatMap((row, y) => [...row].map((c, x) => (colors[c] ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={colors[c]} /> : null)))}
    </svg>
  );
  if (!label) return <span className="role-badge">{icon}</span>;
  return (
    <span className={`badge role-badge-pill role-${role}`}>
      {icon} {name}
    </span>
  );
}
