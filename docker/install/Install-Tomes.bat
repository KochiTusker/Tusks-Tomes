@echo off
REM ===========================================================================
REM Tusk's Tomes (Docker) - install what is missing, then start Tomes
REM
REM Safe to double-click. It checks your PC first and changes nothing until it
REM has shown you a report and you type yes. It then installs only what is
REM missing, and starts Tomes. The PowerShell helper next to this file does
REM the work; this line lets it run for this one window only, and changes no
REM setting on your PC.
REM ===========================================================================
setlocal
cd /d "%~dp0"
title Tusk's Tomes - install
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-Tomes.ps1" %*
set "CODE=%ERRORLEVEL%"
echo.
pause
exit /b %CODE%
