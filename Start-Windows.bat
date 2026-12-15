@echo off
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel%==0 (
  py -3 server.py
) else (
  where python >nul 2>nul
  if errorlevel 1 (
    echo Install Python 3 from https://www.python.org/downloads/ then run this launcher again.
  ) else (
    python server.py
  )
)
pause
