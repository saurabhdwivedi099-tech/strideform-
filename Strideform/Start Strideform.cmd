@echo off
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0"
for /f "delims=" %%N in ('where.exe node.exe 2^>nul') do (
  call :check_node "%%N"
  if not errorlevel 1 goto launch
)
for /f "delims=" %%N in ('powershell.exe -NoProfile -Command "Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' -ErrorAction SilentlyContinue | Sort-Object Version -Descending | ForEach-Object { Join-Path $_.InstallLocation 'dependencies\node\bin\node.exe' }"') do (
  call :check_node "%%N"
  if not errorlevel 1 goto launch
)
call :check_node "%ProgramFiles%\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt\dependencies\node\bin\node.exe"
if not errorlevel 1 goto launch
echo Strideform needs Node.js 22.13 or newer with built-in SQLite.
echo Install Node.js from https://nodejs.org and run this launcher again.
pause
exit /b 1

:check_node
if not exist "%~1" exit /b 1
"%~1" -e "const [a,b]=process.versions.node.split('.').map(Number); if(a<22||(a===22&&b<13)) process.exit(1); require('node:sqlite')" >nul 2>&1
if errorlevel 1 exit /b 1
set "STRIDEFORM_NODE=%~1"
exit /b 0

:launch
"%STRIDEFORM_NODE%" "%~dp0local-server.mjs" --open
if not errorlevel 1 exit /b 0
echo Check the startup message above.
pause
exit /b 1
