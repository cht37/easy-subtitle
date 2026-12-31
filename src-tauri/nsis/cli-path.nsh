; Add a third choice without replacing Tauri's Run and Desktop shortcut options.
Var EzPathCheckbox
Var EzPathOwner
Var EzPathResult

; Tauri includes hooks before MUI_LANGUAGE defines the language constants.
; Use the Windows language IDs for Simplified Chinese and English directly.
LangString EzAddPath 2052 "将 CLI 添加到当前用户的 PATH（新终端生效）"
LangString EzAddPath 1033 "Add CLI to the current user's PATH (new terminals)"
LangString EzPathError 2052 "无法更新当前用户的 PATH。请在环境变量中手动检查以下目录：$\r$\n$INSTDIR"
LangString EzPathError 1033 "Could not update your PATH. Check this directory in your user environment variables:$\r$\n$INSTDIR"

; Keep the ownership record separate from preferences, which Tauri can delete
; before the post-uninstall hook. Never read PATH into a size-limited NSIS string.
!macro EzUpdatePath ACTION
  InitPluginsDir
  File "/oname=$PLUGINSDIR\cli-path.ps1" "${TAURIDIR}\nsis\cli-path.ps1"
  nsExec::Exec /TIMEOUT=30000 '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "$PLUGINSDIR\cli-path.ps1" -Action ${ACTION} -InstallDir "$INSTDIR" -StateKey "${MANUKEY}\CliPath"'
  Pop $EzPathResult
  ${If} $EzPathResult == "0"
    SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=3000
  ${ElseIf} $EzPathResult != "10"
    DetailPrint "$(EzPathError)"
    ${If} $PassiveMode != 1
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(EzPathError)" /SD IDOK
    ${EndIf}
  ${EndIf}
  DeleteRegKey /ifempty HKCU "${MANUKEY}\CliPath"
!macroend

!macro NSIS_HOOK_PREFINISHPAGE
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW EzShowPathChoice
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE EzApplyPathChoice

  Function EzShowPathChoice
    ${If} ${RebootFlag}
    ${OrIfNot} ${FileExists} "$INSTDIR\ez-subtitle-cli.exe"
      Return
    ${EndIf}
    ${NSD_CreateCheckbox} 120u 140u 195u 14u "$(EzAddPath)"
    Pop $EzPathCheckbox
    SetCtlColors $EzPathCheckbox "${MUI_TEXTCOLOR}" "${MUI_BGCOLOR}"
    ReadRegStr $EzPathOwner HKCU "${MANUKEY}\CliPath" "Directory"
    ${If} $EzPathOwner == $INSTDIR
      ${NSD_Check} $EzPathCheckbox
    ${EndIf}
  FunctionEnd

  Function EzApplyPathChoice
    ${If} $EzPathCheckbox == ""
      Return
    ${EndIf}
    ${NSD_GetState} $EzPathCheckbox $EzPathResult
    ${If} $EzPathResult == ${BST_CHECKED}
      !insertmacro EzUpdatePath Add
    ${ElseIf} $EzPathOwner == $INSTDIR
      !insertmacro EzUpdatePath Remove
    ${EndIf}
  FunctionEnd
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ReadRegStr $EzPathOwner HKCU "${MANUKEY}\CliPath" "Directory"
  ${If} $UpdateMode != 1
  ${AndIf} $EzPathOwner == $INSTDIR
    !insertmacro EzUpdatePath Remove
    DeleteRegKey /ifempty HKCU "${MANUKEY}"
  ${EndIf}
!macroend
