@echo off
REM Stops Tusk's Tomes (Docker). Your keys, library, recordings and logins are kept.
REM This file only runs tomes.ps1 beside it; every command lives there. The
REM PowerShell it starts is for this one window and changes no setting on
REM your PC.
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tomes.ps1" stop
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
