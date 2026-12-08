$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$config = Get-Content -Raw -Encoding UTF8 (Join-Path $root "klipby.json") | ConvertFrom-Json
$data = [IO.Path]::GetFullPath($config.data)
$pidFile = Join-Path $data "host.pid"
if (!(Test-Path $pidFile)) { Write-Output "Klipby detenido."; return }
$serverId = [int](Get-Content $pidFile)
$proc = Get-Process -Id $serverId -ErrorAction SilentlyContinue
if (!$proc -or $proc.ProcessName -ne "node") { throw "El proceso registrado ya no existe." }
$signal = Join-Path $data "stop-$serverId"
New-Item -ItemType File -Path $signal -Force | Out-Null
if (!$proc.WaitForExit(15000)) { throw "El servidor sigue activo. Revisa los registros." }
Write-Output "Klipby detenido."
