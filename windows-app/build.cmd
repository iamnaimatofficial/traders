@echo off
rem Builds windows-app\bin\Naimat Traders.exe with the C# compiler that ships
rem with Windows (.NET Framework 4.8). Nothing to download or install.
rem install-windows-app.cmd at the repository root runs this for you.
setlocal
cd /d "%~dp0"

set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" (
  echo The C# compiler that comes with Windows was not found: %CSC%
  exit /b 1
)

if not exist "bin" mkdir "bin"
"%CSC%" /nologo /target:winexe /optimize+ /out:"bin\Naimat Traders.exe" ^
  /win32icon:app.ico /resource:app.ico,NaimatTraders.app.ico ^
  /reference:System.Windows.Forms.dll /reference:System.Drawing.dll ^
  src\*.cs
