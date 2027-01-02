; What the uninstaller of Vecdo on Windows does besides what electron-builder does. win-install.nsh, which has what the
; installer does, includes it.
;
; The one-click uninstaller has no pages: once the user has said yes, its window just goes, and the user cannot tell
; whether it worked. So when the user removes Vecdo, it says so at the end, and where Vecdo's own data stays, which it
; never deletes. Not when it runs without questions (/S), like from a script, nor for an update: electron-updater runs
; the uninstaller of the old version with /S --updated. Its own check of `/S`, as the one-click uninstaller makes itself
; silent also when the user started it.

; Before the installer or the uninstaller changes files, electron-builder ends all that runs from the folder of Vecdo,
; the engine too, when Windows PowerShell can list processes; else it ends only Vecdo.exe by its name, and the engine
; runs on and keeps its files. A PowerShell 7 that started it, like a terminal of it, leaves PSModulePath pointing at its
; own modules, which Windows PowerShell cannot load: then it has no Get-ExecutionPolicy, and electron-builder takes it for
; missing (the uninstall in windows-setup on 2026-12-12). So this is electron-builder's own check, after taking
; PSModulePath out of the environment, so that each Windows PowerShell it starts takes its own modules.
!macro customCheckAppRunning
  !ifndef BUILD_UNINSTALLER
    !insertmacro vecdoGetReady
  !endif
  System::Call 'kernel32::SetEnvironmentVariableW(w "PSModulePath", p 0)'
  !insertmacro IS_POWERSHELL_AVAILABLE
  !ifndef BUILD_UNINSTALLER
    !insertmacro vecdoAskToClose
  !endif
  !insertmacro _CHECK_APP_RUNNING
!macroend
; What electron-builder's check needs, which it includes only without customCheckAppRunning.
!include "getProcessInfo.nsh"
Var pid

!macro customUnInstall
  ; What starts Vecdo with Windows, when the user turned that on (start-at-login.ts), and what the Task Manager keeps of it.
  ; Not for an update, after which it goes on as before.
  ${IfNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Vecdo"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Vecdo"
  ${EndIf}
  Push $0
  Push $1
  Push $2
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/S" $1
  ${If} ${Errors}
  ${AndIfNot} ${isUpdated}
    ; The files go now, as electron-builder removes them only after this, so that the message comes when they are gone.
    SetOutPath $TEMP
    RMDir /r $INSTDIR
    ; Where the engine keeps its data: VECDO_HOME, else the folder vecdo in the home folder (apps/engine/src/data-dir.ts).
    ReadEnvStr $2 VECDO_HOME
    ${If} $2 == ""
      StrCpy $2 "$PROFILE\vecdo"
    ${EndIf}
    ; Without /SD: the one-click uninstaller is silent by now, and a message box with /SD would not show. It says no more
    ; than what happened: when something still uses the folder, like a terminal open in it, the folder stays, and it says so.
    ${If} ${FileExists} "$INSTDIR\*.*"
      ${If} ${FileExists} "$2\*.*"
        MessageBox MB_OK|MB_ICONINFORMATION "Vecdo was uninstalled, but some of its files in $INSTDIR were still in use and stay there. Close what uses them, like a terminal open in that folder, then delete the folder yourself.$\r$\n$\r$\nYour project folders and your data in $2 were not touched."
      ${Else}
        MessageBox MB_OK|MB_ICONINFORMATION "Vecdo was uninstalled, but some of its files in $INSTDIR were still in use and stay there. Close what uses them, like a terminal open in that folder, then delete the folder yourself.$\r$\n$\r$\nYour project folders were not touched."
      ${EndIf}
    ${ElseIf} ${FileExists} "$2\*.*"
      MessageBox MB_OK|MB_ICONINFORMATION "Vecdo was uninstalled.$\r$\n$\r$\nYour project folders were not touched. Vecdo's own data, your tasks, chats and settings, stays in $2. Delete that folder yourself if you no longer want it."
    ${Else}
      MessageBox MB_OK|MB_ICONINFORMATION "Vecdo was uninstalled.$\r$\n$\r$\nYour project folders were not touched."
    ${EndIf}
  ${EndIf}
  Pop $2
  Pop $1
  Pop $0
!macroend
