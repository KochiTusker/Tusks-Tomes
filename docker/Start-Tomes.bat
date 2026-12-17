@echo off
REM Starts Tusk's Tomes (Docker) and opens it in your browser, signed in.
REM This file only runs tomes.ps1 beside it; every command lives there. The
REM PowerShell it starts is for this one window and changes no setting on
REM your PC.
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tomes.ps1" start
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
