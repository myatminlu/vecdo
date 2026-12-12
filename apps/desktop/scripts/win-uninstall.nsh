; What the uninstaller of Vecdo on Windows does besides what electron-builder does (`nsis.include` in scripts/win.mjs).
;
; The one-click uninstaller has no pages: once the user has said yes, its window just goes, and the user cannot tell
; whether it worked. So when the user removes Vecdo, it says so at the end, and where Vecdo's own data stays, which it
; never deletes. Not when it runs without questions (/S), like from a script, nor for an update: electron-updater runs
; the uninstaller of the old version with /S --updated. Its own check of `/S`, as the one-click uninstaller makes itself
; silent also when the user started it.

!macro customUnInstall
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
    ; Without /SD: the one-click uninstaller is silent by now, and a message box with /SD would not show.
    ${If} ${FileExists} "$2\*.*"
      MessageBox MB_OK|MB_ICONINFORMATION "Vecdo was uninstalled.$\r$\n$\r$\nYour project folders were not touched. Vecdo's own data, your tasks, chats and settings, stays in $2. Delete that folder yourself if you no longer want it."
    ${Else}
      MessageBox MB_OK|MB_ICONINFORMATION "Vecdo was uninstalled.$\r$\n$\r$\nYour project folders were not touched."
    ${EndIf}
  ${EndIf}
  Pop $2
  Pop $1
  Pop $0
!macroend
