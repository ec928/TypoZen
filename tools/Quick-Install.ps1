# Quick-Install.ps1 -- a small change onto this PC, with the last number of the version one higher.
#
#   .\tools\Quick-Install.ps1 "What changed"      0.40.0 -> 0.40.1: built, checked, installed, and committed to the local
#                                                 master as "0.40.1 What changed". A minute and a half.
#
# Only x.y.Z goes up (Ed, 2026-12-27), so the copy in use can be told apart. A new x or y, and every public release,
# goes the whole way (docs/releasing.md). The build's quick checks run as always. Random testing runs only when what
# changed could lose text: editing, Word files, opening, saving and recovery. Every quick install is
# committed (Ed, 2026-12-28), so master always has the copy in use. Nothing is tagged or sent.
#
# ASCII only. Windows PowerShell 5.1 reads a BOM-less file as ANSI.

param([Parameter(Mandatory = $true)][string]$Message)       # the first line without the version; more lines may follow
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$open = @(Get-CimInstance Win32_Process -Filter "Name='TypoZen.exe'" | Where-Object { $_.CommandLine -notmatch '--waiting' })
if ($open.Count) { throw "TypoZen is open. Close it first; nothing was changed." }

# --- it ends in a commit: what would stop that is said now, before anything is done ---
$branch = (& git branch --show-current)
if ($branch -ne 'master') { throw "On the branch '$branch': a quick install is committed to master. Nothing was changed." }
$new = @(& git ls-files --others --exclude-standard)
if ($new.Count) { throw "New files git does not know: $($new -join ', '). 'git add' those that belong in, move the others away. Nothing was changed." }

# --- the version: one patch up from the one in the source ---------------------------
$appCs = Join-Path $root 'TypoZen_App.cs'
$was = [IO.File]::ReadAllText($appCs)
$m = [regex]::Match($was, 'AppVersion = "(\d+)\.(\d+)\.(\d+)"')
if (-not $m.Success) { throw "Could not read AppVersion from TypoZen_App.cs" }
$x, $y, $z = 1..3 | ForEach-Object { [int]$m.Groups[$_].Value }
$released = (& git describe --tags --abbrev=0 --match 'v[0-9]*').Trim()
if ($released -notmatch "^v$x\.$y\.\d+$") { throw "$x.$y is not released yet (the last is $released): a new x or y goes the whole way, docs/releasing.md." }
$version = "$x.$y.$($z + 1)"
Write-Host "Quick install: $x.$y.$z -> $version" -ForegroundColor Cyan
[IO.File]::WriteAllText($appCs, $was.Replace($m.Value, "AppVersion = `"$version`""), (New-Object Text.UTF8Encoding($false)))

try {
    & (Join-Path $root 'Build_TypoZen_NoTest.ps1')
    if ($LASTEXITCODE -ne 0) { throw "The build or its quick checks failed." }
    & (Join-Path $PSScriptRoot 'Build-Portable.ps1')
    & (Join-Path $PSScriptRoot 'Build-Installer.ps1') -Quick
}
catch {
    # The number is only used up by a build that is good.
    [IO.File]::WriteAllText($appCs, $was, (New-Object Text.UTF8Encoding($false)))
    Write-Host "Not installed, and the version is $x.$y.$z again." -ForegroundColor Red
    throw
}

# --- install, and look at what is there --------------------------------------------
# Through WMI: started from the Claude app, an installer writes its registry entries where only that app sees them.
function Invoke-Outside([string]$command, [int]$seconds) {
    $p = Invoke-CimMethod Win32_Process -MethodName Create -Arguments @{ CommandLine = $command }
    if ($p.ReturnValue -ne 0) { throw "Could not start: $command" }
    $until = (Get-Date).AddSeconds($seconds)
    while (Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue) {
        if ((Get-Date) -gt $until) { throw "Took longer than $seconds seconds: $command" }
        Start-Sleep -Milliseconds 300
    }
}
& (Join-Path $PSScriptRoot 'Unload-Waiting.ps1')
Invoke-Outside "`"$root\dist-installer\TypoZen-Setup-$version.exe`" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /TASKS=`"assocmd,assocepub`"" 90
$out = Join-Path $root 'dist-installer\verify-install.txt'
Remove-Item $out -ErrorAction SilentlyContinue
Invoke-Outside "powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSScriptRoot\Verify-Installed.ps1`" -Out `"$out`" -Version $version" 60
$said = @(Get-Content $out)
$said | ForEach-Object { Write-Host "  $_" }
if ($said[-1] -ne 'ALL RIGHT') { throw "TypoZen $version was installed, but not everything is as it should be. See above." }
Copy-Item (Join-Path $root 'dist\*') (Join-Path $root 'bin') -Recurse -Force       # the staging copy is the one in use
Write-Host "TypoZen $version is installed." -ForegroundColor Green

# --- and into the local master, by whoever made the last commit ---------------------
$env:GIT_AUTHOR_NAME = $env:GIT_COMMITTER_NAME = (& git log -1 --format=%an)
$env:GIT_AUTHOR_EMAIL = $env:GIT_COMMITTER_EMAIL = (& git log -1 --format=%ae)
$text = [IO.Path]::GetTempFileName()
[IO.File]::WriteAllText($text, "$version $Message`n", (New-Object Text.UTF8Encoding($false)))
$ErrorActionPreference = 'Continue'         # git talks on the error stream when nothing is wrong
& git add -u
& git commit -q -F $text
$failed = $LASTEXITCODE
Remove-Item $text
if ($failed) { throw "TypoZen $version is installed, but it could not be committed. See above." }
Write-Host "Committed to master: $(& git log -1 --format='%h %s')" -ForegroundColor Green
