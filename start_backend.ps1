param(
    [int]$Port = $(if ($env:PORT) { [int]$env:PORT } else { 3000 }),
    [string]$BindHost = "127.0.0.1"
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ProjectRoot

$PythonExe = Join-Path $ProjectRoot "venv\Scripts\python.exe"
if (-not (Test-Path $PythonExe)) {
    Write-Error "Virtual environment python not found at: $PythonExe"
    exit 1
}

Write-Host "Starting GROW2GAIN_SIMPLE backend on http://${BindHost}:${Port} ..."
& $PythonExe -m uvicorn main:app --host $BindHost --port $Port
exit $LASTEXITCODE
