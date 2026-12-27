# Build-Installer.ps1 -- compile the double-click installer from dist\.
#
#   .\tools\Build-Installer.ps1        -> dist-installer\TypoZen-Setup-<version>.exe
#
# The zip is not an install: it leaves the user to unzip it somewhere and find the exe,
# with no Start Menu entry and no way to remove it. This produces a normal Windows
# installer for the same payload. It does NOT remove the "Windows protected your PC"
# warning -- that needs a signing certificate, and the Store build is the only route
# that avoids it today.
#
# Requires Inno Setup 6:  winget install JRSoftware.InnoSetup
#
# ASCII only. Windows PowerShell 5.1 reads a BOM-less file as ANSI.

param([switch]$Quick)      # only Quick-Install.ps1 passes it, straight after a build that passed its checks
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'Use-Build-Tools.ps1')

if (-not $Quick) {
# --- the build's own check, on what is about to be packaged: 20 seconds, over is a failure ---
& node (Join-Path $root 'tests\version-smoke.mjs')
if ($LASTEXITCODE -ne 0) { throw "Version smoke failed: no installer built." }
# The review for code that should have reused what there was (docs/releasing.md, What to test).
& node (Join-Path $root 'tests\reuse-review.mjs') --check
if ($LASTEXITCODE -ne 0) { throw "The reuse review is missing or out of date: no installer built." }
}

# Random testing on every installer, by risk (Ed, 2026-12-27; docs/testing-strategy.md): a minute at least of the real
# app, mostly on what changed, and random editing for 1 to 5 minutes when the editing code changed. New moves each time.
# Quick leaves the use of the app out unless what changed could lose text (Ed, 2026-12-27). Random editing decides that itself.
& node (Join-Path $root 'tests\edit-fuzz-all.mjs')
if ($LASTEXITCODE -ne 0) { throw "Random editing failed: no installer built." }
$env:RUN_APP_E2E = '1'; $env:RANDOM_SECONDS = ''; $env:TYPOZEN_EXE = ''
if ($Quick) { & node (Join-Path $root 'tests\app-chaos-fuzz.mjs') --check }
if (-not $Quick -or $LASTEXITCODE -ne 0) { & node (Join-Path $root 'tests\app-chaos-fuzz.mjs') --random }
if ($LASTEXITCODE -ne 0) { throw "Random use of the app failed, or a TypoZen window is open: no installer built." }

# --- the compiler -----------------------------------------------------------------
$candidates = @(
    (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'),
    (Join-Path $env:ProgramFiles 'Inno Setup 6\ISCC.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'),
    $env:TYPOZEN_ISCC
)
$iscc = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $iscc) {
    throw "Inno Setup 6 not found. Install it with:  winget install JRSoftware.InnoSetup"
}

# --- the version, from the one place that defines it -------------------------------
$appCs = Join-Path $root 'TypoZen_App.cs'
$m = [regex]::Match((Get-Content $appCs -Raw), 'AppVersion\s*=\s*"([0-9.]+)"')
if (-not $m.Success) { throw "Could not read AppVersion from TypoZen_App.cs" }
$version = $m.Groups[1].Value

# --- refuse to package a stale dist\ ------------------------------------------------
# Build-Portable.ps1 assembles dist\ from the PROJECT ROOT -- the compile output, not the
# bin\ staging copy. Right after a build the two are identical bytes, but nothing enforces
# that, so the version check below is what stops a dist\ left over from an older build
# being packaged and shipped as this one.
$distExe = Join-Path $root 'dist\TypoZen.exe'
if (-not (Test-Path $distExe)) {
    throw "dist\TypoZen.exe not found. Run .\tools\Build-Portable.ps1 first."
}
$distVersion = (Get-Item $distExe).VersionInfo.FileVersion
if ($distVersion -notlike "$version*") {
    throw "dist\ holds v$distVersion but the source says $version. Run .\tools\Build-Portable.ps1 first."
}

Write-Host ""
Write-Host "Building the installer for TypoZen $version" -ForegroundColor Cyan
Write-Host "  compiler: $iscc"
Write-Host "  payload : dist\ (v$distVersion)"

$iss = Join-Path $PSScriptRoot 'TypoZen.iss'
& $iscc "/DAppVersion=$version" $iss | Where-Object { $_ -match 'Error|Warning|Successful|Compile' }
if ($LASTEXITCODE -ne 0) { throw "ISCC failed with exit code $LASTEXITCODE" }

$out = Join-Path $root ("dist-installer\TypoZen-Setup-$version.exe")
if (-not (Test-Path $out)) { throw "ISCC reported success but $out is missing" }
$mb = [math]::Round((Get-Item $out).Length / 1MB, 1)
$sha = (Get-FileHash $out -Algorithm SHA256).Hash

Write-Host ""
Write-Host "  $out" -ForegroundColor Green
Write-Host "  $mb MB"
Write-Host "  SHA256 $sha"
Write-Host ""
Write-Host "Per-user install (no UAC prompt), into %LocalAppData%\Programs\TypoZen."
Write-Host "Unsigned: first run still shows SmartScreen. Settings are left behind on uninstall."
Write-Host ""
