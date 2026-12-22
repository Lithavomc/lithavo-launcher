# Lithavo Launcher

![Lithavo](docs/logo.png)

Lithavo est un launcher Minecraft: Java Edition pour Windows, en français ou en anglais. Il gère :

- des instances indépendantes, avec les loaders Fabric, Quilt, Forge et NeoForge ;
- les mods, packs de ressources, shaders et modpacks (Modrinth, et CurseForge avec une clé d'API) ;
- Java automatiquement, une connexion Microsoft officielle, les skins et capes du compte ;
- un écran titre personnalisé pour toutes les versions, un « Menu Lithavo » en jeu et un compteur FPS ;
- plusieurs comptes Microsoft connectés en même temps, et le choix du skin dans le launcher ;
- 168 cosmétiques et 72 émotes originaux, à gagner en jouant, visibles par vous et par les joueurs Lithavo que vous croisez, avec Fabric, Quilt, Forge, NeoForge ou sans loader (voir « Versions prises en charge ») ;
- un badge devant le pseudo des joueurs Lithavo, sur les mêmes versions (voir « Entre joueurs Lithavo ») ;
- une liste d'amis facultative : qui joue, sur quel serveur, et « Rejoindre » en un clic ;
- trois défis renouvelés chaque semaine, pour gagner plus d'éclats en jouant ;
- le partage d'une instance avec un code de huit caractères ;
- la sécurité et l'entretien : vérification des mods avant lancement, recherche de fractureiser, sauvegardes automatiques des mondes, nettoyage du disque ;
- le confort : statistiques de jeu, serveurs favoris, statut Discord, notifications Windows, rappel de pause, raccourcis Bureau, import depuis d'autres launchers, mises à jour du launcher.

Stack : Rust (Tauri 2) pour le launcher actuel, React 19 et TypeScript pour l'interface (Vite). L'ancienne version Electron 45 (processus principal en TypeScript, bundlé avec esbuild) est encore dans `src/main` et partage la même interface. L'agent du Menu Lithavo est en Java 8. Le mod Lithavo Companion existe pour chaque famille de versions, en Fabric, Forge et NeoForge (Java 8 à 25 selon la version du jeu).

![Accueil](docs/captures/accueil.png)

## Code source libre

Le launcher est un logiciel libre sous licence **GPL-3.0** (voir `LICENSE`) : vous pouvez lire, modifier et redistribuer son code, à condition que toute version modifiée que vous distribuez reste sous la même licence, avec son code source.

- **Ce dépôt** contient tout le launcher : l'application (`src-tauri/`, `src/`), l'agent du Menu Lithavo (`agent/`) et le mod Lithavo Companion (`companion-mod/`, `companion-mod-26/`), cosmétiques et émotes compris.
- **Il ne contient pas** l'API, le site, le serveur, le bot Discord ni le logiciel d'administration de Lithavo. Ils ne sont pas libres. Le launcher fonctionne sans eux (les fonctions en ligne sont alors désactivées), et `docs/API.md` décrit tout ce qu'il attend d'un serveur, pour que chacun puisse héberger le sien.
- **Le nom « Lithavo » et le logo** ne sont pas couverts par la licence : une version modifiée distribuée doit porter son propre nom et utiliser ses propres identifiants (voir `MARQUE.md` et « Distribuer Lithavo »).
- **Signature du code :** voir `CODE_SIGNING_POLICY.md`. **Confidentialité :** <https://lithavomc.fr/confidentialite>.
- Les contributions sont les bienvenues par pull request. En proposant une contribution, vous acceptez qu'elle soit publiée sous la même licence.

*English: the launcher is free software under GPL-3.0. Lithavo's API, website and server are not part of this repository and are not open source; `docs/API.md` describes the interface so you can host your own. The Lithavo name and logo are not covered by the licence (see `MARQUE.md`).*

## Installation

Les fichiers à distribuer sont dans `release/` :

| Fichier | Usage |
| --- | --- |
| `Lithavo-Launcher-Setup-1.6.0.exe` | Installateur. Il permet de choisir le dossier et crée les raccourcis Bureau et Menu Démarrer. Il associe aussi les fichiers `.mrpack`. Il met à jour une installation existante en conservant vos données. |
| `Lithavo-Launcher-Portable-1.6.0.exe` | Version portable : un seul exécutable, sans installation. |

Les exécutables ne sont pas signés, faute de certificat de signature de code. Windows SmartScreen peut afficher « Windows a protégé votre ordinateur ». Cliquez alors sur **Informations complémentaires**, puis **Exécuter quand même**.

Les données sont stockées dans `%APPDATA%\LithavoLauncher` : instances, bibliothèques, Java, cache, sauvegardes, statistiques. La variable d'environnement `LITHAVO_ROOT` permet d'utiliser un autre dossier.

Le launcher s'appelait auparavant « Strata » (versions 1.2.0 et antérieures). Au premier démarrage, le dossier `%APPDATA%\StrataLauncher` est renommé en `%APPDATA%\LithavoLauncher` : instances, mondes, Java téléchargé, réglages et comptes sont repris tels quels, et rien n'est supprimé. Les fichiers internes renommés sont les notes, les profils, les caches et le marqueur des Java. L'écran titre généré sous l'ancien nom est remplacé au lancement suivant, et les exportations d'instance de l'ancienne version restent importables. Si le dossier est occupé (ancienne version encore ouverte), il est utilisé tel quel et le renommage est retenté au démarrage suivant. Testé sur un faux dossier de données (`scripts/test-legacy.ts`), pas sur une vraie installation de l'ancienne version.

## Langue

L'interface existe en français et en anglais (**Paramètres › Apparence › Langue**). « Automatique » suit la langue de Windows : français si Windows est en français, anglais sinon. Le changement recharge les fenêtres. La langue s'applique aussi :

- aux dates et nombres ;
- aux messages d'erreur, tâches et notifications ;
- aux messages d'accueil de l'écran titre ;
- au bouton en jeu (« Menu Lithavo » ou « Lithavo Menu »).

Les textes du jeu lui-même suivent la langue choisie dans les options de Minecraft.

![Interface en anglais](docs/captures/interface-anglais.png)

## Développement

Prérequis : Node.js 22 ou plus récent.

```powershell
npm install
npm run build      # compile le processus principal (esbuild) et l'interface (Vite)
npm start          # lance l'application
npm run typecheck  # vérification TypeScript
npm run dist       # génère l'installateur et la version portable dans release/ (voir « Distribuer Lithavo »)
```

Le launcher actuel est en Rust (`src-tauri/`, Tauri 2). Il faut en plus Rust stable (<https://rustup.rs>) et les outils de compilation C++ de Visual Studio (« Développement Desktop en C++ ») :

```powershell
npm install
npm run dist:rust  # interface, moteur Rust et installateur Windows dans release-rust/ (rien n'est envoyé)
```

> **Chemins longs :** NSIS, l'outil qui crée l'installateur, ne gère pas les chemins de plus de 260 caractères. Si le projet est dans un dossier très profond, lancez `npm run dist` depuis un chemin court, par exemple `C:\dev\lithavo`. Vous pouvez aussi utiliser un lecteur virtuel temporaire (`subst X: <dossier du projet>`).

**Composants Java.** Ce dépôt ne contient pas leurs fichiers compilés (`resources/lithavo-agent.jar`, `resources/companion/`) : compilez-les une fois avant de construire le launcher (GitHub Actions le fait à chaque construction). Sans eux, le launcher fonctionne, mais sans Menu Lithavo en jeu ni cosmétiques :

```powershell
# Agent du Menu Lithavo (agent/) : JDK 9 ou plus récent, bytecode Java 8 (testé avec les JDK 21 et 25)
npm run agent -- --jdk="C:\chemin\vers\jdk"
# Mods Lithavo Companion (companion-mod/ et companion-mod-26/) : Gradle et un JDK 25 (testé avec Gradle 9.9.3 et le JDK
# Temurin 25). Toutes les versions sont compilées et rangées dans resources/companion : comptez une vingtaine de minutes
# la première fois. Pour une seule version : --only=1.20.1 ; pour refaire seulement les paquets : --only=aucune
npm run companion -- --gradle="C:\chemin\vers\gradle\bin\gradle.bat" --jdk="C:\chemin\vers\jdk"
```

**Traductions.** Chaque texte de l'interface est écrit en français dans un appel `tr("…")`. Sa traduction anglaise se trouve dans `src/shared/i18n-en.ts`, indexée par le texte français. Les paramètres s'écrivent `{0}`, `{1}`… Un texte sans traduction reste en français. `node scripts/i18n-check.mjs` liste les textes non traduits et les traductions orphelines, et refuse un paramètre inconnu.

**Tests.**

- `scripts/test-launch.ts` installe une version (et éventuellement un loader), la lance en hors-ligne et vérifie qu'elle démarre :

  ```powershell
  node scripts/build.mjs --entry=scripts/test-launch.ts
  node dist-test/test-launch.js 1.21.1 fabric
  ```

- `scripts/test-menu-pack.ts` vérifie le cycle de vie du pack « Lithavo Menu » sans lancer le jeu.
- `scripts/test-modcheck.ts`, `test-selections.ts`, `test-autobackup.ts`, `test-import.ts`, `test-servers.ts` et `test-stats.ts` testent les modules correspondants sur des données synthétiques.
- Deux modes d'auto-test fonctionnent dans le jeu réel, sans clavier ni souris. On les active dans les arguments JVM d'une instance :
  - `-Dlithavo.agenttest=pause` (toutes versions) : une fois le bouton posé sur l'écran titre, l'agent ouvre le vrai menu pause de la version et vérifie que le bouton y est ajouté. Le résultat s'affiche dans la console de l'instance.
  - `-Dlithavo.selftest=complet|title|cosmetics|reload|pause|emotes|badge|social` (`complet` enchaîne tout), mod Lithavo Companion : le jeu se capture lui-même (écran titre, cosmétiques de face et de dos, inventaire, menu pause ; en mode `emotes`, touche de la roue simulée, roue, chaque émote de la roue, puis interruption par un déplacement ; en mode `social`, tenues et émotes de deux autres joueurs reçues de l'API) dans un monde plat jetable, puis se ferme. Pensez ensuite à supprimer les mondes `lithavo-selftest-*` et leurs sauvegardes automatiques.

## Distribuer Lithavo

Les réglages de distribution sont dans `lithavo.config.json`, à la racine du projet. Ils sont intégrés au launcher au moment de la construction (`npm run build`, `npm run dist` ou `npm run dist:rust`). Une variable d'environnement du même nom les remplace le temps d'une construction (`LITHAVO_MS_CLIENT_ID`, `LITHAVO_UPDATE_URL`, `LITHAVO_DISCORD_CLIENT_ID`, `LITHAVO_API_URL`).

Le fichier du dépôt contient les identifiants de Lithavo, utilisés par les versions officielles. **Pour distribuer votre propre version, remplacez-les tous par les vôtres** : application Microsoft, application Discord, adresse des mises à jour et API (laissez `apiUrl` vide si vous n'en avez pas ; voir `docs/API.md`).

```json
{
  "msClientId": "00000000-0000-0000-0000-000000000000",
  "updateUrl": "https://exemple.fr/lithavo/",
  "apiUrl": "https://exemple.fr/api/index.php",
  "discordClientId": "000000000000000000"
}
```

### Connexion Microsoft : à faire une seule fois, par celui qui distribue Lithavo

Microsoft impose que chaque launcher tiers passe par **sa propre application Microsoft** (une « inscription d'application » Azure), autorisée à utiliser l'API Minecraft. Cette application appartient à celui qui distribue le launcher, **pas aux joueurs** : un seul ID pour tout le monde. Ce n'est pas un secret : l'application est « cliente publique », sans clé ni mot de passe, donc son ID peut être intégré au launcher.

1. Ouvrez [portal.azure.com](https://portal.azure.com), puis **Inscriptions d'applications** et **Nouvelle inscription**. Choisissez le type de comptes **Comptes Microsoft personnels uniquement**, sans URI de redirection. Avec « Mon organisation uniquement », Microsoft ne trouve pas l'application pour les comptes des joueurs (erreur AADSTS700016) ; ce réglage se corrige après coup dans **Authentification**. L'inscription d'une application est gratuite ; Microsoft peut demander de créer d'abord un compte Azure.
2. Dans **Authentification**, activez **Autoriser les flux de clients publics**.
3. Demandez l'accès à l'API Minecraft pour l'**ID d'application (client)** : <https://aka.ms/mce-reviewappid>. Microsoft examine chaque demande, sans délai garanti. Tant qu'elle n'est pas approuvée, la connexion échoue avec « Invalid app registration ». Lithavo explique alors au joueur que cela ne dépend pas de son compte.
4. Copiez l'ID dans `lithavo.config.json` (champ `msClientId`), puis lancez `npm run dist`. La construction vérifie le format de l'ID et affiche « ID d'application intégré ».

Utilisez votre propre application : se servir de l'ID d'un autre launcher reviendrait à se faire passer pour lui.

Pour essayer un ID sans reconstruire, saisissez-le dans **Paramètres › Comptes & services › ID d'application Microsoft (avancé)**. Il ne vaut que pour ce PC et remplace l'ID intégré.

### Statut Discord

`discordClientId` est l'« Application ID » de l'application Discord du launcher, créée une seule fois sur <https://discord.com/developers/applications>. Son nom est celui affiché après « Joue à » (ici « Lithavo Launcher »). Dans **Rich Presence › Art Assets**, déposez le logo (`build/icon-1024.png`, produit par `npm run icon`) avec la clé `lithavo`. Comme pour Microsoft, cet ID est public : il désigne l'application, pas un compte. Il n'y a ni secret ni jeton à intégrer, car le statut passe par l'application Discord ouverte sur le PC du joueur. La construction vérifie son format (17 à 21 chiffres) et affiche « Discord : ID d'application intégré ».

### Mises à jour du launcher

`updateUrl` est l'adresse (HTTPS) où vous publiez les nouvelles versions. Quand elle est renseignée, `npm run dist` produit aussi `release/latest.yml`. Pour publier une version, déposez à cette adresse `latest.yml`, `Lithavo-Launcher-Setup-<version>.exe` et son `.blockmap`. Laissée vide, le launcher ne cherche pas de mise à jour, sauf si l'utilisateur indique une adresse dans **Paramètres › À propos**.

## Premier démarrage

### Compte Microsoft (connexion officielle)

**Le joueur n'a rien à configurer.** Il clique sur **Se connecter avec Microsoft**. Lithavo affiche un code à usage unique et ouvre la page officielle de Microsoft dans le navigateur. Le joueur y saisit le code, puis se connecte avec son propre compte. C'est le flux OAuth officiel « code d'appareil » de Microsoft : **le launcher ne demande ni ne stocke jamais le mot de passe.** Les jetons obtenus sont chiffrés avec DPAPI (Windows), via `safeStorage` d'Electron.

Il faut pour cela que la version de Lithavo ait été construite avec l'ID de son application Microsoft (voir « Distribuer Lithavo »). Sinon, le bouton explique que la connexion Microsoft n'est pas disponible dans cette version.

**Profils hors-ligne.** Ils servent à jouer en solo ou en réseau local sans connexion, et ne donnent pas accès aux serveurs qui vérifient les comptes. Les conditions d'utilisation de Minecraft imposent qu'un launcher vérifie que le joueur possède le jeu. Lithavo ne permet donc d'ajouter un profil hors-ligne, ou de jouer avec, que si un compte Microsoft qui possède Minecraft: Java Edition est connecté. Ce compte n'est enregistré que si Microsoft confirme qu'il a un profil Minecraft.

Exception réservée au développement : l'application lancée depuis les sources (`npm start`, non empaquetée) avec la variable `LITHAVO_DEV_OFFLINE=1` accepte les profils hors-ligne sans compte. L'installateur et la version portable n'en tiennent jamais compte.

### CurseForge (facultatif)

L'API officielle de CurseForge exige une clé personnelle gratuite, à obtenir sur <https://console.curseforge.com>. Saisissez-la dans **Paramètres › Comptes & services**.

Certains auteurs interdisent la distribution de leurs fichiers par des outils tiers. Ces fichiers ne sont pas téléchargés automatiquement : Lithavo fournit le lien de téléchargement manuel, conformément aux conditions de CurseForge.

### Discord

Pendant une partie, le profil Discord du joueur affiche « Joue à Lithavo Launcher » avec le logo, l'instance, la version et la durée de jeu. Il n'y a rien à configurer : l'application Discord du launcher est intégrée à la construction (voir « Distribuer Lithavo »). Le statut est activé par défaut. Il se coupe, ou se réduit à « Minecraft », dans **Paramètres › Partie & notifications**, où le bouton **Tester** vérifie que Discord est joignable. La connexion passe par le canal local de l'application Discord ouverte sur le PC ; rien n'est envoyé ailleurs. Ce que voient les autres dépend aussi du réglage « Partager mon activité » de Discord. Un autre Application ID peut être saisi dans ce même écran (usage avancé).

## Écran titre et Menu Lithavo

Lithavo personnalise le menu principal de Minecraft, quelle que soit la version. Il ajoute aussi en jeu un menu qui lui est propre, le **Menu Lithavo**. Les deux se règlent dans **Paramètres › Menu du jeu**. Chaque instance peut les désactiver dans ses propres paramètres, par exemple pour un modpack qui a déjà son menu.

![Écran titre Lithavo (Fabric 1.21.1)](docs/captures/ecran-titre.png)

### Écran titre

À chaque lancement, Lithavo génère un pack de ressources « Lithavo Menu » dans le dossier de l'instance, puis l'active dans `options.txt`. Ce pack apporte :

- **un panorama 360° original**, au choix Aurore, Nuit étoilée ou Crépuscule. Il est dessiné par Lithavo (aucune image tierce) et suit la couleur d'accent du launcher. On peut aussi garder le panorama d'origine ;
- **des boutons plats et translucides**, dans tous les menus du jeu ;
- **des messages d'accueil** (les phrases jaunes), dans la langue du launcher ;
- en option, **un logo LITHAVO** en blocs, à la couleur d'accent, à la place du logo « Minecraft ». Désactivé, le logo du jeu reste intact.

Sur **Fabric et Quilt 1.21.1**, le mod Lithavo Companion range en plus les boutons en colonne à gauche, sur un voile discret, pour dégager le panorama (réglage « Disposition de l'écran titre »). Les autres versions et loaders gardent la disposition du jeu.

Garanties :

- le pack est placé sous vos propres packs de ressources, qui gardent la priorité ;
- le numéro de format du pack est lu dans le jar de chaque version, ce qui couvre toutes les versions depuis la 1.7.2 ;
- Lithavo ne modifie que le dossier qui porte son marqueur : un dossier « Lithavo Menu » que vous auriez créé vous-même n'est ni modifié ni supprimé ;
- désactiver l'option retire le pack et nettoie `options.txt` au lancement suivant.

### Menu Lithavo

Un bouton **Menu Lithavo** apparaît en haut à gauche de l'écran titre et du menu pause. La touche **F9** l'ouvre aussi ; elle est modifiable de F6 à F10. Le menu s'affiche par-dessus le jeu, dans une fenêtre du launcher, et comporte six onglets :

| Onglet | Contenu |
| --- | --- |
| Session | Images par seconde (courbe, moyenne, minimum), mémoire utilisée par le jeu, durée de la session, temps de jeu total, raccourcis vers les dossiers. |
| Captures | Captures d'écran de l'instance, visionneuse, copie dans le presse-papiers, affichage dans l'explorateur, mise à la corbeille. |
| Chat | Messages du chat de la partie en cours (lus dans les journaux), avec recherche et copie. |
| Mods | Liste des mods de l'instance, en consultation seule. |
| Serveurs | Serveurs de la liste Multijoueur, avec leur état et leurs joueurs en direct. |
| Notes | Bloc-notes propre à l'instance, enregistré automatiquement. |

**Retour au jeu** (ou Échap) ferme le menu. **Forcer l'arrêt du jeu** demande une confirmation.

Un **compteur FPS** facultatif s'affiche dans un coin de la fenêtre du jeu. Il ne capte pas les clics et se masque quand le jeu n'a pas le focus.

![Menu pause avec le bouton Menu Lithavo (Fabric 1.21.1)](docs/captures/menu-pause.png)

**Fonctionnement.** Un petit agent Java (`lithavo-agent.jar`, environ 25 Ko, sans dépendance) est chargé avec le jeu via `-javaagent`. Il ne modifie aucune classe du jeu et aucun fichier. Il repère l'écran titre et le menu pause, puis y ajoute le bouton par réflexion. Il communique avec le launcher par une connexion locale (127.0.0.1, port aléatoire, jeton unique à chaque lancement). Rien n'est envoyé sur Internet, et le bouton n'existe que de votre côté : les serveurs ne le voient pas. Aucun mod n'est nécessaire, quel que soit le loader.

### Compatibilité vérifiée

Chaque case ✓ a été vérifiée dans le jeu réel. Pour l'écran titre : capture. Pour les boutons : clic réel, sauf mention (a). Pour la touche : appui réel sur F9.

| Version | Loader | Java | Écran titre | Bouton (écran titre) | Bouton (menu pause) | Touche F9 |
| --- | --- | --- | --- | --- | --- | --- |
| 26.3 | Vanilla | 25 | ✓ | ✓ | ✓ | ✓ |
| 1.21.1 | Fabric | 21 | ✓ | ✓ | ✓ | ✓ |
| 1.21.1 | NeoForge | 21 | ✓ | ✓ | non testé | ✓ |
| 1.20.1 | Forge | 17 | ✓ | ✓ | ✓ (a) | ✓ |
| 1.20.1 | Quilt | 17 | non capturé | ✓ (a) | ✓ (a) | non testé |
| 1.16.5 | Forge | 8 | ✓ | ✓ | non testé | ✓ |
| 1.16.5 | Vanilla | 8 | non capturé | ✓ (a) | ✓ (a) | non testé |
| 1.12.2 | Vanilla | 8 | ✓ | ✓ | non testé | ✓ |
| 1.8.9 | Vanilla | 8 | ✓ | ✓ | ✓ (a) | ✓ |
| 1.7.10 | Vanilla | 8 | ✓ | ✓ | non testé | ✓ |

(a) Vérifié par le mode test de l'agent (`-Dlithavo.agenttest=pause`), sans capture. L'agent ouvre la vraie classe du menu pause de la version depuis l'écran titre, sans charger de monde, puis confirme que le bouton est ajouté. Ces quatre cas couvrent les trois façons de créer un bouton selon les versions : constructeur ancien (1.8.9), constructeur moderne (1.16.5), constructeur par builder (1.20.1). Ils couvrent aussi trois mappages : obfusqué Mojang, intermediary Quilt, SRG Forge.

Le logo LITHAVO et la disposition en colonne n'ont été vérifiés visuellement que sur Fabric 1.21.1. Les snapshots n'ont pas été testés.

### Limites connues

- **Plein écran exclusif** : une fenêtre ne peut pas s'afficher par-dessus. Windows réduit alors le jeu pendant que le menu est ouvert (comportement attendu, non testé ; même chose pour le compteur FPS). Préférez le mode fenêtré.
- **Versions 1.12 et antérieures** : le jeu floute et éclaircit lui-même le panorama de l'écran titre. Le rendu y est donc plus pâle que sur les versions récentes.
- **Mods qui remplacent l'écran titre** : le bouton peut ne pas apparaître, mais la touche F9 reste disponible. Si un de vos packs de ressources redessine les boutons ou le panorama, c'est lui qui s'affiche.
- **Texte du bas de l'écran titre** : en 1280×720 et en français, la version du jeu et le copyright de Mojang se chevauchent. C'est le comportement normal du jeu, avec ou sans Lithavo.
- Le Menu Lithavo ne pilote pas le jeu : il n'envoie pas de commandes et n'écrit pas dans le chat. C'est un compagnon, pas un mod.

## Identité graphique

La direction visuelle s'appelle « Labradorite » : surfaces encre, accent turquoise `#2fd9c7`, reflets bleus et violets, une touche d'or, coins taillés comme une pierre. Le logo, les facettes et les icônes sont dessinés par le code (`src/shared/logo.ts`, `src/shared/facets.ts`) ; `npm run icon` régénère l'icône Windows et les images de l'installateur. La couleur d'accent reste modifiable dans les paramètres.

## Comptes, skins et création d'instance

- **Plusieurs comptes** : le menu du compte, en haut à droite, ajoute un compte sans déconnecter les autres et passe de l'un à l'autre en un clic.
- **Skins** : la page **Skins** garde une bibliothèque de skins (PNG 64×64 ou 64×32, à choisir ou à déposer), les essaie sur le personnage 3D et les applique au compte par l'API officielle de Minecraft. Les personnages par défaut du jeu et vos capes officielles s'y trouvent aussi.
- **Nouvelle instance** : trois choix suffisent. « Optimisé » installe Fabric et les mods de performance reconnus, « Original » le jeu de Mojang, « Avec mods » le loader de votre choix.

![Skins et capes](docs/captures/skins.png)

![Nouvelle instance](docs/captures/creer-instance.png)

## Entre joueurs Lithavo

Les joueurs Lithavo se reconnaissent en jeu : badge devant le pseudo, tenue et émotes.

![Deux joueurs Lithavo dans le jeu (capture prise par le jeu, Fabric 26.4)](docs/captures/deux-joueurs.png)

| Qui regarde ? | Badge | Tenue et émotes |
| --- | --- | --- |
| Vous | oui | oui |
| Un joueur Lithavo 1.6.0 ou plus récent | oui, si votre badge est activé | oui, à moins de 64 blocs, si vous les montrez et s'il n'a pas masqué celles des autres |
| Un joueur Lithavo 1.5.0, en instance Fabric 1.21.1 ou 26.1 et plus | oui, si votre badge est activé | oui, dans les mêmes conditions |
| Un joueur Lithavo 1.4.1 | oui, si votre badge est activé | non |
| Un joueur sans Lithavo, ou dans une version non prise en charge | non | non : il voit votre skin et votre cape officielle |

Il faut aussi un compte Microsoft : les profils hors-ligne ne sont jamais annoncés, et rien ne passe par le serveur Minecraft sur lequel vous jouez.

**Délais.** L'hébergement web ordinaire ne permet pas de liaison permanente. Le jeu relit donc un petit fichier toutes les 2,5 secondes, et seulement quand un joueur Lithavo est à moins de 64 blocs :

- une émote apparaît chez les autres avec **une à trois secondes de retard** (0,3 à 3,3 s mesurées en local, auxquelles s'ajoute la connexion) ; elle est alors jouée depuis le début ;
- un changement de tenue est visible **en une minute environ** ;
- deux joueurs qui dansent ensemble ne sont donc pas parfaitement synchronisés. Une synchronisation immédiate demanderait un serveur permanent (WebSocket), à louer en plus de l'hébergement.

### Badge

Le logo s'affiche devant le pseudo, dans la liste des joueurs et au-dessus de la tête.

![Badge en jeu (capture prise par le jeu, Fabric 26.3)](docs/captures/badge-en-jeu.png)

- **Où** : toutes les versions et tous les loaders de la section « Versions prises en charge ». Le mod est chargé automatiquement, sans toucher au dossier `mods`. En 1.7.x, le badge s'affiche au-dessus de la tête, mais pas dans la liste des joueurs.
- **Serveur** : une petite API PHP avec une base MySQL, à installer sur un hébergement web ordinaire. Son code et son mode d'emploi ne font pas partie de ce dépôt. Son adresse se met dans `lithavo.config.json` (`apiUrl`) avant la construction. Sans elle, chacun ne voit que son propre badge, sa propre tenue et ses propres émotes, et la liste d'amis et les codes d'instance ne sont pas disponibles.
- **Identité** : le compte est vérifié auprès de Mojang, comme par un serveur Minecraft. Le jeton Minecraft n'est envoyé qu'à Mojang. Les profils hors ligne ne sont jamais annoncés.
- **Ce qui est envoyé** : les noms du catalogue et les couleurs de la tenue (`wings=ange,ffffff`), jamais une image, et le nom de l'émote lancée. Les textures sont dessinées par le launcher de celui qui regarde. Seuls les objets débloqués sont envoyés.
- **Vie privée** : pseudo, tenue et émote sont effacés de l'API en fin de partie. Le jeu ne demande que les cinq premiers caractères des identifiants. Le fichier des émotes en cours est public, mais les joueurs y figurent sous une empreinte : il faut déjà connaître l'identifiant d'un joueur pour le reconnaître.
- **Réglages** : badge, « Montrer ma tenue et mes émotes » et « Voir la tenue et les émotes des autres » se coupent séparément dans **Paramètres › Partie & notifications › Entre joueurs Lithavo**. Sans le badge, rien n'est envoyé ni demandé.

### Versions prises en charge

<!-- versions:début -->
| Loader | Versions de Minecraft avec cosmétiques, émotes et badge | Essayées en jeu |
| --- | --- | --- |
| Fabric | 1.14.4, 1.15, 1.15.1, 1.15.2, 1.16, 1.16.1, 1.16.2, 1.16.3, 1.16.4, 1.16.5, 1.17, 1.17.1, 1.18, 1.18.1, 1.18.2, 1.19, 1.19.1, 1.19.2, 1.19.3, 1.19.4, 1.20, 1.20.1, 1.20.2, 1.20.3, 1.20.4, 1.20.5, 1.20.6, 1.21, 1.21.1, 1.21.2, 1.21.3, 1.21.4, 1.21.5, 1.21.6, 1.21.7, 1.21.8, 1.21.9, 1.21.10, 1.21.11, 26.1 et plus | 1.16.5, 1.20.1, 1.21.1 |
| Quilt | 1.14.4, 1.15, 1.15.1, 1.15.2, 1.16, 1.16.1, 1.16.2, 1.16.3, 1.16.4, 1.16.5, 1.17, 1.17.1, 1.18, 1.18.1, 1.18.2, 1.19, 1.19.1, 1.19.2, 1.19.3, 1.19.4, 1.20, 1.20.1, 1.20.2, 1.20.3, 1.20.4, 1.20.5, 1.20.6, 1.21, 1.21.1, 1.21.2, 1.21.3, 1.21.4, 1.21.5, 1.21.6, 1.21.7, 1.21.8, 1.21.9, 1.21.10, 1.21.11, 26.1 et plus | aucune |
| Forge | 1.7.2, 1.7.10, 1.8, 1.8.8, 1.8.9, 1.9, 1.9.4, 1.10, 1.10.2, 1.11, 1.11.2, 1.12, 1.12.1, 1.12.2, 1.14.4, 1.15, 1.15.1, 1.15.2, 1.16.1, 1.16.2, 1.16.3, 1.16.4, 1.16.5, 1.17.1, 1.18, 1.18.1, 1.18.2, 1.19, 1.19.1, 1.19.2, 1.19.3, 1.19.4, 1.20, 1.20.1, 1.20.2, 1.20.3, 1.20.4, 1.20.6, 1.21, 1.21.1, 1.21.3, 1.21.4, 1.21.5, 1.21.6, 1.21.7, 1.21.8, 1.21.9, 1.21.10, 1.21.11, 26.1 et plus | 1.12.2, 1.16.5, 1.20.1 |
| NeoForge | 1.20.1, 1.20.2, 1.20.3, 1.20.4, 1.20.5, 1.20.6, 1.21, 1.21.1, 1.21.2, 1.21.3, 1.21.4, 1.21.5, 1.21.6, 1.21.7, 1.21.8, 1.21.9, 1.21.10, 1.21.11, 26.1 et plus | 1.21.1 |
| Sans loader | 1.7.2, 1.7.10, 1.8, 1.8.8, 1.8.9, 1.9, 1.9.4, 1.10, 1.10.2, 1.11, 1.11.2, 1.12, 1.12.1, 1.12.2, 1.14.4, 1.15, 1.15.1, 1.15.2, 1.16, 1.16.1, 1.16.2, 1.16.3, 1.16.4, 1.16.5, 1.17, 1.17.1, 1.18, 1.18.1, 1.18.2, 1.19, 1.19.1, 1.19.2, 1.19.3, 1.19.4, 1.20, 1.20.1, 1.20.2, 1.20.3, 1.20.4, 1.20.5, 1.20.6, 1.21, 1.21.1, 1.21.2, 1.21.3, 1.21.4, 1.21.5, 1.21.6, 1.21.7, 1.21.8, 1.21.9, 1.21.10, 1.21.11, 26.1 et plus | 1.20.1 |

« Essayées en jeu » : l'auto-test du mod s'est déroulé en entier dans le vrai jeu, avec la tenue, les émotes, la roue et deux faux joueurs Lithavo. Les autres versions sont compilées à partir du même code, contre les fichiers de leur version, mais **elles n'ont pas été lancées**.

Ne sont pas couvertes : la 1.6.4 et les versions plus anciennes, la 1.13 à la 1.14.3, les snapshots, et les versions sans Forge entre la 1.8 et la 1.12 (1.8.1 à 1.8.7, 1.9.1 à 1.9.3, 1.10.1 et 1.11.1). Le jeu s'y lance normalement, sans cosmétiques.
<!-- versions:fin -->

Le mod Lithavo Companion n'est jamais copié dans le dossier `mods`. Il est ajouté au lancement, par les réglages prévus pour cela par chaque loader.

**Sans loader**, le jeu ne peut charger aucun mod. Si vous portez une tenue ou des émotes, Lithavo lance alors la partie avec Fabric Loader (Forge de la 1.7.10 à la 1.12.2). L'instance et ses fichiers ne changent pas. Ce comportement se coupe dans **Paramètres › Partie & notifications › Cosmétiques dans les instances sans loader**.

## Amis

La page **Amis** est facultative et demande un compte Microsoft.

![Liste d'amis](docs/captures/amis.png)

- Vous ajoutez un pseudo ; rien n'est partagé tant que l'autre n'a pas accepté.
- **Vous choisissez ce que vos amis voient** : rien, que vous jouez (et sur quelle version de Minecraft), ou aussi le serveur.
- **Rejoindre** propose vos instances de la même version de Minecraft, puis lance celle que vous choisissez directement sur le serveur. Si le serveur demande des mods, il faut prendre une instance qui les contient.
- Les informations ont **une minute de retard au plus**. L'adresse d'un monde ouvert sur votre PC ou votre réseau local n'est jamais envoyée.
- **Désactiver** efface tout du serveur Lithavo.

## Partager une instance par code

Menu d'une instance › **Partager avec un code…** Lithavo affiche un code de huit caractères, valable 30 jours. Votre ami le saisit dans **Nouvelle instance** : Lithavo installe la même version, le même loader et les mêmes mods, packs et shaders, téléchargés depuis Modrinth.

![Instance reçue par code](docs/captures/code-instance.png)

- Seule la **liste** des fichiers est envoyée (noms et empreintes), jamais les fichiers, les mondes ni les réglages.
- Les fichiers absents de Modrinth (mods de CurseForge uniquement, mods personnels) sont listés : votre ami doit les ajouter lui-même. Pour tout transmettre, exportez l'instance.

## Partenaires et rôles

Page **Partenaires** : des serveurs choisis par l'équipe Lithavo, avec leur fiche, leur adresse et un bouton **Jouer** qui lance l'instance choisie directement sur le serveur. Un partenaire est aussi mis en avant chaque jour sur l'accueil.

- **Liste Multijoueur** : au lancement, les serveurs partenaires sont ajoutés en tête, une seule fois. Un serveur que le joueur supprime dans le jeu ne revient pas, et un serveur qu'il avait déjà n'est jamais retiré. Réglage : Paramètres › Partie & notifications.
- **Code partenaire** : 500 éclats offerts, une seule fois par compte Microsoft, jamais avec son propre code.
- **Compteurs anonymes** : une visite par jour au plus, sans pseudo ni identifiant, quand un joueur lance le serveur depuis Lithavo ou le rejoint en jeu.

Les **rôles** (administrateur, partenaire, bêta-testeur) sont donnés depuis le logiciel Lithavo Admin, réservé à l'éditeur (il ne fait pas partie de ce dépôt).

| Rôle | Ce qu'il apporte |
|---|---|
| Administrateur | les 20 objets réservés, badge rubis |
| Partenaire | 5 cosmétiques et 5 émotes exclusifs, badge « L » doré, espace partenaire (fiche à faire valider, code, compteurs des 30 derniers jours) |
| Bêta-testeur | 5 cosmétiques et 5 émotes exclusifs, badge vert |

Tous les rôles ont aussi le **défi bêta** de la semaine (400 éclats, en plus des trois défis et hors bonus), le bouton **Signaler un bug** (texte et journal relus par le joueur, dossier Windows et jetons masqués) et les **versions bêta** du launcher (Paramètres › À propos ; sans bêta en cours, la version publique est proposée). La boutique leur montre aussi les **prochaines vitrines** (demain et après-demain).

**Fonctions expérimentales** : une nouveauté du launcher peut d'abord arriver derrière un interrupteur réservé aux rôles (Paramètres › À propos). La section reste cachée tant qu'aucune nouveauté n'est en test ; la marche à suivre est dans `src/shared/experiments.ts`.

## Cosmétiques Lithavo

La page **Boutique** propose 168 cosmétiques dans sept emplacements, tous dessinés par Lithavo (aucune image tierce, textures et modèles générés par le code) :

| Emplacement | Nombre | Comportement en jeu |
| --- | --- | --- |
| Cape | 40 | Remplace votre cape, suit vos mouvements comme une cape officielle. Masquée avec des élytres. |
| Chapeau | 45 | Suit la tête. Masqué quand vous portez un casque. |
| Visage | 17 | Lunettes, masques et barbes. Masqué quand vous portez un casque. |
| Ailes | 13 | Battent doucement dans le dos. Masquées avec des élytres. |
| Dos | 18 | Sacs, armes et queues. Masqué avec des élytres. |
| Auréole | 11 | Flotte et tourne au-dessus de la tête, ou du chapeau. |
| Compagnon | 24 | Flotte près de l'épaule. |

L'aperçu 3D est animé et utilise les mêmes formes et animations que le mod. Chaque changement est enregistré aussitôt et s'applique aussi pendant une partie en cours.

![Boutique](docs/captures/cosmetiques.png)

![Cosmétiques en jeu](docs/captures/cosmetiques-en-jeu.png)

**Fonctionnement et limites.**

- Les cosmétiques s'affichent dans toutes les versions de la section « Versions prises en charge ».
- Ils sont visibles **par vous et par les joueurs Lithavo** que vous croisez (voir « Entre joueurs Lithavo »). Les autres joueurs voient votre skin et votre cape officielle.
- Ils sont purement visuels et n'ont aucun effet sur le jeu.

### Émotes

72 émotes animent tout le corps du joueur : gestes, postures, sport, danses et grandes figures. Ce sont des animations originales.

![Émotes dans la boutique](docs/captures/emotes.png)

![Roue des émotes dans le jeu (capture prise par le jeu, Fabric 1.21.1)](docs/captures/roue-emotes.png)

- **En jeu** : maintenez la touche de la roue (B par défaut), visez une émote avec la souris et relâchez. Un appui bref laisse la roue ouverte : choisissez au clic ou avec les touches 1 à 8, fermez avec Échap. Le jeu n'est pas mis en pause.
- Se déplacer, sauter, s'accroupir, frapper, utiliser un objet ou subir des dégâts interrompt l'émote (avec un court fondu). En vue subjective, la caméra passe de face le temps de l'émote puis revient (réglable).
- **Dans la Garde-robe** : l'emplacement Émote compose la roue (8 émotes au plus, dans l'ordre choisi), change la touche et joue chaque émote sur l'aperçu 3D.
- Les animations sont décrites dans `src/shared/emotes.ts` et `src/shared/items/emotes.ts` ; l'aperçu du launcher et le mod font exactement le même calcul. Les joueurs Lithavo proches voient vos émotes avec une à trois secondes de retard ; les autres joueurs ne les voient pas.
- La touche est lue directement par le mod, sans être ajoutée aux commandes du jeu : si un autre mod utilise la même lettre, les deux réagissent. Choisissez alors une autre lettre.

### Boutique : tout se gagne en jouant

Les styles se débloquent dans l'onglet **Boutique** avec des **éclats**, une monnaie qui se gagne uniquement en jouant : rien ne s'achète avec de l'argent réel, et les cosmétiques ne donnent aucun avantage. Les couleurs restent libres pour tout objet débloqué.

- **Temps de jeu** : 2 éclats par minute, pour les parties lancées depuis Lithavo d'au moins 2 minutes, jusqu'à 600 par jour. Deux jeux ouverts en même temps ne comptent qu'une fois.
- **Bonus quotidien** : chaque jour avec au moins 10 minutes de jeu, 40 éclats, +10 par jour de série consécutif (jusqu'à 100).
- **Défis** (une seule fois chacun) : 19 objectifs sur les parties, les heures de jeu, les séries de jours, les instances différentes et les objets possédés.
- **Défis de la semaine** : trois défis (facile 150, moyen 300, difficile 600 éclats), les mêmes pour tous, et 250 de plus si les trois sont réussis. Ils changent chaque lundi ; une semaine terminée garde ce qu'elle a rapporté.
- **Prix** : commun 250, rare 600, épique 1 500, légendaire 4 000. La **vitrine du jour** propose quatre objets à −20 %, tirés parmi ceux qui vous manquent.
- Quelques objets sont offerts à tous ; ce qui était déjà équipé avant l'arrivée de la boutique reste acquis.
- Chaque objet s'essaie sur l'aperçu 3D avant d'être débloqué. Le jeu n'affiche que les objets débloqués.
- Le solde est recalculé à partir du journal des parties (`stats/sessions.jsonl`) ; seuls les achats sont enregistrés (`shop.json`). Tout reste sur ce PC : ces fichiers sont modifiables par l'utilisateur. Quelqu'un peut donc s'attribuer un objet sans l'avoir gagné, et le montrer aux autres joueurs Lithavo ; l'API vérifie la forme de la tenue, pas les achats. Cela ne donne aucun avantage en jeu.

## Fonctionnalités

### Testées en conditions réelles

Ces fonctionnalités ont été testées sur ce PC (Windows 11, 8 Go de RAM), dans l'application réelle ou avec le jeu réel.

**Lancement des versions et loaders.** Pour chaque cas ci-dessous, le jeu atteint au minimum le chargement des ressources et le moteur audio démarre :

| Version de Minecraft | Loader | Java |
| --- | --- | --- |
| 26.3 | Vanilla et Fabric | 25 |
| 1.21.11 | Fabric | 21 |
| 1.21.1 | Fabric et NeoForge | 21 |
| 1.20.1 | Quilt, et Forge avec exécution des processeurs d'installation | 17 |
| 1.16.5 | Vanilla et Forge | 8 |
| 1.12.2 | Vanilla et Forge (ancien format) | 8 |
| 1.8.9 et 1.7.10 | Vanilla | 8 |

**Moteur d'installation**

- Bibliothèques, ressources, natives, configuration log4j.
- Java officiel Mojang (8, 17, 21, 25) téléchargé automatiquement selon la version.
- Téléchargements parallèles, vérifiés par SHA-1, reprenables (fichiers `.part`), et partagés entre installations simultanées (deux instances de la même version, installées en même temps, ne téléchargent pas deux fois le même fichier).
- Réinstallation automatique d'un loader dont les fichiers ont disparu (après un nettoyage par exemple).

**Interface**

- Comptes : profils hors-ligne réservés aux possesseurs du jeu. Vérifié dans l'application : sans compte Microsoft, l'ajout d'un profil hors-ligne et le jeu avec un ancien profil sont refusés ; avec un compte Microsoft, les deux sont acceptés.
- Instances : création (loader, version, icône), installation en arrière-plan, réparation, export `.mrpack` et `.zip` puis réimport à l'identique.
- Découvrir : recherche Modrinth filtrée sur l'instance, installation de mods avec leurs dépendances, modpack Fabulously Optimized (149 mods chargés).
- Gestion des mods : activation et désactivation, métadonnées et icônes.
- **Sélections Lithavo** (Performances, Confort, Shaders) : mods reconnus, vérifiés en direct sur Modrinth pour la version de l'instance.
- **Profils de mods** : enregistrer l'état activé/désactivé des mods et basculer d'un profil à l'autre ; aucun mod n'est supprimé.
- **Vérification des mods avant lancement** : doublons, mauvais loader, version de Minecraft, dépendances manquantes ou incompatibles, incompatibilités déclarées. Un problème bloquant interrompt le lancement et affiche un rapport, avec « Lancer quand même ». 64 tests automatisés ; aucun faux positif critique sur 912 vrais jars (405 000 classes).
- **Analyse fractureiser** : signatures du malware dans les mods, et traces documentées sur le PC (fichiers, tâche planifiée, démarrage automatique). Lecture seule. Testée avec un faux échantillon inoffensif ; elle ne remplace pas un antivirus.
- **Sauvegardes automatiques des mondes** : après chaque partie (mondes modifiés uniquement), avant le premier lancement d'une instance importée et avant chaque mise à jour de modpack. Nombre de copies réglable ; restauration en nouveau monde. Archives vérifiées avec l'explorateur de Windows.
- **Statistiques** : temps de jeu par jour sur 30 jours (graphique avec infobulle et vue tableau), série en cours, instances les plus jouées, dernières parties, statistiques des mondes lues dans les fichiers du jeu. Tout reste sur le PC.
- **Nettoyage du disque** : versions, bibliothèques, ressources et runtimes Java inutilisés, cache, vieux journaux. Rien n'est supprimé sans confirmation, et le nettoyage refuse de tourner pendant une partie. Essai réel : 183 Mo libérés, les instances Forge et NeoForge démarrent toujours.
- **Serveurs** : liste Multijoueur de l'instance (`servers.dat`), état et joueurs en direct, ajout, modification, ordre, « Jouer » qui rejoint directement le serveur. Testé avec un serveur simulé local et un serveur public. La liste est en lecture seule pendant une partie.
- **Accueil** : bandeau au thème de l'écran titre, qui défile lentement (thèmes sombre et clair vérifiés).
- **Notifications Windows** (fin d'installation longue, échec, plantage), **rappel de pause** et **raccourcis Bureau** qui lancent une instance, que le launcher soit ouvert ou fermé.
- **Compteur FPS** en jeu.
- Paramètres : langue, thème clair, sombre ou système, couleur d'accent, mémoire, profils JVM, Java détecté, espace disque.
- Diagnostic : joignabilité des serveurs, disque, Java et chiffrement.
- **Interface en anglais** : toutes les pages parcourues sans texte français restant (hors noms propres et contenus créés par l'utilisateur).
- **Cosmétiques** : les sept emplacements dans le jeu (une tenue complète, en 1.21.1 et en 26.3), identiques à l'aperçu, et application pendant une partie en cours (captures prises par le jeu). Les 168 objets ont été relus un par un dans l'aperçu du launcher, pas dans le jeu.
- **Création d'instance** : « Optimisé » (8 mods de performance, puis jeu lancé), « Original » et « Avec mods » (NeoForge), par le vrai dialogue.
- **Bibliothèque de skins** : dépôt d'un PNG, refus d'un mauvais format, renommage.
- **Badge** : deux faux joueurs dans le jeu réel (1.21.1 et 26.3), l'un connu de l'API, l'autre non. API vérifiée en local (MySQL 8.4) avec un faux serveur Mojang, dont l'usurpation de compte.
- **Tenues et émotes des autres joueurs** : deux faux joueurs habillés dans le jeu réel, en Fabric 1.21.1 (seul et avec 7 mods de performance), 26.1, 26.2, 26.3 et 26.4. Vérifiés : réception des tenues, émote, boucle, fin de boucle, interruption par un déplacement, élytres et armure, réglage qui masque les autres, et annonce à l'API de l'émote du joueur. L'API et le réseau sont réels mais locaux ; avec une API restée en version 1, le badge continue de fonctionner.
- Modifications d'une instance pendant son installation : elles sont conservées.
- **Réparer un mod incompatible** : quand un mod n'arrive pas à en modifier un autre, Lithavo cherche sur Modrinth la version de l'autre mod sortie juste avant lui, puis vérifie dans le fichier que la fonction manquante s'y trouve (seul le morceau utile est téléchargé). Essai réel avec Flashback Extras 1.3.3 et Flashback 0.50.0 : la version 0.43.6 est trouvée, vérifiée et installée, et la 0.50.0 n'est plus proposée en mise à jour. Le retour en arrière et la désactivation sont vérifiés aussi. L'essai porte sur les vrais fichiers, sans lancer le jeu.
- **Annuler une mise à jour de contenu** : les fichiers remplacés lors des 3 derniers changements sont gardés dans l'instance ; « Versions précédentes » les remet, un par un si besoin. Testé dans le launcher avec Flashback (0.43.6 → 0.50.0).
- **Captures** : onglet de l'instance avec visionneuse au clavier, vérifié avec trois images. La copie, l'affichage dans le dossier et la mise à la Corbeille réutilisent les fonctions du Menu Lithavo et n'ont pas été refaits depuis cet onglet.

### Testées partiellement

- **Mises à jour du launcher** (`electron-updater`) : vérification et téléchargement testés contre un serveur local ; un fichier dont l'empreinte ne correspond pas est refusé. Le redémarrage qui installe la mise à jour n'a pas été testé. L'adresse des mises à jour est `updateUrl`, dans `lithavo.config.json`.
- **Skins et capes** (API officielle de Minecraft) : envoi d'un skin (classique ou bras fins, conversion des anciens 64×32), cape, retour au skin par défaut et cas d'erreur, testés contre un faux serveur local. L'application à un vrai compte depuis Lithavo n'a pas été vérifiée par le développement. L'aperçu 3D fonctionne avec tous les profils.
- **Statut Discord** : testé avec l'application Discord réelle (`scripts/test-discord.ts`). Elle accepte l'Application ID intégré, affiche « Joue à Lithavo Launcher » avec l'image `lithavo`, le nom de l'instance et la version, puis efface le statut. Le bouton **Tester** des paramètres a aussi été vérifié. Le déclenchement automatique au lancement d'une vraie partie n'a pas été refait avec l'application réelle : il avait été testé avec un faux client Discord local.
- **Import depuis d'autres launchers** (launcher officiel, Prism/MultiMC, application CurseForge) : testé sur des installations simulées. Les comptes et mots de passe ne sont jamais importés.
- **Liste de raccourcis de la barre des tâches** (jump list) : vérifiée par l'API Windows, pas visuellement.
- **Boutique des cosmétiques** : calcul du solde vérifié sur un journal de parties de test (plafond quotidien, parties trop courtes ignorées, deux jeux ouverts en même temps comptés une fois, séries et bonus, défis), achat, refus (solde insuffisant, objet déjà possédé ou inconnu), vitrine qui ne change pas après un achat, et retrait des objets non débloqués de la configuration lue par le jeu. Pas encore vérifiés : la notification « +N éclats » à la fin d'une vraie partie, et les nouveaux modèles (3 capes, 2 ailes, 2 chapeaux, 1 compagnon) dans le jeu lui-même ; ils sont vérifiés dans l'aperçu du launcher, qui utilise les mêmes formes que le mod.
- **Émotes** : vérifiées dans le jeu réel (Fabric 1.21.1, 26.1, 26.2, 26.3 et 26.4) par l'auto-test du mod (`-Dlithavo.selftest=emotes`). Il vérifie l'ouverture de la roue par la touche et le lancement de l'émote visée au relâchement. Il prend une capture de chaque émote et vérifie la vue de face pendant l'émote, avec retour en vue subjective. Il vérifie aussi l'interruption par un déplacement. L'appui sur la touche est simulé par le gestionnaire de clavier du jeu, que le clavier réel emprunte aussi. Pas encore vérifiés : un vrai appui au clavier et le choix à la souris.

- **Partenaires et rôles** : vérifiés dans le launcher de test contre l'API locale : rôle lu par l'API, objets réservés, page Partenaires, partenaire du jour, code (refus d'un second code et de son propre code), espace partenaire (envoi, annulation et refus d'une fiche), défi bêta, signalement (journal relu depuis `latest.log`, dossier et jeton masqués), prochaines vitrines (le tirage d'un jour ne change pas quand on débloque un objet qui n'en fait pas partie), interrupteur expérimental (essayé avec une entrée temporaire, retirée ensuite). L'API ne sert les fichiers bêta qu'avec le jeton d'un compte qui a un rôle (403 sinon, 404 pour un nom de fichier invalide). Les règles de la liste Multijoueur sont vérifiées par un essai isolé (ajout en tête, serveur supprimé qui ne revient pas, réglage désactivé, aller-retour du fichier `servers.dat`). Pas encore vérifiés : la liste Multijoueur d'une vraie partie, le badge de rôle dans le jeu et la mise à jour bêta par le launcher installé.

- **Réparation demandée pendant une partie** : elle attend la fermeture du jeu. L'affichage (en attente, annulation, rappel après la partie, proposition après un plantage) est vérifié avec des événements simulés ; une réparation en attente est bien appliquée au lancement suivant (essai dans le launcher). L'application à la fermeture d'une vraie partie n'a pas été vérifiée.

### Implémentées, mais pas encore vérifiées de bout en bout

- **Connexion Microsoft** : le parcours complet fonctionne avec un vrai compte, d'après l'éditeur, depuis que Microsoft a autorisé l'application pour l'API Minecraft. L'ajout d'un second compte réel et le renouvellement des jetons dans la durée n'ont pas été vérifiés.
- **Deux vrais joueurs sur un vrai serveur** : badge, tenues et émotes n'ont été vérifiés qu'avec de faux joueurs placés dans un monde solo. Il reste à le faire avec deux comptes Microsoft et l'API en ligne.
- **CurseForge** : recherche, installation de mods, import de modpacks `.zip`. Le test demande une clé d'API.
- **Mise à jour non destructive des modpacks Modrinth** : les fichiers modifiés par l'utilisateur et les mods ajoutés sont conservés.
- **Diagnostic automatique des plantages** : mémoire insuffisante, mauvaise version de Java, dépendances manquantes, Mixin, pilote OpenGL… Aucun plantage réel n'a été provoqué pour le tester.
- **Autres** : glisser-déposer de modpacks dans la fenêtre, ouverture des `.mrpack` par double-clic.

### Limites connues

- **Signature de code** : il faut un certificat (payant), d'où l'avertissement SmartScreen.
- **Modpacks CurseForge depuis Découvrir** : l'API ne fournit pas toujours le fichier, donc il faut passer par l'import du `.zip` téléchargé.
- **Disposition de l'écran titre** : Fabric et Quilt 1.21.1 uniquement.
- **Émotes des autres joueurs** : une à trois secondes de retard, et pas de danse parfaitement synchronisée (voir « Entre joueurs Lithavo »).
- **NeoForge** : log4j affiche un avertissement sans conséquence au démarrage (« Error parsing URI » sur sa configuration). On le voit aussi sur Quilt 1.20.1.
- **Forge 1.7.2** : ne démarre pas avec Java 8, le seul Java que Mojang fournit pour cette version (erreur dans launchwrapper, propre à Forge 1.7.2). Forge 1.7.10 fonctionne.
- **Traduction anglaise** : faite par l'auteur du launcher, sans relecture par un locuteur natif.
- **macOS et Linux** : le code en tient compte, mais rien n'a été testé ni packagé.

## Problèmes rencontrés et solutions

| Problème | Solution |
| --- | --- |
| Le binaire Electron manquait après `npm install`, car npm 11 n'exécute plus les scripts d'installation par défaut. | Lancer `node node_modules/electron/install.js`. |
| Fabric refusait de démarrer depuis l'environnement de développement : la virtualisation MSIX redirige `%APPDATA%`. | Ce problème est propre à l'environnement de test et ne touche pas l'utilisateur final. Les tests ont été faits avec `LITHAVO_ROOT` pointant vers un dossier non virtualisé. |
| `UnsatisfiedLinkError` sur OpenAL : le chemin des natives dépassait 260 caractères. | Les natives sont extraites dans un dossier au nom court (empreinte de 10 caractères). |
| Écritures JSON concurrentes : `EPERM` au renommage sous Windows, et la liste des mods apparaissait vide après une installation multiple. | Écritures sérialisées par fichier, avec nouvel essai en cas de verrouillage. La lecture du contenu est aussi sérialisée. |
| Le calcul de l'espace disque sous-estimait les tailles : addition concurrente (`total += await …`). | Les tailles sont calculées puis additionnées. |
| Le masquage du jeton de session dans les journaux remplaçait chaque « 0 » quand le jeton hors-ligne valait « 0 ». | Masquage ciblé de l'argument `--accessToken` uniquement. |
| Le fichier d'arguments Java (lignes de commande de plus de 32 000 caractères) restait sur le disque avec le jeton. | Il est supprimé après le démarrage de Java. |
| API de chiffrement synchrone obsolète dans Electron 45. | Passage à `safeStorage.*Async`. |
| NSIS ne trouvait pas ses fichiers : le chemin du projet était trop long. | Packaging depuis un lecteur virtuel temporaire (`subst`). |
| Versions 1.12.2 et antérieures (LWJGL 2) : le jeu tournait, mais sa fenêtre restait invisible. LWJGL 2 affiche sa fenêtre avec `SW_SHOWDEFAULT`, qui reprenait la consigne « masqué » (`windowsHide`) donnée au lancement du processus. | Le jeu est lancé sans `windowsHide`. Il l'est avec `javaw.exe`, qui n'ouvre pas de console, même si un `java.exe` a été choisi. |
| Forge 1.20.1 : erreurs `EventSubclassTransformer` pendant que l'agent inspectait l'écran titre. Forge transforme ses classes d'événements avec le chargeur de classes du fil courant. | Le fil de l'agent adopte le chargeur de classes du jeu avant toute inspection : plus aucune erreur. |
| 26.x : l'écran courant n'est plus un champ de `Minecraft` mais de `Minecraft.gui`, et le clavier passe par SDL3 au lieu de GLFW. | L'agent cherche l'écran à un niveau de profondeur et prend en charge SDL3 (clavier, position de la fenêtre, premier plan). |
| Accents illisibles dans les messages de l'agent (`d�tect�`). | Les messages de l'agent sont écrits en UTF-8. |
| Une instance Forge dont la version avait été supprimée ne se réinstallait pas : l'instance se croyait installée. | La préparation du lancement vérifie la présence du profil du loader et le réinstalle s'il manque. |
| Le mod Lithavo Companion n'était pas chargé quand le Menu Lithavo était actif : les arguments de l'agent remplaçaient ceux du mod. | Les arguments sont ajoutés les uns aux autres. |
| Deux installations simultanées de la même version (Forge et Quilt 1.20.1) écrivaient le même fichier `.part` et le corrompaient (« Somme de contrôle invalide »). | Les téléchargements en cours sont partagés par fichier de destination entre toutes les tâches. |
| Une modification faite pendant une installation (arguments JVM, nom…) était effacée à la fin de l'installation, qui réenregistrait sa copie de la configuration. | Seuls les champs modifiés par l'installation ou le lancement sont enregistrés, sur la configuration la plus récente. |
| Avec la langue anglaise, les constantes traduites au chargement des modules restaient dans la langue du démarrage. | Ces constantes sont devenues des fonctions, traduites au moment de l'affichage. |
| Pendant une installation, le client HTTP de Node (undici) levait parfois une erreur interne non interceptée (`assert(!this.paused)`). Electron affichait alors une boîte d'erreur bloquante, et le launcher restait figé jusqu'à sa fermeture. | Cette erreur interne est seulement journalisée ; le délai d'inactivité du téléchargeur relance la requête. Toute autre erreur non interceptée affiche toujours un message. |
| La génération du panorama de l'écran titre échouait dans son thread de calcul (« Cannot find module 'electron' ») : l'encodeur PNG chargeait le module de traduction, qui dépend d'Electron. | L'encodeur reçoit la fonction de traduction au démarrage au lieu de l'importer, et le calcul se fait dans le thread principal si le thread de calcul échoue. |
| Après un changement de version du mod, `build-companion.mjs` copiait l'ancien jar, resté dans `build/libs`. | Le script copie le jar de la version déclarée dans `gradle.properties`. |
| Forge 1.20.4 et suivants, et NeoForge 1.21.10 et suivants : le mod Lithavo Companion n'était pas chargé. Le jeu démarrait sans cosmétiques, et le journal indiquait `Completely ignored arguments: [--fml.mavenRoots, …]`. Ces loaders ne lisent plus ces arguments. | Pour ces loaders, le mod est placé dans le classpath. Forge (bootstrap 2) et FancyModLoader 10 y cherchent les mods, comme ils le font pour leur propre jar. |
| Forge 1.20.6 : le jeu s'arrêtait au démarrage (`compatibility level JAVA_21 which is not recognised`). Cette version de Forge fournit Mixin 0.8.5, qui s'arrête à `JAVA_18`. | Le jar Forge 1.20.6 du mod déclare `JAVA_17`. Mixin 0.8.5 vérifie les fonctionnalités Java utilisées par les mixins, pas la version des classes, et ces mixins n'utilisent rien de plus récent. |
| 1.21.9 et plus (Forge et NeoForge) : erreur `require a supported_formats field` à chaque chargement des ressources. Depuis la 1.21.9, un pack qui accepte aussi les anciens formats doit le déclarer. | Le `pack.mcmeta` du mod contient `supported_formats: [15, 9999]`, de `min_format` à `max_format`, comme l'exige le jeu. |
| Forge 1.7.2 ne démarre pas : `ConcurrentModificationException` dans launchwrapper. Forge 1.7.2 trie sa liste de « tweakers » pendant qu'elle est parcourue, ce que Java 8 refuse ; Java 7 l'acceptait. | Limite de Forge 1.7.2, sans solution dans Lithavo pour l'instant. Le mod n'est plus proposé pour la 1.7.2 : une instance 1.7.2 sans loader se lance sans Forge, donc sans cosmétiques. |

## Logo

Le logo est un « L » fait de trois blocs de pierre, vu en perspective isométrique : « lith » signifie pierre. Il a été dessiné pour Lithavo, sans image ni police extérieure. Il est décrit une seule fois, dans `src/shared/logo.ts`, et tout en découle :

- le logo de l'interface (barre latérale, « Paramètres › À propos », Menu Lithavo en jeu) ;
- l'icône du pack d'écran titre dans Minecraft, teintée de la couleur d'accent ;
- les images générées par `npm run icon` :
  - `build/icon.png` : icône de l'application, du raccourci et de l'installateur ;
  - `src/renderer/public/icon.png` : icône de la fenêtre et des notifications ;
  - `docs/logo.png` : bannière de ce document.

## Architecture

```
src/
  main/            Processus principal (Node) : moteur et intégrations
    core/          versions Mojang, téléchargeur, installation, Java, lancement, suivi du jeu
    loaders/       Fabric, Quilt, Forge, NeoForge (réimplémentation de l'installateur et des processeurs)
    content/       Modrinth, CurseForge, modpacks, sélections, profils, vérification et sécurité des mods,
                   mondes et sauvegardes, serveurs, import depuis d'autres launchers
    auth/          Microsoft (code d'appareil → XBL → XSTS → Minecraft), comptes, skins et capes
    menu/          écran titre (panorama procédural, logo, encodeur PNG, pack de ressources) et pont avec l'agent
    cosmetics.ts   textures des cosmétiques et configuration lue par le mod ; capes.ts, paint.ts : dessins
    friends.ts     liste d'amis, compte identifié ; presence.ts : serveur de la partie en cours ;
                   content/sharecode.ts : codes d'instance
    badge.ts       badge, tenue et émotes : échanges avec l'API Lithavo pendant les parties ; look.ts : ce qui est montré
    shop.ts        boutique : solde d'éclats (calculé depuis le journal des parties), achats
    overlay.ts     fenêtre « Menu Lithavo » affichée par-dessus le jeu ; hud.ts : compteur FPS
    discord.ts, notify.ts, shortcuts.ts, stats.ts, cleanup.ts, updater.ts
    i18n.ts        langue de l'interface côté processus principal
    api.ts         API exposée à l'interface (un seul canal IPC)
  preload/         Pont sécurisé (contextIsolation + sandbox)
  renderer/        Interface React (pages, composants, store zustand, thème CSS, Menu Lithavo, aperçu 3D)
  shared/          Types communs, géométrie des cosmétiques, émotes (images clés, calcul des postures), traductions (i18n.ts, i18n-en.ts)
agent/             Agent Java (Java 8+, sans dépendance) : bouton en jeu, raccourci, statistiques
companion-mod/     Mod Lithavo Companion, de la 1.7.10 à la 1.21.11 : cosmétiques, émotes, badge et disposition de l'écran titre
                   src/common/ : partie partagée par toutes les versions ; src/main/ : 1.14.4 et plus, avec des directives
                   « //#if MC >= … » ; src/gl/ : affichage avant la 1.15 ; legacy/ : Forge 1.7.10 à 1.12.2
companion-mod-26/  Même mod pour 26.1 et plus (un seul jar par loader)
resources/         lithavo-agent.jar, et companion/ : jars du mod par version, avec index.json ; embarqués dans l'application
scripts/           build (esbuild, agent, mod), icône, vérification des traductions, tests
lithavo.config.json réglages de distribution intégrés à la construction (ID d'application Microsoft, mises à jour, API du badge)
```

**Sécurité**

- Le rendu tourne avec `contextIsolation`, `sandbox` et une politique CSP stricte.
- Aucun module Node n'est accessible depuis l'interface.
- Les fichiers locaux sont servis par un protocole `lithavo://` limité au dossier de données.
- Les contenus HTML et Markdown distants sont assainis (DOMPurify).
- Les mises à jour du launcher sont vérifiées par empreinte SHA-512 avant installation.

**Performances**

- Les pages secondaires sont chargées à la demande.
- Les requêtes passent par un cache HTTP mémoire et disque, avec repli hors-ligne.
- Les tâches lourdes tournent en arrière-plan et sont annulables.
- La vérification des mods met ses résultats en cache : seuls les mods ajoutés ou modifiés sont relus.

## Mentions légales

Lithavo n'est ni affilié ni approuvé par Mojang Studios ou Microsoft. Minecraft est une marque de Mojang Synergies AB.

- Le jeu et Java sont téléchargés depuis les serveurs officiels de Mojang.
- Les mods proviennent des API officielles de Modrinth et de CurseForge et restent la propriété de leurs auteurs.
- Le panorama, le logo, les boutons et les cosmétiques de Lithavo sont originaux et générés par le code.
- Les licences des bibliothèques intégrées sont listées dans `dist/THIRD_PARTY_NOTICES.txt`. Ce fichier est inclus dans l'application.
- Le code du launcher est libre, sous licence GPL-3.0 (voir `LICENSE`). Le nom et le logo Lithavo n'en font pas partie (voir `MARQUE.md`). L'API, le site et le serveur de Lithavo ne sont pas dans ce dépôt et ne sont pas libres.
