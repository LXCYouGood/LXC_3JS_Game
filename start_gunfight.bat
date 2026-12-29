@echo off
setlocal EnableExtensions EnableDelayedExpansion

set "ROOT=%~dp0"
set "PIDFILE=%ROOT%temp\gunfight-server.pid"
if not exist "%ROOT%temp" mkdir "%ROOT%temp" >nul 2>&1

if exist "%PIDFILE%" (
  echo [GUNFIGHT] checking previous game service ...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$pidFile='%PIDFILE%'; if (Test-Path $pidFile) { $id=Get-Content $pidFile | Select-Object -First 1; $p=Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -eq [int]$id }; if ($p -and $p.CommandLine -match 'server[\\/]server[.]mjs') { Write-Host ('[GUNFIGHT] stopping game service PID ' + $id); Stop-Process -Id ([int]$id) -Force; Start-Sleep -Seconds 1 }; Remove-Item $pidFile -Force -ErrorAction SilentlyContinue }"
)

echo [GUNFIGHT] starting or reloading game service ...
start "GUNFIGHT SERVER" /D "%ROOT%" cmd /k node "server\server.mjs"
echo [GUNFIGHT] server console opened. Browse http://127.0.0.1:8787/
endlocal
