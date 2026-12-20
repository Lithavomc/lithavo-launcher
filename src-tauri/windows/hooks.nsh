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
