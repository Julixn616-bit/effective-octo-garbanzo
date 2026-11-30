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
if not exist index.html (
  echo No encuentro index.html. Pone iniciador.bat en la misma carpeta que server.js e index.html.
  pause
  exit /b
)

echo Iniciando Ampere Ascent en http://localhost:3000
echo Para cerrar el servidor, cerra esta ventana o apreta Ctrl+C.
echo.
start "" cmd /c "timeout /t 2 >nul & start http://localhost:3000"

:run
node server.js
set EC=%errorlevel%
echo.
if "%EC%"=="0" goto fin
if "%EC%"=="2" goto ocupado
echo El servidor se cayo (codigo %EC%). Reiniciando en 3 segundos... (cerra la ventana para cancelar)
timeout /t 3 >nul
goto run

:ocupado
echo El puerto 3000 ya esta en uso. Probablemente ya hay otro servidor abierto.
echo Cerra la otra ventana del servidor y volve a ejecutar este archivo.
pause
exit /b

:fin
echo El servidor se detuvo.
pause
