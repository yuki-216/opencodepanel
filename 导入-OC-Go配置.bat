@echo off
chcp 65001 >nul
setlocal

powershell.exe -NoLogo -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0import-oc-go.ps1" %*

if errorlevel 1 (
  echo.
  echo 导入失败。请查看上方错误信息，原配置未被覆盖。
  pause
  exit /b 1
)

echo.
pause
