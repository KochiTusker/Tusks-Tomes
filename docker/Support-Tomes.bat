@echo off
REM Writes one file about this install of Tusk's Tomes (Docker), to send when
REM asking for help. Nothing is sent anywhere.
REM This file only runs tomes.ps1 beside it; every command lives there. The
REM PowerShell it starts is for this one window and changes no setting on
REM your PC.
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tomes.ps1" support
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
