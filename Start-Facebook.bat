@echo off
setlocal
cd /d "%~dp0linkedin-automation"
"%~dp0linkedin-automation\.venv\Scripts\python.exe" -m linkedin_automation login --platform facebook --browser chrome --close-on-success --no-keep-open-on-error
if errorlevel 1 pause
endlocal
