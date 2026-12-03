; Removes the per-user launch-at-login entry when the app is uninstalled.
!macro customUnInstall
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.worklog.app"
!macroend
