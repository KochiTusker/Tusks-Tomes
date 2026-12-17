@echo off
REM Sets up Codex for Tusk's Tomes (Docker): downloads it from OpenAI the first
REM time, then signs it in to your ChatGPT subscription.
REM This file only runs tomes.ps1 beside it; every command lives there. The
REM PowerShell it starts is for this one window and changes no setting on
REM your PC.
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tomes.ps1" login-codex
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
