@echo off
title NFVS CRM - TallyPrime Windows Connector
cd /d "%~dp0"
if not exist config.json (
  echo [ERROR] config.json not found! Copy config.example.json to config.json and add your company connector token.
  pause
  exit /b 1
)
node connector.mjs
pause
