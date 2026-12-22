@echo off
title WBYD - Atualizar saldos - modo automatico
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0Configurar-Automatico.ps1"
