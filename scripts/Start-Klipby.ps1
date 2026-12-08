$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    $config = Get-Content -Raw -Encoding UTF8 ".\klipby.json" | ConvertFrom-Json
    $data = [IO.Path]::GetFullPath($config.data)
    if (!(Test-Path ".\apps\web\dist\index.html")) { throw "Ejecuta npm run build primero." }
    if (!(Test-Path $data)) { throw "Ejecuta npm run setup primero." }
    $pidFile = Join-Path $data "host.pid"
    if (Test-Path $pidFile) {
        $hostProcess = Get-Process -Id ([int](Get-Content $pidFile)) -ErrorAction SilentlyContinue
        if ($hostProcess -and $hostProcess.ProcessName -eq "node") { throw "Klipby ya tiene un proceso activo." }
    }
    $node = (Get-Command node.exe -CommandType Application).Source
    $log = Join-Path $data "host-error.log"
    $proc = Start-Process -FilePath $node -ArgumentList "apps/server/src/main.ts" -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardError $log -RedirectStandardOutput (Join-Path $data "host.log")
    for ($i = 0; $i -lt 50; $i++) {
        if ($proc.HasExited) { throw "Error de inicio. Revisa $log" }
        if ((Test-Path $pidFile) -and ([int](Get-Content $pidFile) -eq $proc.Id)) {
            Write-Output "Klipby disponible en $($config.origin)"
            return
        }
        Start-Sleep -Milliseconds 200
    }
    throw "El servidor no confirmo el arranque. Revisa $log"
} finally {
    Pop-Location
}
