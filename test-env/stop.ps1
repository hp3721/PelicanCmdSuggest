param([switch] $DeleteData)

$ErrorActionPreference = 'Stop'
$arguments = @('compose', '-f', (Join-Path $PSScriptRoot 'compose.yml'), '--profile', 'wings', 'down')
if ($DeleteData) {
    $arguments += '--volumes'
}

& docker @arguments
if ($LASTEXITCODE -ne 0) {
    throw "docker compose down failed with exit code $LASTEXITCODE"
}

