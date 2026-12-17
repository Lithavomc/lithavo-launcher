import { useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, KeyRound } from 'lucide-react';
import { api } from '../lib/api';
import { toast, useStore } from '../lib/store';
import { Modal } from './ui';

import { tr } from '../lib/i18n';
/**
 * Connexion Microsoft indisponible (depuis « Comptes ») ou réglage avancé de l'ID d'application (depuis les
 * paramètres). Les joueurs n'ont rien à configurer : l'ID appartient à celui qui distribue Lithavo.
 */
export function ClientIdGuide({ onClose, onSaved }: { onClose: () => void; onSaved?: () => void }) {
  const settings = useStore((s) => s.settings)!;
  const saveSettings = useStore((s) => s.saveSettings);
  const fromLogin = !!onSaved;
  const [steps, setSteps] = useState(!fromLogin);
  const [id, setId] = useState(settings.msClientId);
  const valid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id.trim());
  const save = async () => {
    await saveSettings({ msClientId: id.trim() });
    toast({ type: 'success', title: tr("ID d’application enregistré") });
    onSaved ? onSaved() : onClose();
  };
  const link = (url: string, label: string) => (
    <a style={{ cursor: 'pointer' }} onClick={() => api.app.openExternal(url)}>
      {label}
    </a>
  );
  return (
    <Modal
      title={fromLogin ? tr("Connexion Microsoft indisponible") : tr("Application de connexion Microsoft")}
      icon={fromLogin ? <AlertTriangle size={19} /> : <KeyRound size={19} />}
      size="medium"
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            {tr("Fermer")}
          </button>
          {steps && (
            <button className="btn primary" disabled={!valid || id.trim() === settings.msClientId} onClick={save}>
              {tr("Enregistrer")}{fromLogin ? tr(" et se connecter") : ''}
            </button>
          )}
        </>
      }
    >
      <div className="col" style={{ gap: 14 }}>
        {fromLogin && (
          <div className="callout warn small">
            <AlertTriangle size={16} style={{ flex: 'none' }} />
            <span>{tr("Cette version de Lithavo a été construite sans son application de connexion Microsoft : la connexion Microsoft n’y est pas disponible. Or Lithavo ne permet de jouer qu’après avoir vérifié, avec ce compte, que vous possédez Minecraft: Java Edition.")}</span>
          </div>
        )}
        <div className="muted small">
          {tr("Les joueurs n’ont rien à configurer. Celui qui distribue Lithavo crée une seule fois une application Microsoft (gratuite), la fait autoriser pour l’API Minecraft, puis intègre son ID au launcher. Chaque joueur se connecte ensuite avec son propre compte, sur la page officielle de Microsoft : Lithavo ne voit jamais le mot de passe.")}
        </div>
        {fromLogin && (
          <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setSteps(!steps)}>
            {steps ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {tr("Vous distribuez Lithavo ? Les étapes (une seule fois)")}
          </button>
        )}
        {steps && (
          <>
            <ol className="small" style={{ margin: 0, paddingLeft: 20, lineHeight: 1.7 }}>
              <li>
                {tr("Ouvrez")} {link('https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade', tr("le portail Azure › Inscriptions d’applications"))} {tr("et cliquez sur « Nouvelle inscription ».")}
              </li>
              <li>
                {tr("Nom :")} <i>{tr("Lithavo Launcher")}</i> {tr("(au choix) · Types de comptes :")} <b>{tr("Comptes Microsoft personnels uniquement")}</b> {tr("· aucun URI de redirection.")}
              </li>
              <li>
                {tr("Dans")} <b>{tr("Authentification")}</b>{tr(", activez")} <b>{tr("Autoriser les flux de clients publics")}</b> {tr("puis enregistrez.")}
              </li>
              <li>
                {tr("Demandez l’accès à l’API Minecraft pour l’")}<b>{tr("ID d’application (client)")}</b> {tr("via")} {link('https://aka.ms/mce-reviewappid', tr("le formulaire officiel de Microsoft"))}{tr(". Tant que la demande n’est pas approuvée, la connexion échoue avec l’erreur « Invalid app registration ».")}
              </li>
              <li>
                {tr("Copiez l’ID dans")} <span className="mono">lithavo.config.json</span> {tr("(champ")} <span className="mono">msClientId</span>{tr(") puis construisez le launcher (")}<span className="mono">npm run dist</span>{tr(") : l’ID est intégré pour tous les joueurs.")}
              </li>
            </ol>
            <div className="field">
              <label>{tr("Tester sur ce PC sans reconstruire (avancé)")}</label>
              <input className="input mono" placeholder="00000000-0000-0000-0000-000000000000" value={id} onChange={(e) => setId(e.target.value)} />
              {id && !valid ? (
                <div className="hint" style={{ color: 'var(--danger)' }}>{tr("Format attendu : un GUID (8-4-4-4-12 caractères hexadécimaux).")}</div>
              ) : (
                <div className="hint">{tr("Enregistré seulement sur ce PC. Il remplace l’ID intégré à la construction, s’il y en a un.")}</div>
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
