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

Var ElectronDir
Var ElectronUninstaller

; Runs the Electron uninstaller, if there is one under ROOT, and waits for it. It closes the running app itself.
; VERB "runas" asks for administrator rights, which an installation for all users needs.
!macro RemoveElectron ROOT MODE VERB
  ReadRegStr $ElectronUninstaller ${ROOT} "${ELECTRON_UNINSTALL}" "UninstallString"
  ReadRegStr $ElectronDir ${ROOT} "Software\${ELECTRON_KEY}" "InstallLocation"
  ${If} $ElectronUninstaller != ""
  ${AndIf} $ElectronDir != ""
  ${AndIf} ${FileExists} "$ElectronDir\Uninstall Juke APM.exe"
    DetailPrint "Removing the previous version of Juke APM"
    ; Run from a copy, so that it can delete its own folder. "_?=" makes it stay in the process we wait for; it
    ; has to come last and takes no quotes.
    InitPluginsDir
    CopyFiles /SILENT "$ElectronDir\Uninstall Juke APM.exe" "$PLUGINSDIR\electron-uninstaller.exe"
    ExecShellWait "${VERB}" "$PLUGINSDIR\electron-uninstaller.exe" "/S /KEEP_APP_DATA ${MODE} _?=$ElectronDir" SW_HIDE
    ${If} ${FileExists} "$ElectronDir\Uninstall Juke APM.exe"
      DetailPrint "The previous version could not be removed"
    ${Else}
      ; The app writes this entry again on its next start when launch at login is on
      DeleteRegValue HKCU "${RUN_KEY}" "${RUN_VALUE}"
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  ; Not the installation folder: the uninstaller could not delete it if both apps use the same one
  SetOutPath $TEMP
  !insertmacro RemoveElectron HKCU "/currentuser" "open"
  ; The Electron installer wrote to the 64-bit part of HKLM, which this 32-bit program does not see by default
  SetRegView 64
  !insertmacro RemoveElectron HKLM "/allusers" "runas"
  SetRegView default
  SetOutPath $INSTDIR
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Tauri only knows entries named after the product
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "${RUN_KEY}" "${RUN_VALUE}"
  ${EndIf}
!macroend
