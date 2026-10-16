```bat
@echo off
title Development Server

REM Navigate to the project root folder
cd /d "%~dp0"

REM Run the development server in the terminal
npm run dev

pause
```