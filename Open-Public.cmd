@echo off
cd /d "%~dp0"
node scripts\open-public.mjs
if errorlevel 1 pause
