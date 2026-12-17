// Le joueur en 3D avec ce qu'il porte vraiment : skin du compte actif, cape officielle ou Lithavo, cosmétiques équipés.
import { useEffect, useMemo, useState } from 'react';
import { hasCosmetics, type TextureKey } from '../../../shared/cosmetics';
import type { CosmeticsConfig } from '../../../shared/types';
import { filterOwned } from '../../../shared/shop';
import { api } from '../lib/api';
import { useAccount, useStore } from '../lib/store';
import { cosmeticExtras } from './CosmeticModel';
import { SkinViewer, type EmotePlayback } from './SkinViewer';

import { tr } from '../lib/i18n';

/** Cosmétiques équipés et possédés, avec leurs textures. */
export function useWornCosmetics(): { worn: CosmeticsConfig | null; urls: Partial<Record<TextureKey, string>> } {
  const cosmetics = useStore((s) => s.settings?.cosmetics);
  const owned = useStore((s) => s.shop?.owned);
  const worn = useMemo(() => (cosmetics && owned ? filterOwned(cosmetics, new Set(owned)) : null), [cosmetics, owned]);
  const [urls, setUrls] = useState<Partial<Record<TextureKey, string>>>({});
  useEffect(() => {
    let alive = true;
    if (!worn || !hasCosmetics(worn)) {
      setUrls({});
      return;
    }
    api.cosmetics.preview(worn).then((u) => alive && setUrls(u)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [worn]);
  return { worn, urls };
}

export function PlayerStage({ height, emote }: { height: number; emote?: EmotePlayback | null }) {
  const account = useAccount();
  const { worn, urls } = useWornCosmetics();
  const extras = useMemo(() => (worn ? cosmeticExtras(worn, urls) : undefined), [worn, urls]);
  const tall = !!worn && !!(worn.halo || worn.hat);
  return (
    <SkinViewer
      skin={account?.skinUrl}
      slim={account?.skinVariant === 'slim'}
      cape={worn?.cape ? urls.cape : account?.capeUrl}
      extras={extras}
      height={height}
      span={tall ? 50 : 42}
      lift={tall ? 5 : 1}
      emote={emote}
      label={account ? tr("Personnage de {0}", account.username) : tr("Aperçu 3D du personnage")}
    />
  );
}
