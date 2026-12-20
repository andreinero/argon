; Extra steps for Argon's Windows installer (electron-builder picks this file up by itself).
; Uninstalling removes what "Make Argon my default browser" registered. An update also runs the
; old uninstaller first, so the registration is kept then.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Clients\StartMenuInternet\Argon"
    DeleteRegValue HKCU "Software\RegisteredApplications" "Argon"
    DeleteRegKey HKCU "Software\Classes\ArgonURL"
  ${endIf}
!macroend
