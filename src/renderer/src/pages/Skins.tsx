// Skins et capes du compte actif. Le changement passe par l'API officielle de Minecraft.
import { LogIn, UserRound } from 'lucide-react';
import { useAccount } from '../lib/store';
import { Appearance } from '../components/Appearance';
import { openMicrosoftLogin } from '../components/Login';
import { Empty } from '../components/ui';

import { tr } from '../lib/i18n';
export default function Skins() {
  const account = useAccount();
  return (
    <div className="page-inner">
      <div className="page-head">
        <div>
          <h1 className="page-title">{tr("Skins et capes")}</h1>
          <div className="page-sub">{account ? tr("Choisissez l’apparence de {0} : elle s’applique au compte, donc partout dans Minecraft.", account.username) : tr("Essayez et appliquez vos skins sans quitter le launcher.")}</div>
        </div>
      </div>
      {account ? (
        <Appearance key={account.id} account={account} />
      ) : (
        <div className="card">
          <Empty
            icon={<UserRound size={26} />}
            title={tr("Connectez un compte pour changer de skin")}
            action={
              <button className="btn primary lg" onClick={() => void openMicrosoftLogin()}>
                <LogIn size={17} /> {tr("Se connecter avec Microsoft")}
              </button>
            }
          >
            {tr("Le skin appartient à votre compte Minecraft : Lithavo l’envoie à Mojang pour vous.")}
          </Empty>
        </div>
      )}
    </div>
  );
}
