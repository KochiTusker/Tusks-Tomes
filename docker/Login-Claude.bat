@echo off
REM Sets up Claude Code for Tusk's Tomes (Docker): downloads it from Anthropic the
REM first time, then signs it in to your Claude subscription.
REM This file only runs tomes.ps1 beside it; every command lives there. The
REM PowerShell it starts is for this one window and changes no setting on
REM your PC.
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tomes.ps1" login-claude
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
