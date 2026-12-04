@echo off
setlocal
cd /d "%~dp0"
set "SOCIALBOSS_NODE="
for /f "delims=" %%N in ('where node.exe 2^>nul') do if not defined SOCIALBOSS_NODE set "SOCIALBOSS_NODE=%%N"
if not defined SOCIALBOSS_NODE if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" set "SOCIALBOSS_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if not defined SOCIALBOSS_NODE (
  echo Node.js 22 or newer is required. Install Node.js, then run this file again.
  pause
  exit /b 1
)
"%SOCIALBOSS_NODE%" "%~dp0dashboard\launcher.js" --open
if errorlevel 1 pause
endlocal
