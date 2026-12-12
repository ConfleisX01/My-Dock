; Ganchos del instalador NSIS de Tauri (tauri.conf.json > bundle.windows.nsis.installerHooks)

; Al desinstalar, quitar el inicio con Windows: lo escribe tauri-plugin-autostart con el nombre
; del producto y, si se queda, Windows intenta abrir un ejecutable que ya no existe
!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${PRODUCTNAME}"
!macroend
