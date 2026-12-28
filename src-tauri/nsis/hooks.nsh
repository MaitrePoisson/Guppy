; Copyright (c) 2026 Maître Poisson.
; All rights reserved except under the conditions of the LICENSE file.
!define ELECTRON_GUID "8ed09cb1-e3aa-5a24-9df2-28e89597667a"
!define ELECTRON_APPKEY "Software\${ELECTRON_GUID}"
!define ELECTRON_UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ELECTRON_GUID}"

InstallDirRegKey HKCU "${ELECTRON_APPKEY}" "InstallLocation"

!macro NSIS_HOOK_PREINSTALL
  Push $0
  Push $1
  ReadRegStr $0 HKCU "${ELECTRON_APPKEY}" "InstallLocation"
  ${If} $0 != ""
  ${AndIf} ${FileExists} "$0\Uninstall Guppy.exe"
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

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegKey HKCU "Software\${MANUFACTURER}\${PRODUCTNAME}"
    DeleteRegKey /ifempty HKCU "Software\${MANUFACTURER}"
  ${EndIf}
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    SetShellVarContext current
    RmDir /r "$APPDATA\Guppy"
    RmDir /r "$LOCALAPPDATA\guppy-updater"
  ${EndIf}
!macroend
