!include Win\COM.nsh

!macro customInit
  Var /GLOBAL priorDesktopLink
  Var /GLOBAL priorMenuLink
  ReadRegStr $priorDesktopLink SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" DesktopShortcut
  ReadRegStr $priorMenuLink SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" MenuShortcut
  ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" ShortcutName
  ReadRegStr $1 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $0 == "${SHORTCUT_NAME}"
  ${AndIf} ${FileExists} "$1\${APP_EXECUTABLE_FILENAME}"
    ${If} $priorDesktopLink == ""
      StrCpy $priorDesktopLink "$DESKTOP\${SHORTCUT_NAME}.lnk"
    ${EndIf}
    ${If} $priorMenuLink == ""
      StrCpy $priorMenuLink "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
    ${EndIf}
  ${EndIf}
!macroend

!macro customPageAfterChangeDir
  Var desktopChoice
  Var menuChoice
  Var desktopBox
  Var menuBox

  LangString shortcutsTitle 1033 "Shortcuts"
  LangString shortcutsTitle 2052 "快捷方式"
  LangString shortcutsHelp 1033 "Choose where to create shortcuts for ${PRODUCT_NAME}."
  LangString shortcutsHelp 2052 "选择要为 ${PRODUCT_NAME} 创建的快捷方式。"
  LangString desktopLabel 1033 "Create a desktop shortcut"
  LangString desktopLabel 2052 "创建桌面快捷方式"
  LangString menuLabel 1033 "Create a Start menu shortcut"
  LangString menuLabel 2052 "创建开始菜单快捷方式"

  Page custom showShortcuts saveShortcuts
  Function showShortcuts
    ${If} ${isUpdated}
      Abort
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "$(shortcutsTitle)" "$(shortcutsHelp)"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${If} $desktopChoice == ""
      StrCpy $desktopChoice ${BST_CHECKED}
      StrCpy $menuChoice ${BST_CHECKED}
    ${EndIf}
    ${NSD_CreateCheckbox} 0 8u 100% 14u "$(desktopLabel)"
    Pop $desktopBox
    ${NSD_SetState} $desktopBox $desktopChoice
    ${NSD_CreateCheckbox} 0 30u 100% 14u "$(menuLabel)"
    Pop $menuBox
    ${NSD_SetState} $menuBox $menuChoice
    GetFunctionAddress $0 saveShortcuts
    nsDialogs::OnBack $0
    nsDialogs::Show
  FunctionEnd

  Function saveShortcuts
    ${NSD_GetState} $desktopBox $desktopChoice
    ${NSD_GetState} $menuBox $menuChoice
  FunctionEnd
!macroend

!macro candidateTarget link
  StrCpy $4 ""
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r1 ".r3"
  ${If} $3 = 0
    ${IUnknown::QueryInterface} $1 '("${IID_IPersistFile}",.r2).r3'
    ${If} $3 = 0
      ${IPersistFile::Load} $2 '("${link}",0).r3'
      ${If} $3 = 0
        ${IShellLink::GetPath} $1 '(.r4,${NSIS_MAX_STRLEN},0,0).r3'
        ${If} $3 != 0
          StrCpy $4 ""
        ${EndIf}
      ${EndIf}
      ${IUnknown::Release} $2 ""
    ${EndIf}
    ${IUnknown::Release} $1 ""
  ${EndIf}
!macroend

!macro retainCandidateLink prior link key
  ${If} ${prior} == "${link}"
  ${AndIf} ${FileExists} "${link}"
    !insertmacro candidateTarget ${link}
    ${If} $4 == "$appExe"
      WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "${key}" "${link}"
    ${EndIf}
  ${EndIf}
!macroend

!macro createCandidateLink choice link key
  ${If} ${choice} == ${BST_CHECKED}
  ${AndIfNot} ${FileExists} "${link}"
    ClearErrors
    CreateShortCut "${link}" "$appExe" "" "$appExe" 0
    ${IfNot} ${Errors}
      WinShell::SetLnkAUMI "${link}" "${APP_ID}"
      WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "${key}" "${link}"
    ${EndIf}
  ${EndIf}
!macroend

!macro customInstall
  ${If} $keepShortcuts == "true"
    !insertmacro retainCandidateLink $priorDesktopLink $newDesktopLink DesktopShortcut
    !insertmacro retainCandidateLink $priorMenuLink $newStartMenuLink MenuShortcut
  ${EndIf}
  ${If} ${Silent}
    ${StdUtils.TestParameter} $R9 "desktop-shortcut"
    ${If} $R9 == "true"
      StrCpy $desktopChoice ${BST_CHECKED}
    ${EndIf}
    ${StdUtils.TestParameter} $R9 "start-menu-shortcut"
    ${If} $R9 == "true"
      StrCpy $menuChoice ${BST_CHECKED}
    ${EndIf}
  ${EndIf}
  ${IfNot} ${isNoDesktopShortcut}
    !insertmacro createCandidateLink $desktopChoice $newDesktopLink DesktopShortcut
  ${EndIf}
  !insertmacro createCandidateLink $menuChoice $newStartMenuLink MenuShortcut
  StrCpy $launchLink "$appExe"
!macroend

!macro removeCandidateLink link key
  ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "${key}"
  ${If} $0 == "${link}"
  ${AndIf} ${FileExists} "${link}"
    !insertmacro candidateTarget ${link}
    ${If} $4 == "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      WinShell::UninstShortcut "${link}"
      Delete "${link}"
    ${EndIf}
  ${EndIf}
!macroend

!macro customUnInstall
  ${IfNot} ${isKeepShortcuts}
    !insertmacro removeCandidateLink $newDesktopLink DesktopShortcut
    !insertmacro removeCandidateLink $newStartMenuLink MenuShortcut
  ${EndIf}
!macroend
