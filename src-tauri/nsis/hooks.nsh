; Copyright (c) 2026 Maitre Poisson.
; All rights reserved except under the conditions of the LICENSE file.
!define ELECTRON_GUID "8ed09cb1-e3aa-5a24-9df2-28e89597667a"
!define ELECTRON_APPKEY "Software\${ELECTRON_GUID}"
!define ELECTRON_UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ELECTRON_GUID}"

InstallDirRegKey HKCU "${ELECTRON_APPKEY}" "InstallLocation"

!define BROWSER_KEY "Software\Clients\StartMenuInternet\Guppy"
!define LINK_KEY "Software\Classes\GuppyURL"
!define OLD_OWNER_KEY "Software\Ma${U+00EE}tre Poisson"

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
  ReadRegStr $0 HKCU "${OLD_OWNER_KEY}\Guppy" ""
  ${If} $0 != ""
  ${AndIf} $INSTDIR == "$LOCALAPPDATA\Guppy"
  ${AndIf} ${FileExists} "$0\uninstall.exe"
    StrCpy $INSTDIR $0
  ${EndIf}
  DeleteRegKey HKCU "${OLD_OWNER_KEY}\Guppy"
  DeleteRegKey /ifempty HKCU "${OLD_OWNER_KEY}"
  CreateDirectory "$INSTDIR"
  SetOutPath "$INSTDIR"
  Pop $1
  Pop $0
!macroend

!macro NSIS_HOOK_POSTINSTALL
  Push $0
  Push $1
  WriteRegStr HKCU "${LINK_KEY}" "" "Guppy link"
  WriteRegStr HKCU "${LINK_KEY}" "URL Protocol" ""
  WriteRegStr HKCU "${LINK_KEY}\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr HKCU "${LINK_KEY}\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  WriteRegStr HKCU "${BROWSER_KEY}" "" "Guppy"
  WriteRegStr HKCU "${BROWSER_KEY}\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr HKCU "${BROWSER_KEY}\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe"'
  WriteRegStr HKCU "${BROWSER_KEY}\Capabilities" "ApplicationName" "Guppy"
  WriteRegStr HKCU "${BROWSER_KEY}\Capabilities" "ApplicationDescription" "Guppy web browser"
  WriteRegStr HKCU "${BROWSER_KEY}\Capabilities" "ApplicationIcon" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr HKCU "${BROWSER_KEY}\Capabilities\StartMenu" "StartMenuInternet" "Guppy"
  WriteRegStr HKCU "${BROWSER_KEY}\Capabilities\URLAssociations" "http" "GuppyURL"
  WriteRegStr HKCU "${BROWSER_KEY}\Capabilities\URLAssociations" "https" "GuppyURL"
  WriteRegStr HKCU "Software\RegisteredApplications" "Guppy" "${BROWSER_KEY}\Capabilities"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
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
    DeleteRegValue HKCU "Software\RegisteredApplications" "Guppy"
    DeleteRegKey HKCU "${BROWSER_KEY}"
    DeleteRegKey HKCU "${LINK_KEY}"
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${EndIf}
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    SetShellVarContext current
    RmDir /r "$APPDATA\Guppy"
    RmDir /r "$LOCALAPPDATA\guppy-updater"
  ${EndIf}
!macroend
