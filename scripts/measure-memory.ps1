# Memoria del dock con todos sus procesos: la app, WebView2, el helper .NET y el servicio de la
# luz Hue. Solo lee: no cierra ni cambia nada.
#
#   .\scripts\measure-memory.ps1            # el de desarrollo y el instalado, si están abiertos
#   .\scripts\measure-memory.ps1 -Muestras 10   # media de 10 lecturas (una por segundo)
#
# "Privada" es la columna "Memoria (espacio de trabajo privado)" del Administrador de tareas.
param(
    [int]$Muestras = 5
)

$ErrorActionPreference = "Stop"

# Raíces: el ejecutable principal de cada dock abierto
function Get-DockRoots {
    $all = Get-CimInstance Win32_Process

    $roots = @()
    foreach ($p in $all) {
        if ($p.Name -eq "my-dock.exe") {
            $kind = if ($p.ExecutablePath -like "*\target\*") { "Desarrollo" } else { "Instalado" }
            $roots += [pscustomobject]@{ Version = $kind; Id = [int]$p.ProcessId }
        }
    }
    return @{ Roots = $roots; All = $all }
}

# El proceso y todos sus descendientes
function Get-Tree([int]$rootId, $all) {
    $ids = [System.Collections.Generic.List[int]]::new()
    $ids.Add($rootId)
    for ($i = 0; $i -lt $ids.Count; $i++) {
        foreach ($p in $all) {
            if ([int]$p.ParentProcessId -eq $ids[$i] -and -not $ids.Contains([int]$p.ProcessId)) { $ids.Add([int]$p.ProcessId) }
        }
    }
    return $ids
}

$found = Get-DockRoots
if ($found.Roots.Count -eq 0) {
    Write-Host "No hay ningún dock abierto." -ForegroundColor Yellow
    return
}

$trees = foreach ($root in $found.Roots) {
    [pscustomobject]@{ Version = $root.Version; Ids = Get-Tree $root.Id $found.All }
}

$totals = @{}
for ($s = 0; $s -lt $Muestras; $s++) {
    $perf = @{}
    foreach ($row in Get-CimInstance Win32_PerfFormattedData_PerfProc_Process) { $perf[[int]$row.IDProcess] = $row }
    foreach ($tree in $trees) {
        $private = 0; $ws = 0; $count = 0
        foreach ($id in $tree.Ids) {
            $row = $perf[$id]
            if ($row) { $private += [double]$row.WorkingSetPrivate; $ws += [double]$row.WorkingSet; $count++ }
        }
        if (-not $totals[$tree.Version]) { $totals[$tree.Version] = @{ Private = 0; WorkingSet = 0; Procesos = 0 } }
        $totals[$tree.Version].Private += $private
        $totals[$tree.Version].WorkingSet += $ws
        $totals[$tree.Version].Procesos = [math]::Max($totals[$tree.Version].Procesos, $count)
    }
    if ($s -lt $Muestras - 1) { Start-Sleep -Seconds 1 }
}

$trees | ForEach-Object {
    $t = $totals[$_.Version]
    $names = $_.Ids | ForEach-Object { $id = $_; ($found.All | Where-Object { [int]$_.ProcessId -eq $id }).Name } | Group-Object | ForEach-Object { "$($_.Name) x$($_.Count)" }
    [pscustomobject]@{
        Versión      = $_.Version
        Procesos     = $t.Procesos
        "Privada MB" = [math]::Round($t.Private / $Muestras / 1MB, 1)
        "Total MB"   = [math]::Round($t.WorkingSet / $Muestras / 1MB, 1)
        Detalle      = $names -join ", "
    }
} | Format-Table -AutoSize -Wrap
