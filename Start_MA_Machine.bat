@echo off
title MA Machine Studio Launcher
cd /d "%~dp0"

echo [1/3] Starting MA Core Engine (FastAPI)...
start "MA Core Engine" /D "%~dp0core-engine" cmd /k ".venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000"

echo [2/3] Starting MA Studio (Frontend)...
start "MA Studio" /D "%~dp0ma-studio" cmd /k "npm run dev"

echo [3/3] Waiting for servers...
timeout /t 4 /nobreak >nul

echo Launching MA Machine Studio App...
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
    start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" --app=http://localhost:5173
) else if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
    start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" --app=http://localhost:5173
) else (
    start "" http://localhost:5173
)
