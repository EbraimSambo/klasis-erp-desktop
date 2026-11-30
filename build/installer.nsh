; Passos extra do instalador NSIS (electron-builder: nsis.include).
;
; O técnico define o servidor da escola para todas as contas deste computador:
;   klasis-desktop-<versão>-setup.exe /SERVER=192.168.1.10
;   klasis-desktop-<versão>-setup.exe /S /SERVER=http://servidor-escola:8080   (silencioso)
;
; Grava %ProgramData%\Klasis\desktop.json  →  { "serverUrl": "<valor>" }
; A app valida o endereço ao arrancar (ver src/main/machine-config.ts).
; Sem /SERVER= o ficheiro não é tocado: uma atualização mantém o que lá está.
; A desinstalação não o apaga (o técnico pode reinstalar sem repetir).

!include "FileFunc.nsh"

!macro customInstall
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/SERVER=" $R1
  ${IfNot} ${Errors}
  ${AndIf} $R1 != ""
    ReadEnvStr $R2 "PROGRAMDATA"
    ${If} $R2 == ""
      StrCpy $R2 "C:\ProgramData"
    ${EndIf}
    CreateDirectory "$R2\Klasis"
    ClearErrors
    FileOpen $R3 "$R2\Klasis\desktop.json" w
    ${IfNot} ${Errors}
      FileWrite $R3 '{ "serverUrl": "$R1" }$\r$\n'
      FileClose $R3
      ; Num PC que também é servidor, %ProgramData%\Klasis só abre a
      ; administradores: a app (sem administrador) tem de poder ler este ficheiro.
      nsExec::Exec 'icacls "$R2\Klasis\desktop.json" /grant *S-1-5-32-545:R'
      Pop $R4
      DetailPrint "Servidor da escola: $R1"
    ${Else}
      DetailPrint "Falha a gravar $R2\Klasis\desktop.json"
    ${EndIf}
  ${EndIf}
!macroend
