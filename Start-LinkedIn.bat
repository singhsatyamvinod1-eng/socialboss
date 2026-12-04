@echo off
setlocal EnableExtensions DisableDelayedExpansion
title LinkedIn Automation

set "linkedInProject=%~dp0linkedin-automation"
set "linkedInPython=%linkedInProject%\.venv\Scripts\python.exe"
if not exist "%linkedInPython%" set "linkedInPython=%~dp0..\work\.venv\Scripts\python.exe"

if /i "%~1"=="--help" goto help
set "linkedInAction=%~1"
if not defined linkedInAction (
    echo LinkedIn Automation
    echo.
    echo 1. Log in and save the session
    echo 2. Publish the prepared image and caption using the saved session
    echo 3. Exit
    echo.
    choice /c 123 /n /m "Choose 1, 2, or 3: "
    if errorlevel 3 exit /b 0
    if errorlevel 2 (
        set "linkedInAction=start-post"
    ) else if errorlevel 1 (
        set "linkedInAction=login"
    ) else (
        exit /b 0
    )
)

set "linkedInOptions="
if /i "%linkedInAction%"=="login" (
    set "linkedInAction=login"
    set "linkedInOptions=--close-on-success"
) else if /i "%linkedInAction%"=="start-post" (
    set "linkedInAction=start-post"
    if not exist "%~dp0posts\post.json" (
        echo Prepared post not found. Create posts\post.json with image and caption_file paths.
        pause
        exit /b 1
    )
    set "linkedInOptions=--post-file "%~dp0posts\post.json" --publish --close-on-success"
) else (
    echo Unknown command. Use login or start-post.
    exit /b 2
)

if not exist "%linkedInPython%" (
    echo Python environment not found. Follow linkedin-automation\README.md to install it.
    pause
    exit /b 1
)

pushd "%linkedInProject%"
if errorlevel 1 (
    echo Project folder not found: "%linkedInProject%"
    pause
    exit /b 1
)
"%linkedInPython%" -m linkedin_automation "%linkedInAction%" --browser chrome %linkedInOptions%
set "linkedInExitCode=%errorlevel%"
popd
echo.
if "%linkedInExitCode%"=="0" (echo Done.) else (echo The tool stopped with an error. See the message above.)
pause
exit /b %linkedInExitCode%

:help
echo Double-click this file for the menu.
echo Or run: Start-LinkedIn.bat login
echo Or run: Start-LinkedIn.bat start-post
exit /b 0
