@echo off
setlocal EnableExtensions
cd /d "%~dp0.."

set "PORT=%~1"
if not defined PORT set "PORT=5173"
set "LOCAL_NODE=%~dp0..\..\.tools\node-v22.24.0-win-x64"
if exist "%LOCAL_NODE%\node.exe" set "PATH=%LOCAL_NODE%;%PATH%"

title Travel Journal Archive - Local Preview
echo.
echo Travel Journal Archive - local preview
echo URL: http://127.0.0.1:%PORT%/
echo Close this window to stop the dev server.
echo.
call npm.cmd run dev -- --host 127.0.0.1 --port %PORT% --strictPort
if errorlevel 1 goto failed
exit /b 0

:failed
echo.
echo [ERROR] The local dev server stopped unexpectedly.
echo.
pause
exit /b 1
