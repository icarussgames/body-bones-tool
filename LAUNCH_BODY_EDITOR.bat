@echo off
setlocal
cd /d "%~dp0"
title body-bones-tool

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js no esta instalado o no esta en el PATH.
  echo Instala Node.js LTS desde https://nodejs.org/ y vuelve a ejecutar este archivo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Instalando dependencias por primera vez...
  call npm.cmd install
  if errorlevel 1 (
    echo [ERROR] Fallo npm install.
    pause
    exit /b 1
  )
)

echo.
echo ========================================================
echo   body-bones-tool  (http://localhost:5173)
echo   Cierra esta ventana o presiona Ctrl+C para detenerlo.
echo ========================================================
echo.

call npm.cmd run dev -- --open
if errorlevel 1 (
  echo.
  echo [ERROR] El servidor termino con un error.
  pause
)
