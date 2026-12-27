@echo off
REM Chooses your Output folder (where Tusk's Tomes saves chronicles) for
REM Tusk's Tomes (Docker). A folder window opens; or give the folder:
REM Choose-Output-Folder.bat "D:\Campaign\Tusks-Lore"
REM This file only runs tomes.ps1 beside it; every command lives there. The
REM PowerShell it starts is for this one window and changes no setting on
REM your PC.
setlocal
cd /d "%~dp0"
REM The folder goes over in a variable, not on the command line, so that a
REM path ending in a backslash survives.
set "TOMES_CHOOSE_ARG=%~1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tomes.ps1" choose-output
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
