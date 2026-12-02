@echo off
rem Naimat Traders: sets up the Windows app on this PC. Double-click it once.
rem
rem It builds "Naimat Traders.exe" with the C# compiler that ships with Windows,
rem adds Desktop and Start menu icons, turns on Start with Windows and opens the
rem app. Run it again whenever the tray icon says the Windows app has an update.
rem See docs\WINDOWS_APP.md.
setlocal
title Naimat Traders setup
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the LTS version from https://nodejs.org, then run this again.
  pause
  exit /b 1
)

if not exist "server\.env" if not exist ".env" (
  echo The database settings are missing: there is no server\.env. See "Getting started" in README.md.
  pause
  exit /b 1
)

set "PACKAGES=ready"
if not exist "server\node_modules" set "PACKAGES=missing"
if not exist "client\node_modules" set "PACKAGES=missing"
if "%PACKAGES%"=="missing" (
  echo Installing the app's packages. The first time takes a few minutes...
  call npm run setup
  if errorlevel 1 (
    echo The packages could not be installed. The messages above say why.
    pause
    exit /b 1
  )
)

rem The program cannot be replaced while it runs.
if exist "windows-app\bin\Naimat Traders.exe" (
  echo Stopping the app while it is updated...
  start "" /wait "windows-app\bin\Naimat Traders.exe" --stop
)

echo Building Naimat Traders.exe...
call "windows-app\build.cmd"
if errorlevel 1 (
  echo The program could not be built. The messages above say why.
  pause
  exit /b 1
)

echo Adding the icons and opening the app...
start "" "windows-app\bin\Naimat Traders.exe" --install

echo.
echo Done. Naimat Traders opens in a moment. The first start prepares the screens,
echo which takes about a minute; later starts take a few seconds.
echo.
echo To pin it to the taskbar: right-click "Naimat Traders" on the Desktop and
echo choose "Pin to taskbar" (Windows does not let a program pin itself).
echo.
pause
