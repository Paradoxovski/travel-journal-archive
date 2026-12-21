@echo off
setlocal EnableExtensions

rem Travel Journal Archive - local preview launcher
rem Double-click to open the site. If the dev server is not running, it is started in a minimized window.

set "ROOT=%~dp0"
set "PORT=5173"
if defined TJA_PREVIEW_PORT set "PORT=%TJA_PREVIEW_PORT%"
set "URL=http://127.0.0.1:%PORT%/"
set "NO_OPEN=0"
if /I "%~1"=="--no-open" set "NO_OPEN=1"

if exist "%ROOT%..\.tools\node-v22.24.0-win-x64\node.exe" set "PATH=%ROOT%..\.tools\node-v22.24.0-win-x64;%PATH%"
where node.exe >nul 2>nul
if errorlevel 1 goto no_node

call :probe
if not errorlevel 1 goto open_site

if not exist "%ROOT%node_modules\vite\bin\vite.js" goto missing_deps
echo Starting local preview server on port %PORT%...
start "Travel Journal Archive - Local Preview" /min "%ROOT%scripts\serve-local-preview.cmd" %PORT%

set "TRIES=0"
:wait_for_server
call :probe
if not errorlevel 1 goto open_site
set /a "TRIES+=1"
if %TRIES% GEQ 60 goto start_failed
ping -n 2 127.0.0.1 >nul
goto wait_for_server

:open_site
if "%NO_OPEN%"=="1" exit /b 0
start "" "%URL%"
exit /b 0

:probe
curl.exe -fsS --max-time 2 "%URL%" 2>nul | findstr /I /C:"Travel Journal Archive" >nul
exit /b %errorlevel%

:no_node
echo.
echo [ERROR] Node.js was not found. Use Node.js 22 (project-pinned or in PATH).
echo.
if "%NO_OPEN%"=="0" pause
exit /b 1

:missing_deps
echo.
echo [ERROR] node_modules is missing. Run "npm.cmd ci" in the project folder first.
echo.
if "%NO_OPEN%"=="0" pause
exit /b 1

:start_failed
echo.
echo [ERROR] Local preview did not become ready within 60 seconds.
echo The port may be used by another program, or the dev server failed to start.
echo Check the minimized "Travel Journal Archive - Local Preview" window for details.
echo.
if "%NO_OPEN%"=="0" pause
exit /b 1
