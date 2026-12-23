@echo off
cd /d "%~dp0"
set "PATH=C:\Program Files\nodejs;%PATH%"
node.exe "%~dp0scripts\restart-server.mjs" %*
if errorlevel 1 pause
