Unicode true
SetCompressor /SOLID lzma

!ifndef APP_VERSION
  !define APP_VERSION "0.1.0"
!endif
!ifndef APP_NAME
  !define APP_NAME "SNote"
!endif
!ifndef APP_PUBLISHER
  !define APP_PUBLISHER "SNote"
!endif
!ifndef ESTIMATED_SIZE_KB
  !define ESTIMATED_SIZE_KB 348000
!endif

!include "MUI2.nsh"
!include "LogicLib.nsh"

Name "${APP_NAME} ${APP_VERSION}"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\${APP_NAME}"
InstallDirRegKey HKCU "Software\${APP_NAME}" "InstallLocation"
RequestExecutionLevel user

VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey /LANG=2052 "ProductName" "${APP_NAME}"
VIAddVersionKey /LANG=2052 "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey /LANG=2052 "FileDescription" "${APP_NAME} 安装程序"
VIAddVersionKey /LANG=2052 "FileVersion" "${APP_VERSION}.0"
VIAddVersionKey /LANG=2052 "ProductVersion" "${APP_VERSION}.0"
VIAddVersionKey /LANG=2052 "LegalCopyright" "${APP_PUBLISHER}"

!define MUI_ABORTWARNING
!define MUI_ICON "${ICON_PATH}"
!define MUI_UNICON "${ICON_PATH}"
!define MUI_FINISHPAGE_RUN "$INSTDIR\SNote.exe"
!define MUI_FINISHPAGE_RUN_TEXT "立即启动 ${APP_NAME}"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

Section "Install" SecMain
  SetShellVarContext current

  ; Copy program runtime files (overwrite cleanly on upgrade)
  SetOverwrite on
  SetOutPath "$INSTDIR"
  File /r /x "note" /x "hsnips" /x "rag" /x "data" /x "plugins" "${SOURCE_DIR}\*.*"

  ; Seed user-facing portable directories without overwriting existing user files
  SetOverwrite off
  SetOutPath "$INSTDIR\note"
  File /nonfatal /r "${SOURCE_DIR}\note\*.*"
  SetOutPath "$INSTDIR\hsnips"
  File /nonfatal /r "${SOURCE_DIR}\hsnips\*.*"
  SetOutPath "$INSTDIR\rag"
  File /nonfatal /r "${SOURCE_DIR}\rag\*.*"
  SetOutPath "$INSTDIR\plugins"
  File /nonfatal /r "${SOURCE_DIR}\plugins\*.*"
  SetOutPath "$INSTDIR\data"
  File /nonfatal /r "${SOURCE_DIR}\data\*.*"

  CreateDirectory "$INSTDIR\data\userData"
  CreateDirectory "$INSTDIR\data\sessionData"
  CreateDirectory "$INSTDIR\data\cache"
  CreateDirectory "$INSTDIR\data\temp"
  CreateDirectory "$INSTDIR\data\logs"
  CreateDirectory "$INSTDIR\data\crashDumps"
  CreateDirectory "$INSTDIR\data\typst-cache"
  CreateDirectory "$INSTDIR\data\annotations"

  SetOverwrite on
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall SNote.exe"

  ; Start Menu and Desktop shortcuts
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\SNote.exe" "" "$INSTDIR\SNote.exe" 0
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\卸载 ${APP_NAME}.lnk" "$INSTDIR\Uninstall SNote.exe" "" "$INSTDIR\Uninstall SNote.exe" 0
  CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\SNote.exe" "" "$INSTDIR\SNote.exe" 0

  ; Registry metadata & Add/Remove Programs entry
  WriteRegStr HKCU "Software\${APP_NAME}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}" "DisplayIcon" "$INSTDIR\SNote.exe,0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}" "UninstallString" '"$INSTDIR\Uninstall SNote.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}" "QuietUninstallString" '"$INSTDIR\Uninstall SNote.exe" /S'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}" "EstimatedSize" ${ESTIMATED_SIZE_KB}
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current

  Delete "$DESKTOP\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\卸载 ${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\${APP_NAME}"

  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_NAME}"
  DeleteRegKey HKCU "Software\${APP_NAME}"

  ; Remove program runtime files and internal data/cache
  Delete "$INSTDIR\SNote.exe"
  Delete "$INSTDIR\Uninstall SNote.exe"
  Delete "$INSTDIR\*.dll"
  Delete "$INSTDIR\*.pak"
  Delete "$INSTDIR\*.bin"
  Delete "$INSTDIR\*.dat"
  Delete "$INSTDIR\*.json"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\LICENSE.electron.txt"
  Delete "$INSTDIR\LICENSES.chromium.html"
  Delete "$INSTDIR\version"
  RMDir /r "$INSTDIR\locales"
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\bin"
  RMDir /r "$INSTDIR\extensions"
  RMDir /r "$INSTDIR\data"

  ${If} ${Silent}
    RMDir /r "$INSTDIR\note"
    RMDir /r "$INSTDIR\hsnips"
    RMDir /r "$INSTDIR\rag"
    RMDir /r "$INSTDIR\plugins"
    RMDir "$INSTDIR"
  ${Else}
    MessageBox MB_YESNO|MB_ICONQUESTION "是否同时删除安装目录中的笔记库 (note)、片段库 (hsnips)、已装插件 (plugins) 和 RAG 索引 (rag)？" /SD IDNO IDYES delete_user_data IDNO keep_user_data
    delete_user_data:
      RMDir /r "$INSTDIR\note"
      RMDir /r "$INSTDIR\hsnips"
      RMDir /r "$INSTDIR\rag"
      RMDir /r "$INSTDIR\plugins"
      RMDir "$INSTDIR"
      Goto done_uninstall
    keep_user_data:
      RMDir "$INSTDIR"
    done_uninstall:
  ${EndIf}
SectionEnd
