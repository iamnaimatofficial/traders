@echo off
rem Compiles the launcher's logic with its tests and runs them.
rem Uses the C# compiler that ships with Windows; nothing to install.
setlocal
cd /d "%~dp0"

set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" (
  echo The C# compiler that comes with Windows was not found: %CSC%
  exit /b 1
)

if not exist "bin" mkdir "bin"
"%CSC%" /nologo /target:exe /optimize+ /out:"bin\launcher-tests.exe" /main:NaimatTraders.Tests.TestRunner ^
  /reference:System.Windows.Forms.dll /reference:System.Drawing.dll ^
  src\*.cs tests\*.cs
if errorlevel 1 exit /b 1

"bin\launcher-tests.exe"
