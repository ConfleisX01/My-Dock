# Registra un "sparse package" para que NotificationHelper.exe tenga identidad de paquete.
# Requisito: Modo de desarrollador activado (Configuración > Sistema > Para programadores).
param(
    [string]$ExternalLocation = (Join-Path $PSScriptRoot "bin")
)

if ($PSVersionTable.PSEdition -eq "Core") {
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File $PSCommandPath -ExternalLocation $ExternalLocation
    return
}

$ErrorActionPreference = "Stop"
$manifest = Join-Path $PSScriptRoot "AppxManifest.xml"
$exe = Join-Path $ExternalLocation "NotificationHelper.exe"

if (-not (Test-Path $exe)) {
    throw "No existe $exe. Ejecuta primero .\build.ps1"
}

# Quita un registro anterior (si existe)
Get-AppxPackage -Name "MyDock.NotificationHelper" | Remove-AppxPackage

Add-AppxPackage -Register $manifest -ExternalLocation $ExternalLocation

Write-Host ""
Write-Host "Identidad registrada para: $exe" -ForegroundColor Green
Write-Host "Ya puedes iniciar tu dock con: npm run desktop"