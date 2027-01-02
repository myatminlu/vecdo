; What the installer of Vecdo on Windows does besides what electron-builder does (`nsis.include` in scripts/win.mjs).
;
; The one-click installer of electron-builder shows a small bar, and when it is done its window just goes, while the
; first start of Vecdo can take long: nobody could tell whether it had worked (the owner on 2026-12-26). So one window
; stays from the start to the end: it shows that it works, says that Vecdo is installed, with "Open Vecdo" chosen, and
; after Finish that Vecdo opens, until its window is there. When something is wrong, it says what, and what to do.
;
; All of this is only for a user who opens the installer. electron-updater runs the same installer for an update, with
; `--updated /S --force-run`: that one shows no page and asks nothing, as before. So everything here stands behind
; `${IfNot} ${Silent}`. It stays the one-click installer, and not the assisted one of electron-builder, because that
; one has another uninstaller and a way to an administrator, also when it is silent.

!include "${__FILEDIR__}\win-uninstall.nsh"

!ifndef BUILD_UNINSTALLER
!include "LogicLib.nsh"
!include "WinMessages.nsh"
!include "FileFunc.nsh"
!include "nsDialogs.nsh"

; Where the last page is: "installed", "incomplete" when files are missing, "opening" after Finish, "opened".
Var vecdoState
Var vecdoLine
Var vecdoWaited
Var vecdoTitle
Var vecdoText
Var vecdoOpen
Var vecdoBar
Var vecdoButton

; The page that shows that it works, which electron-builder adds as the first one.
!define MUI_PAGE_HEADER_TEXT "Installing Vecdo"
!define MUI_PAGE_HEADER_SUBTEXT "This can take a minute or two. This window says when it is done."
!define MUI_PAGE_CUSTOMFUNCTION_SHOW vecdoInstalling

!macro vecdoHide ID
  GetDlgItem $0 $HWNDPARENT ${ID}
  ShowWindow $0 ${SW_HIDE}
!macroend

; The line above the bar.
!macro vecdoSay TEXT
  SendMessage $vecdoLine ${WM_SETTEXT} 0 "STR:${TEXT}"
!macroend

; Puts a control of ours, in $7, where one of NSIS is. That one is still changed by NSIS and its functions, but unseen.
!macro vecdoInPlaceOf ID CLASS STYLE
  FindWindow $0 "#32770" "" $HWNDPARENT
  GetDlgItem $1 $0 ${ID}
  System::Call '*(i, i, i, i) p .r2'
  System::Call 'user32::GetWindowRect(p r1, p r2)'
  System::Call 'user32::MapWindowPoints(p 0, p r0, p r2, i 2)'
  System::Call '*$2(i .r3, i .r4, i .r5, i .r6)'
  System::Free $2
  IntOp $5 $5 - $3
  IntOp $6 $6 - $4
  System::Call 'user32::CreateWindowExW(i 0, w "${CLASS}", p 0, i ${STYLE}, i r3, i r4, i r5, i r6, p r0, p 0, p 0, p 0) p .r7'
  SendMessage $1 ${WM_GETFONT} 0 0 $2
  SendMessage $7 ${WM_SETFONT} $2 1
  ShowWindow $1 ${SW_HIDE}
!macroend

; Takes a file that is there off the size in $0 and the number of files in $1.
!macro vecdoWithout FILE
  ${If} ${FileExists} "${FILE}"
    StrCpy $2 0
    FileOpen $3 "${FILE}" r
    FileSeek $3 0 END $2
    FileClose $3
    IntOp $2 $2 / 1024
    IntOp $0 $0 - $2
    IntOp $1 $1 - 1
  ${EndIf}
!macroend

; In customCheckAppRunning (win-uninstall.nsh), the first thing after electron-builder put its small banner over the
; window: the banner goes, and the window with the bar comes back.
!macro vecdoGetReady
  ${IfNot} ${Silent}
    SpiderBanner::Destroy
    !insertmacro vecdoSay "Getting ready..."
  ${EndIf}
!macroend

