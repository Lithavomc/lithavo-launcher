# API Lithavo : ce que le launcher attend d'un serveur

*English summary: the launcher is open source (GPL-3.0), the official Lithavo server is not. This page describes the
HTTP interface the launcher talks to, so that anyone can write and host their own compatible server. Set its address
in `lithavo.config.json` (`apiUrl`) before building. Without an API, every online Lithavo feature is simply turned off
and the rest of the launcher works normally.*

Le launcher est libre (GPL-3.0). Le serveur officiel de Lithavo (API, base de données, site, bot Discord, logiciel
d'administration) ne l'est pas et n'est pas publié. Cette page décrit l'interface que le launcher utilise, pour que
chacun puisse écrire et héberger **son propre serveur compatible**, dans le langage de son choix.

## Sans API

Laissez `apiUrl` vide dans `lithavo.config.json`. Tout ce qui ne dépend que du PC fonctionne : instances, mods,
Java, connexion Microsoft, écran titre, Menu Lithavo, cosmétiques et émotes (visibles par vous seul), boutique (les
éclats se gagnent et se dépensent sur le PC), statistiques. Sont désactivés : le badge et les tenues vus par les autres
joueurs, les amis, le partage d'instance par code, les partenaires, les rôles et les signalements. La bêta fermée ne
s'applique pas non plus : une version « -beta.N » construite sans API s'ouvre pour tout le monde.

## Configurer votre API

- `apiUrl` dans `lithavo.config.json`, par exemple `https://exemple.fr/api/index.php`. HTTPS obligatoire.
- En version de développement seulement, la variable d'environnement `LITHAVO_API_URL` la remplace sans reconstruire.
- L'action est ajoutée en paramètre : `<apiUrl>?a=<action>` (ou `&a=` si l'adresse contient déjà `?`).
- Les fichiers statiques (`direct/…`) sont cherchés **à côté** de l'adresse de l'API : avec
  `https://exemple.fr/api/index.php`, le launcher lit `https://exemple.fr/api/direct/partenaires.json`.

## Format des échanges

- Requête : `POST` avec un corps JSON (`Content-Type: application/json`). Seules `status`, `partners`, `update` et
  `download` acceptent `GET`.
- Réponse : JSON. Succès : `{"ok": true, …}`. Échec : `{"ok": false, "error": "<code>"}` avec un statut HTTP adapté.
- Le launcher affiche un message selon le code d'erreur. Codes reconnus, entre autres : `session_expired` (401 : le
  launcher se reconnecte et recommence), `challenge_expired`, `not_verified`, `mojang_unavailable`,
  `too_many_requests` (429), `no_access` (403), `exclusive_item`, `not_member`, `unknown_code`, `own_code`,
  `already_redeemed`, `too_many_codes`, `invalid_request`.
- Identifiants Minecraft : UUID en minuscules **sans tirets** (32 caractères hexadécimaux).

## Prouver l'identité d'un joueur (sans mot de passe ni jeton)

Le launcher ne transmet jamais le mot de passe ni le jeton Minecraft du joueur. Il utilise le mécanisme officiel de
Mojang, celui d'une connexion à un serveur Minecraft :

1. `begin` → le serveur crée un défi à usage unique : `{"ok": true, "serverId": "<40 caractères hexadécimaux>"}`.
   Gardez-le environ deux minutes.
