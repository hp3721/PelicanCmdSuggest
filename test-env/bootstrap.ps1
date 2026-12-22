$ErrorActionPreference = 'Stop'

$ComposeFile = Join-Path $PSScriptRoot 'compose.yml'
$AdminEmail = 'admin@example.test'
$AdminUsername = 'admin'
$AdminPassword = 'pelican-test-password'
$Project = if ($env:PCS_PROJECT) { $env:PCS_PROJECT } else { 'pelican-cmd-suggest-test' }
if ($Project -eq 'pcs-e2e' -and $env:OS -eq 'Windows_NT') {
    $env:PCS_WINGS_HOST = 'host-gateway'
}
$WingsDataPath = "/var/lib/docker/volumes/$Project-wings-data/_data"

function Invoke-Compose {
    & docker compose -f $ComposeFile @args
    if ($LASTEXITCODE -ne 0) {
        throw "docker compose failed with exit code $LASTEXITCODE"
    }
}

Write-Host 'Starting MariaDB, Redis, and the Pelican Panel...'
Invoke-Compose --profile wings stop wings
Invoke-Compose up -d --build database cache panel

Write-Host 'Waiting for the Panel health check...'
$deadline = (Get-Date).AddMinutes(5)
do {
    $health = (& docker inspect --format '{{.State.Health.Status}}' "$Project-panel-1" 2>$null)
    if ($health -eq 'healthy') { break }
    if ((Get-Date) -ge $deadline) {
        Invoke-Compose logs --tail=150 panel
        throw 'Timed out waiting for the Panel.'
    }
    Start-Sleep -Seconds 3
} while ($true)

Write-Host 'Running database seeds...'
Invoke-Compose exec -T panel php artisan migrate --force --seed

$userExists = (& docker compose -f $ComposeFile exec -T panel php artisan tinker --execute="echo \App\Models\User::where('email', '$AdminEmail')->exists() ? 'yes' : 'no';" | Out-String).Trim()
if ($LASTEXITCODE -ne 0) {
    throw 'Could not query the local Panel user.'
}
if ($userExists -ne 'yes') {
    Write-Host 'Creating the local administrator...'
    Invoke-Compose exec -T panel php artisan p:user:make --email=$AdminEmail --username=$AdminUsername --password=$AdminPassword --admin=1
}

Write-Host 'Installing the command-suggestion Panel plugin...'
& docker compose -f $ComposeFile exec -T panel php artisan p:plugin:install pelican-cmd-suggest
if ($LASTEXITCODE -ne 0) {
    throw 'The Panel plugin installer failed.'
}

$nodeExists = (& docker compose -f $ComposeFile exec -T panel php artisan tinker --execute="echo \App\Models\Node::where('name', 'Local Docker Wings')->exists() ? 'yes' : 'no';" | Out-String).Trim()
if ($LASTEXITCODE -ne 0) {
    throw 'Could not query the local Wings node.'
}
if ($nodeExists -ne 'yes') {
    Write-Host 'Creating the local Wings node...'
    Invoke-Compose exec -T panel php artisan p:node:make `
        --name='Local Docker Wings' `
        --description='Disposable PelicanCmdSuggest integration node' `
        --fqdn=pelican-wings.localhost `
        --public=1 `
        --scheme=http `
        --proxy=0 `
        --maintenance=0 `
        --maxMemory=8192 `
        --overallocateMemory=0 `
        --maxDisk=20480 `
        --overallocateDisk=0 `
        --maxCpu=400 `
        --overallocateCpu=0 `
        --uploadSize=256 `
        --daemonListeningPort=8089 `
        --daemonConnectingPort=8089 `
        --daemonSFTPPort=2022 `
        --daemonSFTPAlias= `
        --daemonBase=$WingsDataPath
}

# Panel and Wings share one network namespace in this local stack. The browser
# and Panel can therefore use the same loopback hostname and port without a
# public wildcard-DNS service or a hosts-file edit.
Invoke-Compose exec -T panel php artisan tinker --execute="`$node=\App\Models\Node::where('name','Local Docker Wings')->firstOrFail(); `$node->update(['fqdn'=>'pelican-wings.localhost','daemon_listen'=>8089,'daemon_connect'=>8089]);"

Write-Host 'Creating a Minecraft allocation if necessary...'
Invoke-Compose exec -T panel php artisan tinker --execute="`$node=\App\Models\Node::where('name','Local Docker Wings')->firstOrFail(); \App\Models\Allocation::firstOrCreate(['node_id'=>`$node->id,'ip'=>'0.0.0.0','port'=>25565],['ip_alias'=>'127.0.0.1']);"

Write-Host 'Generating Wings config from the Panel node...'
$nodeId = (& docker compose -f $ComposeFile exec -T panel php artisan tinker --execute="echo \App\Models\Node::where('name', 'Local Docker Wings')->value('id');" | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or -not $nodeId) {
    throw 'Could not determine the local Wings node ID.'
}
Invoke-Compose exec -T --user root panel sh -lc "php artisan p:node:configuration $nodeId --format=yaml > /wings-config/config.yml"
Invoke-Compose exec -T --user root panel php /test-env/configure-wings.php /wings-config/config.yml

Write-Host 'Starting Wings...'
Invoke-Compose --profile wings up -d wings

Write-Host ''
Write-Host 'Pelican is available at http://localhost:8088'
Write-Host "Login: $AdminEmail / $AdminPassword"
Write-Host 'Use test-env/stop.ps1 to stop it, or add -DeleteData to remove test volumes.'
