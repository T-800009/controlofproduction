@echo off
title WBYD - Testar o SAP aberto
set "HOST32=%SystemRoot%\SysWOW64\cscript.exe"
if not exist "%HOST32%" set "HOST32=%SystemRoot%\System32\cscript.exe"
"%HOST32%" //nologo "%~dp0Testar-SAP.vbs"
pause
