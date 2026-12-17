// Tête d'un autre joueur, et rappel des amis en jeu sur l'accueil.
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { navigate, useStore } from '../lib/store';
import { SkinHead } from './visuals';

import { tr } from '../lib/i18n';

/** Tête d'un joueur, d'après son skin public. */
const skins = new Map<string, Promise<string | null>>();
export function PlayerHead({ uuid, name, size = 40 }: { uuid: string; name: string; size?: number }) {
  const [url, setUrl] = useState<string | undefined>();
  useEffect(() => {
    let alive = true;
    if (!skins.has(uuid)) skins.set(uuid, api.friends.skin(uuid).catch(() => null));
    void skins.get(uuid)!.then((u) => alive && setUrl(u || undefined));
    return () => {
      alive = false;
    };
  }, [uuid]);
  return <SkinHead url={url} name={name} size={size} />;
}

/** Petit rappel sur l'accueil : amis en jeu. */
export function PlayingFriends() {
  const friends = useStore((s) => s.friends);
  const playing = friends?.status === 'ready' ? friends.friends.filter((f) => f.state === 'playing') : [];
  if (!playing.length) return null;
  return (
    <button className="playing-friends" onClick={() => navigate({ page: 'friends' })}>
      <span className="heads" aria-hidden>
        {playing.slice(0, 4).map((f) => (
          <PlayerHead key={f.uuid} uuid={f.uuid} name={f.name} size={26} />
        ))}
      </span>
      {playing.length === 1 ? (playing[0].server ? tr("{0} joue sur {1}", playing[0].name, playing[0].server) : tr("{0} est en jeu", playing[0].name)) : tr("{0} amis sont en jeu", playing.length)}
    </button>
  );
}