; There too, before electron-builder's own check, which only says that Vecdo is running: what that means and what to do.
; What still runs after it, electron-builder tells itself, with Retry.
!macro vecdoAskToClose
  ${IfNot} ${Silent}
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" $R0
      ${If} $R0 == 0
        MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "Vecdo is still open. When its window is closed, it runs on in the notification area, next to the clock.$\r$\n$\r$\nOK closes Vecdo and installs. Tasks that are running stop, and you can continue them when Vecdo is open again. Your projects and your data stay as they are.$\r$\n$\r$\nCancel changes nothing." IDOK vecdoCloseIt
        SetErrorLevel 1
        Quit
        vecdoCloseIt:
        !insertmacro vecdoSay "Closing Vecdo..."
        !insertmacro KILL_PROCESS "${APP_EXECUTABLE_FILENAME}" 1
        Sleep 1000
      ${EndIf}
    ${EndIf}
    !insertmacro vecdoSay "Installing Vecdo..."
  ${EndIf}
!macroend

; Before electron-builder's own check, which ends a second installer without a word when the first one has no window,
; like the one of an update.
!macro preInit
  ${IfNot} ${Silent}
    Call vecdoOnlyOne
  ${EndIf}
!macroend

!macro customInit
  ${IfNot} ${Silent}
    Call vecdoRoom
  ${EndIf}
!macroend

; The end of electron-builder's section. From here it would start Vecdo and quit: for a user it goes on to the last page.
!macro customInstall
  ${IfNot} ${Silent}
    Call vecdoInstalled
    SetAutoClose true
    Return
  ${EndIf}
!macroend

