# Install-Latest.ps1 -- silently install the built TypoZen-Setup-<AppVersion>.exe and launch it.
#
#   powershell -ExecutionPolicy Bypass -File .\tools\Install-Latest.ps1
#
# ASCII only. Windows PowerShell 5.1 reads a BOM-less file as ANSI.

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$appCs = Join-Path $root 'TypoZen_App.cs'
$m = [regex]::Match([IO.File]::ReadAllText($appCs), 'AppVersion = "([\d.]+)"')
if (-not $m.Success) { throw "Could not read AppVersion from TypoZen_App.cs" }
$version = $m.Groups[1].Value

$setup = Join-Path $root "dist-installer\TypoZen-Setup-$version.exe"
if (-not (Test-Path -LiteralPath $setup)) {
    throw "Installer not found: $setup. Run Build-Installer.ps1 first."
}

& (Join-Path $PSScriptRoot 'Unload-Waiting.ps1')
Stop-Process -Name TypoZen -ErrorAction SilentlyContinue
Stop-Process -Name 'TypoZen-Setup-*' -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 500

$proc = Start-Process -FilePath $setup -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /TASKS="assocmd,assocepub"' -Wait -PassThru
if ($proc.ExitCode -ne 0) { throw "Installer exited with code $($proc.ExitCode)" }

$exe = Join-Path $env:LOCALAPPDATA 'Programs\TypoZen\TypoZen.exe'
$installed = (Get-Item -LiteralPath $exe).VersionInfo.FileVersion
Write-Host "Installed version: $installed"
Start-Process -FilePath $exe
