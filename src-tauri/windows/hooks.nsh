; Additions to Tauri's installer (bundle.windows.nsis.installerHooks).
;
; Up to 0.2.x Juke APM was an Electron app with an installer of its own, in another folder and under another
; uninstall entry. It is removed first, or users would end up with two apps. Matches and settings are in
; %APPDATA%\juke-apm; that uninstaller leaves them alone unless it gets --delete-app-data.

; electron-builder's id for the app: UUID v5 of the app id (scripts/packaging.test.ts recomputes it)
!define ELECTRON_KEY "05ab9605-7e2b-5c8e-a75f-0ba49be6a797"
!define ELECTRON_UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ELECTRON_KEY}"
; Launch at login, same name in both apps (native/shim.c)
!define RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define RUN_VALUE "electron.app.Juke APM"
; The process that waits for the League client: its Run entry and the event that stops it (src/client_watch.rs)
!define WATCH_NAME "dev.aliemrevezir.juke-apm.client-watch"

Var ElectronDir

; Finds the Electron app under ROOT. $ElectronDir stays empty if there is none.
!macro FindElectron ROOT
  StrCpy $ElectronDir ""
  ReadRegStr $0 ${ROOT} "${ELECTRON_UNINSTALL}" "UninstallString"
  ${If} $0 != ""
    ReadRegStr $ElectronDir ${ROOT} "Software\${ELECTRON_KEY}" "InstallLocation"
    ${IfNot} ${FileExists} "$ElectronDir\Uninstall Juke APM.exe"
      StrCpy $ElectronDir ""
    ${EndIf}
  ${EndIf}
!macroend

!macro ElectronRemoved
  ${If} ${FileExists} "$ElectronDir\Uninstall Juke APM.exe"
    DetailPrint "The previous version could not be removed"
  ${Else}
    ; The app writes this entry again on its next start when launch at login is on
    DeleteRegValue HKCU "${RUN_KEY}" "${RUN_VALUE}"
  ${EndIf}
!macroend

; Without this the installer would say that the app is still running, though the user has closed it. An updated
; app starts the process again.
!macro StopClientWatch
  Push $0
  System::Call 'kernel32::OpenEventW(i 2, i 0, w "${WATCH_NAME}") p .r0'
  ${If} $0 <> 0
    System::Call 'kernel32::SetEvent(p r0)'
    System::Call 'kernel32::CloseHandle(p r0)'
    Sleep 1000
  ${EndIf}
  Pop $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro StopClientWatch
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro StopClientWatch
  Push $0
  ; Not the installation folder: the uninstaller could not delete it if both apps use the same one
  SetOutPath $TEMP

  ; Installed for this user. The uninstaller closes the running app itself.
  !insertmacro FindElectron HKCU
  ${If} $ElectronDir != ""
    DetailPrint "Removing the previous version of Juke APM"
    ; Run from a copy, so that it can delete its own folder. "_?=" makes it stay in the process we wait for; it
    ; has to come last and takes no quotes.
    InitPluginsDir
    CopyFiles /SILENT "$ElectronDir\Uninstall Juke APM.exe" "$PLUGINSDIR\electron-uninstaller.exe"
    ExecWait '"$PLUGINSDIR\electron-uninstaller.exe" /S /KEEP_APP_DATA /currentuser _?=$ElectronDir'
    !insertmacro ElectronRemoved
  ${EndIf}

  ; Installed for all users: needs administrator rights, and is in the 64-bit part of HKLM, which this 32-bit
  ; program does not see by default. Never run a copy here: other programs of the user could replace it before
  ; it gets those rights. The original goes on in a process of its own, so wait until its file is gone.
  SetRegView 64
  !insertmacro FindElectron HKLM
  ${If} $ElectronDir != ""
    DetailPrint "Removing the previous version of Juke APM"
    ClearErrors
    ExecShellWait "runas" "$ElectronDir\Uninstall Juke APM.exe" "/S /KEEP_APP_DATA /allusers" SW_HIDE
    ${IfNot} ${Errors}
      ${For} $0 1 120
        ${IfNot} ${FileExists} "$ElectronDir\Uninstall Juke APM.exe"
          ${ExitFor}
        ${EndIf}
        Sleep 500
      ${Next}
    ${EndIf}
    !insertmacro ElectronRemoved
  ${EndIf}
  SetRegView default

  SetOutPath $INSTDIR
  Pop $0
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Tauri only knows entries named after the product
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "${RUN_KEY}" "${RUN_VALUE}"
    DeleteRegValue HKCU "${RUN_KEY}" "${WATCH_NAME}"
  ${EndIf}
!macroend
