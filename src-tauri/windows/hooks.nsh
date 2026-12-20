; Crochets de l'installateur Lithavo (modèle NSIS de Tauri).
;
; Remplacement de la version Electron (1.0.0-beta.2 et antérieures, installateur electron-builder) : son
; désinstalleur est lancé en mode « mise à jour », exactement comme le faisait electron-builder d'une version à
; l'autre : /KEEP_APP_DATA et --updated gardent les données (%APPDATA%\LithavoLauncher n'est de toute façon jamais
; touché), --keep-shortcuts garde les raccourcis et les épingles de la barre des tâches. Le bureau et le menu
; Démarrer reçoivent ensuite les raccourcis de cette version (mêmes noms) ; les autres raccourcis qui menaient à
; l'ancien programme sont redirigés par le launcher à son premier démarrage.

; identifiant d'installation d'electron-builder pour l'appId com.lithavo.launcher (UUID v5)
!define LITHAVO_ELECTRON_GUID "f6423dee-92c9-50b6-8a3d-96abd4203a2a"
!define LITHAVO_ELECTRON_UNINSTALLER "Uninstall Lithavo Launcher.exe"

!macro NSIS_HOOK_PREINSTALL
  ReadRegStr $R8 HKCU "Software\${LITHAVO_ELECTRON_GUID}" "InstallLocation"
  ${If} $R8 != ""
  ${AndIf} $R8 != $INSTDIR
  ${AndIf} ${FileExists} "$R8\${LITHAVO_ELECTRON_UNINSTALLER}"
    DetailPrint "Lithavo Launcher (version Electron) : remplacement"
    InitPluginsDir
    CopyFiles /SILENT "$R8\${LITHAVO_ELECTRON_UNINSTALLER}" "$PLUGINSDIR\lithavo-electron-uninstall.exe"
    ClearErrors
    ExecWait '"$PLUGINSDIR\lithavo-electron-uninstall.exe" /S /KEEP_APP_DATA /currentuser --keep-shortcuts --updated _?=$R8' $R9
    ${If} ${Errors}
      DetailPrint "Ancienne version : desinstallation impossible, elle reste en place"
    ${Else}
      ; le desinstalleur lance avec _?= ne se supprime pas lui-meme
      Delete "$R8\${LITHAVO_ELECTRON_UNINSTALLER}"
      RMDir "$R8"
    ${EndIf}
  ${EndIf}

  ; Installation « pour tous les utilisateurs » (Program Files, clé HKLM en vue 64 bits comme electron-builder) : son
  ; désinstalleur demande lui-même les droits d'administrateur (fenêtre de Windows). Lancé depuis son dossier, sans
  ; _?=, il se recopie dans %TEMP% pour pouvoir supprimer tout le dossier ; ExecWait rend donc la main avant la fin,
  ; sans conflit : cette version s'installe ailleurs (%LOCALAPPDATA%) et n'écrit que dans HKCU. Sans
  ; --keep-shortcuts : ses raccourcis communs (menu Démarrer de tous les utilisateurs, Bureau public) mèneraient à un
  ; programme supprimé ; ceux de l'utilisateur sont recréés juste après, ses épingles redirigées au démarrage.
  ; --garder-tous-utilisateurs saute cette étape (essai de l'installateur sur un PC dont cette installation doit rester).
  ${GetParameters} $R7
  ClearErrors
  ${GetOptions} $R7 "--garder-tous-utilisateurs" $R6
  ${If} ${Errors}
    SetRegView 64
    ReadRegStr $R8 HKLM "Software\${LITHAVO_ELECTRON_GUID}" "InstallLocation"
    SetRegView default
    ${If} $R8 != ""
    ${AndIf} ${FileExists} "$R8\${LITHAVO_ELECTRON_UNINSTALLER}"
      DetailPrint "Lithavo Launcher (version Electron, tous les utilisateurs) : remplacement"
      ClearErrors
      ExecWait '"$R8\${LITHAVO_ELECTRON_UNINSTALLER}" /allusers /S --updated' $R9
      ${If} ${Errors}
        DetailPrint "Ancienne version : desinstallation impossible, elle reste en place"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; electron-updater (ancienne version) lance l'installateur avec --force-run : relance du launcher en mode
  ; silencieux (en mode normal, la case « Lancer » de la dernière page s'en charge)
  ${If} ${Silent}
    ${GetParameters} $R7
    ClearErrors
    ${GetOptions} $R7 "--force-run" $R6
    ${IfNot} ${Errors}
      nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe" ""
    ${EndIf}
  ${EndIf}
!macroend

; Page « Confidentialité », entre l'installation et la dernière page (exigence de SignPath Foundation : montrer
; pendant l'installation ce qui est envoyé à des services que l'utilisateur n'a pas choisis, avec de quoi le couper).
; Rien n'est envoyé avant : le launcher ne démarre qu'à la dernière page. Les cases reprennent les réglages actuels
; (réinstallation) ; le choix est laissé dans le registre (HKCU, clé de l'application, valeur ChoixConfidentialite)
; et appliqué aux réglages par le launcher à son démarrage suivant (settings::apply_installer_choice). Page sautée en
; mode passif (mises à jour) et silencieux : les réglages restent tels quels.
!include nsDialogs.nsh
!include LogicLib.nsh
; dossier qui contient LithavoLauncher (redéfini seulement par l'installateur d'essai de cette page)
!ifndef LITHAVO_SETTINGS_PARENT
  !define LITHAVO_SETTINGS_PARENT "$APPDATA"
!endif

!macro NSIS_HOOK_PREFINISHPAGE
  Page custom LithavoPrivacyShow LithavoPrivacyLeave

  Var LithavoBadgeBox
  Var LithavoDiscordBox
  Var LithavoFile
  Var LithavoLine
  Var LithavoPos
  Var LithavoHandle
  Var LithavoBadge
  Var LithavoDiscord

  Function LithavoPrivacyShow
    ${IfThen} $PassiveMode = 1 ${|} Abort ${|}
    ; réglages actuels : une option déjà coupée dans le launcher reste décochée
    StrCpy $LithavoBadge ${BST_CHECKED}
    StrCpy $LithavoDiscord ${BST_CHECKED}
    StrCpy $LithavoFile "${LITHAVO_SETTINGS_PARENT}\LithavoLauncher\settings.json"
    ${IfNot} ${FileExists} $LithavoFile
      StrCpy $LithavoFile "${LITHAVO_SETTINGS_PARENT}\StrataLauncher\settings.json"
    ${EndIf}
    ClearErrors
    FileOpen $LithavoHandle $LithavoFile r
    ${IfNot} ${Errors}
      ${Do}
        ClearErrors
        FileRead $LithavoHandle $LithavoLine
        ${If} ${Errors}
          ${Break}
        ${EndIf}
        ${StrLoc} $LithavoPos $LithavoLine '"badge": false' ">"
        ${If} $LithavoPos != ""
          StrCpy $LithavoBadge ${BST_UNCHECKED}
        ${EndIf}
        ${StrLoc} $LithavoPos $LithavoLine '"discordRpc": false' ">"
        ${If} $LithavoPos != ""
          StrCpy $LithavoDiscord ${BST_UNCHECKED}
        ${EndIf}
      ${Loop}
      FileClose $LithavoHandle
    ${EndIf}

    ${If} $LANGUAGE = 1036
      !insertmacro MUI_HEADER_TEXT "Confidentialité" "Ce que Lithavo envoie sur Internet, et ce que vous pouvez couper."
    ${Else}
      !insertmacro MUI_HEADER_TEXT "Privacy" "What Lithavo sends over the Internet, and what you can turn off."
    ${EndIf}
    nsDialogs::Create 1018
    Pop $LithavoLine
    ${If} $LithavoLine == error
      Abort
    ${EndIf}

    ${If} $LANGUAGE = 1036
      ${NSD_CreateLabel} 0 0 100% 44u "Pour fonctionner, Lithavo contacte notamment Microsoft et Mojang (votre compte et le jeu), les sites des mods et des loaders (Modrinth, CurseForge, Fabric, Forge…) et lithavomc.fr (mises à jour). Les deux options ci-dessous envoient en plus des données vous concernant. Vous pourrez les changer à tout moment dans les Réglages du launcher."
    ${Else}
      ${NSD_CreateLabel} 0 0 100% 44u "To work, Lithavo contacts Microsoft and Mojang (your account and the game), mod and loader sites (Modrinth, CurseForge, Fabric, Forge…) and lithavomc.fr (updates). The two options below also send data about you. You can change them at any time in the launcher's Settings."
    ${EndIf}
    Pop $LithavoLine

    ${If} $LANGUAGE = 1036
      ${NSD_CreateCheckbox} 0 50u 100% 28u "Badge Lithavo : envoyer mon pseudo Minecraft, ma tenue et ma présence en partie au serveur de Lithavo, pour les montrer aux autres joueurs Lithavo"
    ${Else}
      ${NSD_CreateCheckbox} 0 50u 100% 28u "Lithavo badge: send my Minecraft name, my outfit and when I'm playing to the Lithavo server, to show them to other Lithavo players"
    ${EndIf}
    Pop $LithavoBadgeBox
    ${NSD_AddStyle} $LithavoBadgeBox 0x00002000 ; BS_MULTILINE
    ${NSD_SetState} $LithavoBadgeBox $LithavoBadge

    ${If} $LANGUAGE = 1036
      ${NSD_CreateCheckbox} 0 84u 100% 20u "Statut Discord : montrer le jeu en cours sur mon profil Discord"
    ${Else}
      ${NSD_CreateCheckbox} 0 84u 100% 20u "Discord status: show the game I'm playing on my Discord profile"
    ${EndIf}
    Pop $LithavoDiscordBox
    ${NSD_AddStyle} $LithavoDiscordBox 0x00002000 ; BS_MULTILINE
    ${NSD_SetState} $LithavoDiscordBox $LithavoDiscord

    ${If} $LANGUAGE = 1036
      ${NSD_CreateLink} 0 116u 100% 12u "Lire la politique de confidentialité"
    ${Else}
      ${NSD_CreateLink} 0 116u 100% 12u "Read the privacy policy"
    ${EndIf}
    Pop $LithavoLine
    ${NSD_OnClick} $LithavoLine LithavoPrivacyOpen

    nsDialogs::Show
  FunctionEnd

  Function LithavoPrivacyOpen
    Pop $LithavoLine
    ${If} $LANGUAGE = 1036
      ExecShell "open" "https://lithavomc.fr/confidentialite"
    ${Else}
      ExecShell "open" "https://lithavomc.fr/en/confidentialite"
    ${EndIf}
  FunctionEnd

  Function LithavoPrivacyLeave
    ${NSD_GetState} $LithavoBadgeBox $LithavoBadge
    ${NSD_GetState} $LithavoDiscordBox $LithavoDiscord
    ${If} $LithavoBadge == ${BST_CHECKED}
      StrCpy $LithavoLine "badge=1"
    ${Else}
      StrCpy $LithavoLine "badge=0"
    ${EndIf}
    ${If} $LithavoDiscord == ${BST_CHECKED}
      StrCpy $LithavoLine "$LithavoLine;discordRpc=1"
    ${Else}
      StrCpy $LithavoLine "$LithavoLine;discordRpc=0"
    ${EndIf}
    WriteRegStr HKCU "${MANUPRODUCTKEY}" "ChoixConfidentialite" $LithavoLine
  FunctionEnd
!macroend
