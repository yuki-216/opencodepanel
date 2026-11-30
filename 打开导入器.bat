@echo off
chcp 65001 >nul
start "" powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0import-oc-go.ps1" %*
