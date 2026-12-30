# Test-Installer.ps1 -- prove the installer installs and uninstalls cleanly.
#
# Run by tools\Release.ps1 when TypoZen.iss changed, before the real install: the two share one entry in Windows' list of
# apps, and this ends by removing it.
#
# Installs silently into a scratch folder, hash-compares every installed file against
# bin\, checks that the optional tasks stayed off, then uninstalls and checks the
# machine is as it was. Takes about 15 seconds.
#
# THE START MENU SHORTCUT IS NOT OPTIONAL AND CANNOT BE REDIRECTED.
# [Icons] writes to {autoprograms}, which is the real per-user Start Menu no matter what
# /DIR says, and setup silently overwrites whatever is already there. /NOICONS does not
# prevent it -- that switch only ticks the "don't create a Start Menu folder" box on the
# wizard page this script's installer disables. A test run therefore clobbers the
# developer's own TypoZen shortcut and the uninstall then deletes it. Found the hard way
# on 2026-09-15: the shortcut had to be rebuilt by hand from the sibling apps' pattern.
# Hence the backup and restore below. Do not remove it.
#
# ASCII only. Windows PowerShell 5.1 reads a BOM-less file as ANSI.

param([Parameter(Mandatory = $true)][string]$Setup, [Parameter(Mandatory = $true)][string]$Version)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

$scratch = Join-Path $env:TEMP ("TypoZenInstallerTest_" + [Guid]::NewGuid().ToString('N').Substring(0,8))
$target  = Join-Path $scratch 'install'
$log     = Join-Path $scratch 'setup.log'
New-Item -ItemType Directory -Path $scratch -Force | Out-Null

# --- preserve the developer's own Start Menu shortcut (see the note above) -----------
$smLnk  = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\TypoZen.lnk'
$smSave = Join-Path $scratch 'TypoZen.lnk.bak'
$hadLnk = Test-Path $smLnk
if ($hadLnk) { Copy-Item $smLnk $smSave -Force }
# The same for what the uninstall takes away from the TypoZen in use: its entry in Windows' list of apps, and Fast Start.
$appsKey = 'HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\{8E5C0A4C-3D8E-4C2B-9B1A-7F2D6E4A55C1}_is1'
$appsSave = Join-Path $scratch 'apps-entry.reg'
$hadApps = Test-Path "Registry::$appsKey"
if ($hadApps) { & reg.exe export $appsKey $appsSave /y | Out-Null; if ($LASTEXITCODE) { throw 'Could not save the entry in the list of apps. Nothing was tried.' } }
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$fastStart = (Get-ItemProperty $runKey -ErrorAction SilentlyContinue).TypoZen

# --- snapshot what the optional tasks would touch, BEFORE installing ------------------
# Asking "does a desktop TypoZen.lnk exist" after the install proves nothing: the
# developer already has one, pointing at their own build, so the check passed no matter
# what setup did. Record the prior state and assert nothing changed instead.
function Snapshot {
    $dk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'TypoZen.lnk'
    [pscustomobject]@{
        DesktopLnk = if (Test-Path $dk) { (Get-Item $dk).LastWriteTimeUtc.Ticks } else { 0 }
        MdProgid   = Test-Path 'HKCU:\Software\Classes\TypoZen.Document'
        EpubProgid = Test-Path 'HKCU:\Software\Classes\TypoZen.Book'
        MdOpenWith = $null -ne (Get-ItemProperty 'HKCU:\Software\Classes\.md\OpenWithProgids' -Name 'TypoZen.Document' -ErrorAction SilentlyContinue)
    }
}
$before = Snapshot

$fail = 0
function Check($label, $ok, $detail) {
    $mark = if ($ok) { 'ok  ' } else { 'FAIL'; }
    if (-not $ok) { $script:fail++ }
    Write-Host ("  {0}  {1,-22} {2}" -f $mark, $label, $detail) -ForegroundColor $(if ($ok) { 'DarkGray' } else { 'Red' })
}

