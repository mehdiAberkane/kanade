; KAN-74: the audio files the built-in player reads open with Kanade, from
; the Explorer's "Ouvrir avec" and Windows' default apps, as the MSI does
; (windows/associations.wxs: the same keys, the same extensions). Kanade
; never takes the default itself: Windows lets the user choose it.
;
; The icon and the command name kanade.exe itself, never a copy the
; installer keeps (KAN-68). SHCTX: the user's keys for an install for the
; user (Tauri's default), the machine's for one for the machine.

!macro KANADE_ASSOCIATE EXT
  WriteRegStr SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "Kanade.Audio" ""
  WriteRegStr SHCTX "${MANUPRODUCTKEY}\Capabilities\FileAssociations" ".${EXT}" "Kanade.Audio"
!macroend

!macro KANADE_DISSOCIATE EXT
  DeleteRegValue SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "Kanade.Audio"
!macroend

!macro KANADE_EXTENSIONS DO
  !insertmacro ${DO} "mp3"
  !insertmacro ${DO} "flac"
  !insertmacro ${DO} "m4a"
  !insertmacro ${DO} "ogg"
  !insertmacro ${DO} "oga"
  !insertmacro ${DO} "opus"
  !insertmacro ${DO} "wav"
  !insertmacro ${DO} "aif"
  !insertmacro ${DO} "aiff"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\Kanade.Audio" "" "Fichier audio"
  WriteRegStr SHCTX "Software\Classes\Kanade.Audio\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "Software\Classes\Kanade.Audio\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  WriteRegStr SHCTX "${MANUPRODUCTKEY}\Capabilities" "ApplicationName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${MANUPRODUCTKEY}\Capabilities" "ApplicationDescription" "Gestionnaire de musique"
  !insertmacro KANADE_EXTENSIONS KANADE_ASSOCIATE
  WriteRegStr SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}" "${MANUPRODUCTKEY}\Capabilities"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}"
  DeleteRegKey SHCTX "${MANUPRODUCTKEY}\Capabilities"
  !insertmacro KANADE_EXTENSIONS KANADE_DISSOCIATE
  DeleteRegKey SHCTX "Software\Classes\Kanade.Audio"
!macroend
