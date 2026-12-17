@echo off
REM Updates Tusk's Tomes (Docker) to the newest version, then starts it.
REM This file only runs tomes.ps1 beside it; every command lives there. The
REM PowerShell it starts is for this one window and changes no setting on
REM your PC.
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tomes.ps1" update
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