try {
    Write-Host ""
    Write-Host "Testing TypoZen-Setup-$version.exe" -ForegroundColor Cyan

    $p = Start-Process -FilePath $setup -Wait -PassThru -ArgumentList @(
        '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/TASKS=""',
        "/DIR=`"$target`"", "/LOG=`"$log`"")
    Check 'setup exit code' ($p.ExitCode -eq 0) $p.ExitCode

    # every installed file byte-identical to the payload that was proven in bin\
    $bin = Join-Path $root 'bin'
    $expected = Get-ChildItem $bin -Recurse -File | ForEach-Object { $_.FullName.Substring($bin.Length + 1) }

    $bad = @()
    foreach ($rel in $expected) {
        $there = Join-Path $target $rel
        if (-not (Test-Path $there)) { $bad += "$rel (missing)"; continue }
        if ((Get-FileHash (Join-Path $bin $rel) -Algorithm SHA256).Hash -ne
            (Get-FileHash $there -Algorithm SHA256).Hash) { $bad += "$rel (differs)" }
    }
    Check 'payload' ($bad.Count -eq 0) "$($expected.Count) files$(if ($bad.Count) { ' -- ' + ($bad -join ', ') })"

    # a stale artefact or a debug symbol reaching an install is a shipping bug
    $extra = Get-ChildItem $target -Recurse -File |
        ForEach-Object { $_.FullName.Substring($target.Length + 1) } |
        Where-Object { $expected -notcontains $_ -and $_ -notlike 'unins*' }
    Check 'no extra files' ($extra.Count -eq 0) $(if ($extra.Count) { $extra -join ', ' } else { 'uninstaller only' })

    # /TASKS="" asked for none of the optional work -- nothing may have MOVED
    $after = Snapshot
    Check 'desktop icon'  ($after.DesktopLnk -eq $before.DesktopLnk) 'unchanged'
    Check '.md progid'    ($after.MdProgid   -eq $before.MdProgid)   'unchanged'
    Check '.epub progid'  ($after.EpubProgid -eq $before.EpubProgid) 'unchanged'
    Check '.md open-with' ($after.MdOpenWith -eq $before.MdOpenWith) 'unchanged'

    # the entry Windows shows in Settings -> Apps
    $key = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' |
        Where-Object { (Get-ItemProperty $_.PSPath).DisplayName -like 'TypoZen*' }
    if ($key) {
        $v = Get-ItemProperty $key.PSPath
        Check 'uninstall entry' ($v.DisplayVersion -eq $version) "$($v.DisplayName) / $($v.Publisher)"
    } else { Check 'uninstall entry' $false 'not registered' }

    # and it must come back off
    $unins = Get-ChildItem $target -Filter 'unins*.exe' | Select-Object -First 1
    $u = Start-Process -FilePath $unins.FullName -Wait -PassThru -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART'
    Start-Sleep -Milliseconds 1500
    Check 'uninstall exit code' ($u.ExitCode -eq 0) $u.ExitCode
    Check 'files removed' (-not (Test-Path $target)) $(if (Test-Path $target) { (Get-ChildItem $target -Recurse -File).Name -join ', ' } else { 'clean' })
    $still = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' |
        Where-Object { (Get-ItemProperty $_.PSPath).DisplayName -like 'TypoZen*' }
    Check 'registry removed' (-not $still) 'clean'
}
finally {
    if ($hadLnk) {
        Copy-Item $smSave $smLnk -Force
        Write-Host "  restored the Start Menu shortcut" -ForegroundColor DarkGray
    }
    if ($hadApps) { cmd /c "reg import `"$appsSave`" >nul 2>&1" }
    if ($fastStart) { Set-ItemProperty $runKey -Name TypoZen -Value $fastStart }
    Remove-Item $scratch -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ""
if ($fail) { throw "The installer is not right: $fail check(s) failed. See above." }
Write-Host "Installer verified." -ForegroundColor Green
Write-Host ""
