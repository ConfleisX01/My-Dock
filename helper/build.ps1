$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

# Cierra procesos del helper que estén bloqueando los archivos de bin\
# (si el dock sigue abierto, Electron los relanza: ciérralo antes de compilar)
$running = Get-Process -Name "NotificationHelper" -ErrorAction SilentlyContinue
if ($running) {
    Write-Host "Cerrando $(@($running).Count) proceso(s) de NotificationHelper..." -ForegroundColor Yellow
    $running | Stop-Process -Force
    Start-Sleep -Milliseconds 500
}

dotnet publish -c Release -r win-x64 --self-contained false -o "$PSScriptRoot\bin"

if ($LASTEXITCODE -ne 0) {
    throw "dotnet publish falló (código $LASTEXITCODE). Cierra el dock y vuelve a intentarlo."
}

Write-Host ""
Write-Host "Helper compilado en: $PSScriptRoot\bin" -ForegroundColor Green
Write-Host "Si ya registraste la identidad antes, no necesitas repetirlo. Inicia el dock con: npm run desktop"