@echo off
REM Shows what Tusk's Tomes (Docker) is printing. Close the window to stop watching;
REM Tomes keeps running.
REM This file only runs tomes.ps1 beside it; every command lives there. The
REM PowerShell it starts is for this one window and changes no setting on
REM your PC.
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tomes.ps1" logs
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
