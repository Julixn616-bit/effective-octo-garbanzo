@echo off
title Ampere Ascent - Servidor
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js no esta instalado. Se va a abrir la pagina de descarga.
  echo Instalalo y volve a ejecutar este archivo.
  start https://nodejs.org
  pause
  exit /b
)

if not exist server.js (
  echo No encuentro server.js. Pone iniciador.bat en la misma carpeta que server.js e index.html.
  pause
  exit /b
)

echo Iniciando Ampere Ascent en http://localhost:3000
echo Para cerrar el servidor, cerra esta ventana o apreta Ctrl+C.
echo.
start "" cmd /c "timeout /t 2 >nul & start http://localhost:3000"
node server.js
echo.
echo El servidor se detuvo.
pause
