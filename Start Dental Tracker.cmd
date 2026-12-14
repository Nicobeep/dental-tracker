@echo off
cd /d "%~dp0"
py -3 --version >nul 2>&1
if errorlevel 1 (
 python start.py
) else (
 py -3 start.py
)
if errorlevel 1 echo Check that Python 3 is installed and the tracker is not already running.
pause