2. Le launcher appelle lui-même `POST https://sessionserver.mojang.com/session/minecraft/join` avec ce `serverId`.
3. Il envoie ensuite `{"name": "<pseudo>", "serverId": "<défi>"}` à `verify` ou à `signin`. Votre serveur supprime le
   défi (il ne doit servir qu'une fois) puis demande à Mojang
   `GET https://sessionserver.mojang.com/session/minecraft/hasJoined?username=<pseudo>&serverId=<défi>`.
   Une réponse 200 donne l'UUID et le pseudo vérifiés. Sinon : `not_verified` (401) ; défi inconnu ou trop vieux :
   `challenge_expired` (410).

Deux sortes de jetons en sortent (64 caractères hexadécimaux, à ne stocker côté serveur que sous forme d'empreinte) :

- **jeton de partie** (`verify`) : badge et tenue pendant une partie, valable 24 h ;
- **jeton d'appareil** (`signin`) : amis, codes, rôles, partenaires, signalements, valable 90 jours sans usage.

## Actions

### Service

| Action | Corps envoyé | Réponse |
|---|---|---|
| `status` | (GET) | `{"ok": true, "service": "lithavo", "version": 4, "online": <joueurs en partie>, "emotes": <bool : fichier des émotes disponible>}` |

### Badge, tenue et émotes entre joueurs (jeton de partie)

| Action | Corps envoyé | Réponse |
|---|---|---|
| `begin` | `{}` | `{"serverId"}` |
| `verify` | `{"name", "serverId", "look"?}` | `{"token", "uuid", "name", "expires": <secondes Unix>, "every": <secondes entre deux ping>}` |
| `ping` | `{"token", "look"?}` | `{}` (le joueur est toujours en partie ; `look` remplace sa tenue) |
| `emote` | `{"token", "emote": "<id>" ou "" pour arrêter, "loop": <bool>}` | `{}` |
| `leave` | `{"token"}` | `{}` (efface le joueur et son émote) |
| `who` | `{"prefixes": ["<5 premiers caractères d'UUID>", …], "looks": <bool>}` (300 au plus) | voir ci-dessous |

Réponse de `who` : `{"players": [<UUID en partie>], "roles": {"<uuid>": "a"|"p"|"b"}, "every": 60}` et, si `looks`
est vrai, `"looks": {"<uuid>": "<tenue>"}` et `"emotes": {"file": "direct/emotes.json", "every": <ms>}`. Le jeu ne
demande que des préfixes d'UUID : le serveur n'apprend pas exactement qui le joueur croise.

`a`, `p` et `b` désignent les rôles administrateur, partenaire et bêta-testeur (couleur du badge).

**Tenue (`look`)** : jusqu'à 7 emplacements séparés par `;`, chacun `emplacement=objet,couleur[,couleur2]` :
emplacements `cape`, `wings`, `halo`, `hat`, `companion`, `back`, `face` ; objet `[a-z0-9-]{0,32}` (identifiants de
`src/shared/cosmetics.ts`) ; couleurs hexadécimales sur 6 caractères ; 400 caractères au plus. Exemple :
`cape=aurore,3a7bd5;halo=soleil,ffd700`. Un serveur peut retirer les objets réservés à un rôle.

**Fichier `direct/emotes.json`** : `{"emotes": [["<20 premiers caractères du SHA-256 de l'UUID>", "<émote>", <1 si en boucle>, <début en ms Unix>], …]}`.
Le jeu le relit toutes les `every` millisecondes pendant qu'un joueur Lithavo est visible.

### Compte de l'appareil (jeton d'appareil)

| Action | Corps envoyé | Réponse |
|---|---|---|
| `signin` | `{"name", "serverId"}` (après `begin` et `join`) | `{"token", "uuid", "name"}` |
| `me` | `{"token"}` | `{"role": "admin"|"partner"|"beta"|"", "partner": "<slug de sa fiche>"|"", "redeemed": <bool>}` |

`me` sert aussi à la bêta fermée : une version bêta construite avec une API ne s'ouvre que si `role` n'est pas vide.

### Amis (facultatif pour le joueur)

| Action | Corps envoyé | Réponse |
|---|---|---|
| `friends` | `{"token", "state": ""|"online"|"playing", "game"?, "server"?, "since"?, "join"?: true}` | `{"member": <bool>, "every": 60, "friends": [...], "received": [...], "sent": [...]}` |
| `friend` | `{"token", "do": "add"|"accept"|"refuse"|"remove", "uuid", "name"}` | même forme que `friends` |
| `forget` | `{"token"}` | `{}` (efface tout ce qui concerne le joueur) |

`friends` est le signe de vie du launcher (toutes les `every` secondes). `join: true` inscrit le joueur ; sans
inscription, la réponse est `{"member": false}`. Chaque ami : `{"uuid", "name", "state", "game", "server", "since"}`.
Chaque demande reçue ou envoyée : `{"uuid", "name"}`. Code `not_member` (409) si le joueur n'est pas inscrit.

### Partager une instance par code

| Action | Corps envoyé | Réponse |
|---|---|---|
| `share` | `{"token", "title", "game", "loader", "loaderVersion", "pack"?, "files"}` | `{"code": "<8 caractères>", "expires"}` |
| `codes` | `{"token", "remove"?: "<code>"}` | `{"codes": [{"code", "title", "expires"}]}` |
| `code` | `{"code"}` | `{"title", "author", "created", "instance": {"game", "loader", "loaderVersion", "pack"?, "files"}}` |

`loader` : `vanilla`, `fabric`, `quilt`, `forge` ou `neoforge`. `pack` : `{"project", "version"}` (modpack Modrinth).
`files` : `[["mods/<fichier>.jar", "<SHA-1>"], …]` (dossiers `mods`, `resourcepacks`, `shaderpacks`). Aucun fichier
n'est envoyé : le launcher retrouve chaque fichier sur Modrinth par son empreinte. Codes : alphabet
`23456789ABCDEFGHJKLMNPQRSTUVWXYZ`, valables 30 jours.

### Partenaires et rôles

| Action | Corps envoyé | Réponse |
|---|---|---|
| `partners` | (GET) | `{"partners": [fiche, …], "bonus": <éclats>}` (aussi servi en statique : `direct/partenaires.json`, lu en premier) |
| `visit` | `{"slug", "via": "game"|"lithavo"}` | `{}` (compteur anonyme, au plus une fois par jour et par partenaire) |
| `redeem` | `{"token", "code"}` | `{"bonus", "partner": "<nom>"}` ; le launcher ajoute lui-même le bonus à son solde |
| `partner` | `{"token", "do"?: "save"|"cancel", "sheet"?, "logo"?, "banner"?}` | fiche du partenaire, brouillon et compteurs |

Fiche publique : `{"slug", "code", "logo": "direct/partenaires/<slug>-<10 hex>.png"|"", "banner": "direct/partenaires/<slug>-banniere-<10 hex>.jpg"|"", "name", "address", "description", "website", "version", "links": [{"kind", "url"}], "game": {"version", "loader", "project"?}}`.
`kind` : `site`, `discord`, `youtube`, etc. `logo` et `banner` envoyés par `partner` sont des images encodées en base64.
Réponse de `partner` : `{"slug", "code", "active", "published", "bonus", "sheet", "logo", "banner", "draft", "draftAt", "note", "stats", "site"}`.
Réservée aux rôles `partner` et `admin` (`no_access` sinon).

### Signalements (comptes qui ont un rôle)

| Action | Corps envoyé | Réponse |
|---|---|---|
| `report` | `{"token", "text": "<5 à 4000 caractères>", "log": "<journal relu par le joueur>", "version"}` | `{}` |
| `reports` | `{"token"}` | `{"reports": [{"id", "created", "excerpt", "status": 0|1|2|3, "statusAt"}]}` |

### Mises à jour de la bêta

Le flux public des mises à jour est un fichier statique : `latest.yml` (format electron-builder : `version`, `path`,
`sha512`, `releaseDate`) à l'adresse `updateUrl` de `lithavo.config.json`. Pour une bêta réservée à certains comptes,
le launcher demande `GET <apiUrl>?a=update&f=beta.yml` puis `…&f=<installateur>`, avec le jeton d'appareil dans
l'en-tête `X-Lithavo-Token`. Le serveur renvoie le fichier si le compte a un rôle (sinon `session_expired` ou
`no_access`).

## Ce que votre serveur doit garantir

- Ne jamais demander ni recevoir de mot de passe Microsoft ou de jeton Minecraft : l'identité passe uniquement par
  `join` / `hasJoined`.
- HTTPS, une limite d'appels par adresse (`too_many_requests`, en-tête `Retry-After`), et des jetons stockés sous forme
  d'empreinte.
- Une politique de confidentialité qui décrit ce que vous gardez, et pendant combien de temps. Celle du service
  officiel : <https://lithavomc.fr/confidentialite>.
- Votre propre nom : un launcher modifié ou un serveur compatible ne doit pas se présenter comme Lithavo (voir
  `MARQUE.md`).
