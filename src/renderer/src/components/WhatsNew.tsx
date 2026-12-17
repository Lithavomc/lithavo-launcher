// « Nouveautés » : présentées une seule fois après une mise à jour, et relues depuis Paramètres › À propos.
import { versionLabel } from '../../../shared/version';
import { useEffect, useState } from 'react';
import { ArrowRight, Share2, ShieldCheck, Shirt, Sparkles, Trophy, Users, Wrench, Handshake } from 'lucide-react';
import { releases, unseenReleases, type NewsIcon, type Release, type ReleaseNote } from '../../../shared/changelog';
import { navigate, useStore, type Route } from '../lib/store';
import { LOCALE, tr } from '../lib/i18n';
import { Modal } from './ui';

const ICONS: Record<NewsIcon, typeof Users> = { friends: Users, shirt: Shirt, trophy: Trophy, share: Share2, shield: ShieldCheck, sparkles: Sparkles, wrench: Wrench, handshake: Handshake };
const LINKS: Record<NonNullable<ReleaseNote['link']>, Route> = {
  friends: { page: 'friends' },
  challenges: { page: 'cosmetics', tab: 'challenges' },
  wardrobe: { page: 'cosmetics', tab: 'wardrobe' },
  instances: { page: 'instances' },
  sharing: { page: 'settings', section: 'session' },
  partners: { page: 'partners' },
};
const ALL = releases(tr);

export function WhatsNewHost() {
  const settings = useStore((s) => s.settings);
  const version = useStore((s) => s.sys?.appVersion);
  const asked = useStore((s) => s.whatsNew);
  const saveSettings = useStore((s) => s.saveSettings);
  const [auto, setAuto] = useState<Release[] | null>(null);
  const seen = settings?.seenVersion;

  useEffect(() => {
    if (!version || seen === undefined || seen === version) return;
    // première installation : rien n'est « nouveau » ; sinon, la version est notée dès l'ouverture (une seule présentation)
    if (seen !== 'new') {
      const list = unseenReleases(ALL, seen, version);
      if (list.length) setAuto(list);
    }
    void saveSettings({ seenVersion: version });
  }, [version, seen]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = asked ? ALL : auto;
  if (!list) return null;
  const close = () => {
    setAuto(null);
    useStore.setState({ whatsNew: false });
  };
  return (
    <Modal
      title={asked ? tr("Nouveautés de Lithavo") : tr("Lithavo {0} est installée", versionLabel(version, tr))}
      icon={<Sparkles size={20} color="var(--accent-text)" />}
      size="medium"
      onClose={close}
      footer={
        <button className="btn primary" onClick={close} autoFocus>
          {tr("Continuer")}
        </button>
      }
    >
      <div className="whats-new">
        {list.map((r) => (
          <section key={r.version}>
            {(asked || list.length > 1) && (
              <div className="wn-head">
                <h4>{tr("Version {0}", versionLabel(r.version, tr))}</h4>
                <span className="small muted">{new Date(`${r.date}T12:00:00`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' })}</span>
              </div>
            )}
            <ul>
              {r.notes.map((n) => {
                const Icon = ICONS[n.icon];
                return (
                  <li key={n.title}>
                    <span className="wn-icon">
                      <Icon size={18} aria-hidden />
                    </span>
                    <div>
                      <b>{n.title}</b>
                      <p>{n.text}</p>
                    </div>
                    {n.link && (
                      <button
                        className="btn sm ghost"
                        aria-label={tr("Voir : {0}", n.title)}
                        onClick={() => {
                          close();
                          navigate(LINKS[n.link!]);
                        }}
                      >
                        {tr("Voir")} <ArrowRight size={13} />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </Modal>
  );
}