; Its place is after electron-builder's page and before its functions, so that the page is the last one, and what
; electron-builder defines is known here.
!macro customHeader
  Page custom vecdoEnd vecdoEndLeave

  Function vecdoOnlyOne
    System::Call 'kernel32::OpenMutexW(i 0x100000, i 0, w "${APP_GUID}") p .r0'
    ${If} $0 = 0
      Return
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r0)'
    StrLen $3 "$(^SetupCaption)"
    StrCpy $1 0
    ${Do}
      FindWindow $1 "#32770" "" "" $1
      ${If} $1 = 0
        MessageBox MB_OK|MB_ICONINFORMATION "Vecdo is being installed or updated right now. That takes a minute or two, and then Vecdo opens by itself.$\r$\n$\r$\nIf it does not open, start this installer again."
        Quit
      ${EndIf}
      System::Call 'user32::GetWindowTextW(p r1, w .r2, i ${NSIS_MAX_STRLEN})'
      StrCpy $2 $2 $3
      System::Call 'user32::IsWindowVisible(p r1) i .r4'
      ${If} $2 == "$(^SetupCaption)"
      ${AndIf} $4 <> 0
        ; The window of the first one comes to the front.
        SendMessage $1 ${WM_SYSCOMMAND} 0xF120 0 /TIMEOUT=2000
        System::Call 'user32::SetForegroundWindow(p r1)'
        Quit
      ${EndIf}
    ${Loop}
  FunctionEnd

  ; Whether there is room, before anything is changed: electron-builder removes the old version first, and says of a full
  ; disk that Vecdo cannot be closed. It puts the package and all files of it into the temporary folder, and copies them
  ; from there to where Vecdo is, which has the room of the old version when there was one. These can be two drives.
  Function vecdoRoom
    ${GetRoot} "$INSTDIR" $0
    ${GetRoot} "$TEMP" $1
    IntOp $2 ${ESTIMATED_SIZE} / 1024
    IntOp $3 $2 / 2
    IntOp $3 $3 + $2
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      StrCpy $2 0
    ${EndIf}
    ${If} $0 == $1
      IntOp $3 $3 + $2
    ${ElseIf} $2 > 0
      StrCpy $5 $3
      StrCpy $3 $2
      Call vecdoRoomOn
      StrCpy $3 $5
    ${EndIf}
    StrCpy $0 $1
    Call vecdoRoomOn
  FunctionEnd

  ; Whether the drive $0 has $3 MB.
  Function vecdoRoomOn
    ${Do}
      ClearErrors
      ${DriveSpace} "$0\" "/D=F /S=M" $4
      ${If} ${Errors}
      ${OrIf} $4 == ""
      ${OrIf} $4 >= $3
        ClearErrors
        Return
      ${EndIf}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Vecdo needs $3 MB of free space on $0 to install, and there are $4 MB.$\r$\n$\r$\nMake room there, like by emptying the Recycle Bin, then press Retry. Nothing was changed yet." IDRETRY +3
      SetErrorLevel 1
      Quit
    ${Loop}
  FunctionEnd

  ; The bar only moves: that of NSIS is full after a third of the time, goes back to 67 % and stands there for the rest,
  ; while the files are copied, which looks as if it had stopped.
  Function vecdoInstalling
    !insertmacro vecdoHide 1
    !insertmacro vecdoHide 2
    !insertmacro vecdoHide 3
    !insertmacro vecdoInPlaceOf 1006 "STATIC" 0x50000000
    StrCpy $vecdoLine $7
    !insertmacro vecdoInPlaceOf 1004 "msctls_progress32" 0x50000008
    SendMessage $7 0x40A 1 30
  FunctionEnd

  ; Whether all of Vecdo is there: a full disk or an antivirus can take files away, which electron-builder does not see.
  ; As many files as win.mjs counted, and as large together, without the two that electron-builder adds.
  Function vecdoInstalled
    !insertmacro vecdoSay "Checking the files..."
    StrCpy $vecdoState "installed"
    StrCpy $5 0
    ${Do}
      ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
      !insertmacro vecdoWithout "$INSTDIR\${UNINSTALL_FILENAME}"
      !insertmacro vecdoWithout "$INSTDIR\resources\elevate.exe"
      ; Both are in whole KB, this one without the rest and ESTIMATED_SIZE rounded.
      IntOp $0 $0 + 1
      ${If} $1 >= ${VECDO_FILES}
      ${AndIf} $0 >= ${ESTIMATED_SIZE}
        ${ExitDo}
      ${EndIf}
      ; Another program may just hold a file, whose size cannot be read then.
      IntOp $5 $5 + 1
      ${If} $5 = 3
        StrCpy $vecdoState "incomplete"
        SetErrorLevel 2
        ClearErrors
        Return
      ${EndIf}
      Sleep 2000
    ${Loop}
    ; Someone who installs Vecdo again because they cannot find it finds it in the Start menu.
    ${IfNot} ${FileExists} "$newStartMenuLink"
      CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
    ${EndIf}
    SetErrorLevel 0
    ClearErrors
  FunctionEnd

  Function vecdoEnd
    ; electron-builder keeps Windows from shutting down while it installs.
    System::Call 'user32::ShutdownBlockReasonDestroy(p $HWNDPARENT)'
    ; The whole window but its buttons, without the header of the page before.
    nsDialogs::Create 1044
    Pop $0
    ${If} $0 == error
      MessageBox MB_OK|MB_ICONINFORMATION "Vecdo is installed. Open it from the Start menu."
      Abort
    ${EndIf}
    nsDialogs::SetRTL $(^RTL)
    SetCtlColors $0 "" "FFFFFF"

    ${NSD_CreateIcon} 22u 30u 40u 40u ""
    Pop $1
    SetCtlColors $1 "" "FFFFFF"
    System::Call 'kernel32::GetModuleHandleW(p 0) p .r2'
    System::Call 'user32::LoadImageW(p r2, p 103, i 1, i 64, i 64, i 0) p .r2'
    SendMessage $1 0x172 1 $2

    ${NSD_CreateLabel} 76u 28u 240u 20u ""
    Pop $vecdoTitle
    SetCtlColors $vecdoTitle "" "FFFFFF"
    CreateFont $2 "Segoe UI" 16 600
    SendMessage $vecdoTitle ${WM_SETFONT} $2 0

    ; What is wrong takes more room. Else "Open Vecdo", and later the bar, stands below, and must not be covered.
    StrCpy $3 80u
    ${If} $vecdoState == "installed"
      StrCpy $3 54u
    ${EndIf}
    CreateFont $2 "Segoe UI" 10 400
    ${NSD_CreateLabel} 76u 54u 240u $3 ""
    Pop $vecdoText
    SetCtlColors $vecdoText "" "FFFFFF"
    SendMessage $vecdoText ${WM_SETFONT} $2 0

    ${NSD_CreateCheckbox} 76u 110u 240u 14u "&Open Vecdo"
    Pop $vecdoOpen
    SetCtlColors $vecdoOpen "" "FFFFFF"
    SendMessage $vecdoOpen ${WM_SETFONT} $2 0
    ${NSD_Check} $vecdoOpen

    ; A bar that only moves: nobody knows how long the first start takes.
    nsDialogs::CreateControl "msctls_progress32" ${WS_CHILD}|0x8 0 76u 112u 230u 8u ""
    Pop $vecdoBar

    !insertmacro vecdoHide 2
    !insertmacro vecdoHide 3
    !insertmacro vecdoHide 1028
    !insertmacro vecdoHide 1034
    !insertmacro vecdoHide 1035
    !insertmacro vecdoHide 1037
    !insertmacro vecdoHide 1038
    !insertmacro vecdoHide 1039
    !insertmacro vecdoHide 1256
    GetDlgItem $0 $HWNDPARENT 1045
    ShowWindow $0 ${SW_SHOW}
    GetDlgItem $vecdoButton $HWNDPARENT 1
    ShowWindow $vecdoButton ${SW_SHOW}

    ${If} $vecdoState == "installed"
      ${NSD_SetText} $vecdoTitle "Vecdo is installed"
      ${If} ${FileExists} "$newDesktopLink"
        ${NSD_SetText} $vecdoText "You can open it any time from the Start menu or your desktop."
      ${Else}
        ${NSD_SetText} $vecdoText "You can open it any time from the Start menu."
      ${EndIf}
      ${NSD_SetText} $vecdoButton "&Finish"
    ${Else}
      ShowWindow $vecdoOpen ${SW_HIDE}
      ${NSD_SetText} $vecdoTitle "Vecdo was not installed completely"
      ${NSD_SetText} $vecdoText "Some of its files are missing. Usually the disk is full, or an antivirus program took files away.$\r$\n$\r$\nMake room on the disk or allow Vecdo in the antivirus program, then open this installer again. Your projects and your data were not touched."
      ${NSD_SetText} $vecdoButton "&Close"
    ${EndIf}
    BringToFront
    nsDialogs::Show
  FunctionEnd

  ; Finish. With "Open Vecdo" the page stays, and says so, until Vecdo's own window is there.
  Function vecdoEndLeave
    ${If} $vecdoState != "installed"
      Return
    ${EndIf}
    ${NSD_GetState} $vecdoOpen $0
    ${If} $0 <> ${BST_CHECKED}
      Return
    ${EndIf}
    StrCpy $vecdoState "opening"
    StrCpy $vecdoWaited 0
    ShowWindow $vecdoOpen ${SW_HIDE}
    ${NSD_SetText} $vecdoTitle "Opening Vecdo..."
    ${NSD_SetText} $vecdoText "The first start can take a minute. This window closes by itself as soon as Vecdo is there."
    ShowWindow $vecdoBar ${SW_SHOW}
    SendMessage $vecdoBar 0x40A 1 30
    ${NSD_SetText} $vecdoButton "&Close"
    ${NSD_CreateTimer} vecdoOpening 250
    Abort
  FunctionEnd

  Function vecdoOpening
    IntOp $vecdoWaited $vecdoWaited + 1
    ${If} $vecdoWaited = 1
      ; The program that was just installed, not the link to it, and never with more rights than the user has: when the
      ; installer runs as an administrator, Vecdo still does not. Its window may come to the front.
      System::Call 'user32::AllowSetForegroundWindow(i -1)'
      ${StdUtils.ExecShellAsUser} $0 "$appExe" "open" ""
      Return
    ${EndIf}
    StrCpy $0 0
    ${Do}
      FindWindow $0 "Chrome_WidgetWin_1" "${PRODUCT_NAME}" "" $0
      ${If} $0 = 0
        ${ExitDo}
      ${EndIf}
      System::Call 'user32::IsWindowVisible(p r0) i .r1'
      ${If} $1 <> 0
        ${NSD_KillTimer} vecdoOpening
        StrCpy $vecdoState "opened"
        System::Call 'user32::SetForegroundWindow(p r0)'
        System::Call 'user32::PostMessageW(p $HWNDPARENT, i 0x408, p 1, p 0)'
        Return
      ${EndIf}
    ${Loop}
    ; After a minute and a half. It goes on looking.
    ${If} $vecdoWaited = 360
      ${NSD_SetText} $vecdoTitle "Vecdo has not opened yet"
      ${NSD_SetText} $vecdoText "It is installed. On a slow computer the first start can take longer.$\r$\nIf it does not come, close this window and open Vecdo from the Start menu. If that does not help, restart the computer first."
    ${EndIf}
  FunctionEnd
!macroend
!endif
