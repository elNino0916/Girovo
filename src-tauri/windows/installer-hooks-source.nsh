; A source build's hooks into Tauri's NSIS installer (docs/source-builds.md).
; Girovo's own (installer-hooks.nsh) take over from the Electron app and know
; Girovo's folders; a source build touches neither. At its uninstall its start
; with Windows goes, and with "delete the app's data" ticked its own data.

!define SOURCE_RUN_NAME "local.eigenerbuild.fints"

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${SOURCE_RUN_NAME}"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    SetShellVarContext current
    RmDir /r "$APPDATA\Eigener Build"
  ${EndIf}
!macroend
