; Replaces an installation made by the Electron installer (same app id): same folder, one uninstall entry.
!define ELECTRON_GUID "8ed09cb1-e3aa-5a24-9df2-28e89597667a"
!define ELECTRON_APPKEY "Software\${ELECTRON_GUID}"
!define ELECTRON_UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ELECTRON_GUID}"

; Start from the Electron install folder (an explicit /D= still wins); read at startup, before the template's .onInit.
InstallDirRegKey HKCU "${ELECTRON_APPKEY}" "InstallLocation"

!macro NSIS_HOOK_PREINSTALL
  Push $0
  Push $1
  ReadRegStr $0 HKCU "${ELECTRON_APPKEY}" "InstallLocation"
  ${If} $0 != ""
  ${AndIf} ${FileExists} "$0\Uninstall Guppy.exe"
    ; /KEEP_APP_DATA keeps %APPDATA%\Guppy (migrated by the first launch); _?= runs it in place and waits.
    ExecWait '"$0\Uninstall Guppy.exe" /S /KEEP_APP_DATA /currentuser _?=$0' $1
    Delete "$0\Uninstall Guppy.exe"
  ${EndIf}
  DeleteRegKey HKCU "${ELECTRON_UNINSTKEY}"
  DeleteRegKey HKCU "${ELECTRON_APPKEY}"
  CreateDirectory "$INSTDIR"
  SetOutPath "$INSTDIR"
  Pop $1
  Pop $0
!macroend

; electron-updater's "Restart to update" runs the installer with `/S --updated --force-run`: start the new app, as it does after its own installer.
!macro NSIS_HOOK_POSTINSTALL
  Push $0
  Push $1
  ${GetParameters} $0
  ${GetOptions} $0 "--force-run" $1
  ${IfNot} ${Errors}
    nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe" ""
  ${EndIf}
  Pop $1
  Pop $0
!macroend
