#requires -Version 7.0
$ErrorActionPreference = 'Stop'
$utf8 = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8
if ([Console]::InputEncoding.WebName -ne 'utf-8' -or [Console]::OutputEncoding.WebName -ne 'utf-8' -or $OutputEncoding.WebName -ne 'utf-8') { throw 'UTF-8 required' }

$kit = Join-Path $PSScriptRoot 'Charakuru'
if (!(Test-Path -LiteralPath (Join-Path $kit 'server-studio.mjs'))) { throw 'Run python install.py first.' }
$port = if ($env:PORT) { [int]$env:PORT } else { 8766 }
$url = "http://127.0.0.1:$port"
function Read-App {
    try { Invoke-RestMethod -Uri "$url/api/app" -NoProxy -TimeoutSec 2 } catch { $null }
}
$app = Read-App
if (!$app) {
    $logs = Join-Path $PSScriptRoot 'local'
    New-Item -Path $logs -ItemType Directory -Force | Out-Null
    $service = Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList 'server.mjs' -WorkingDirectory $kit -WindowStyle Hidden -PassThru -RedirectStandardOutput "$logs/server.log" -RedirectStandardError "$logs/server.err"
    $service.PriorityClass = 'BelowNormal'
    for ($i = 0; $i -lt 40; $i++) {
        if ($service.HasExited) { throw "Charakuru exited. See $logs/server.err" }
        Start-Sleep -Milliseconds 200
        $app = Read-App
        if ($app) { break }
    }
    "PID $($service.Id)"
}
if ($app.appRoot -ne $kit) { throw "Could not verify this installation on port $port. Check PORT and the server log." }
"$url/app/"
