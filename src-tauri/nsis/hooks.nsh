!macro NSIS_HOOK_POSTINSTALL
  System::Call 'shell32.dll::SHChangeNotify(i 0x8000000, i 0, p 0, p 0)'
!macroend
