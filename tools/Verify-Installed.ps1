# Verify-Installed.ps1 -- is the installed TypoZen the one in dist\? Run by Quick-Install.ps1, in a process of its own
# started through WMI, so that it reads the registry Windows reads. Its last line is ALL RIGHT, or WRONG.
#
# ASCII only. Windows PowerShell 5.1 reads a BOM-less file as ANSI.
param([string]$Out, [string]$Version)
$dist = Join-Path (Split-Path -Parent $PSScriptRoot) 'dist'
$app = Join-Path $env:LOCALAPPDATA 'Programs\TypoZen'
$lines = @(); $wrong = 0
$skip = 'debug.log', 'perf.log', 'TypoZen_Template.runtime.html', 'TypoZen_Template_Test.html', 'TypoZen.pdb'      # TypoZen.iss, Excludes
$files = @(Get-ChildItem $dist -Recurse -File | Where-Object { $skip -notcontains $_.Name })
foreach ($f in $files) {
    $there = Join-Path $app $f.FullName.Substring($dist.Length + 1)
    if (-not (Test-Path $there) -or (Get-FileHash $there).Hash -ne (Get-FileHash $f.FullName).Hash) { $wrong++; if ($wrong -le 5) { $lines += "differs: $($f.Name)" } }
}
$lines += "files: $($files.Count), different: $wrong"
$exe = (Get-Item (Join-Path $app 'TypoZen.exe')).VersionInfo.FileVersion
$lines += "version of the program: $exe"; if ($exe -ne "$Version.0") { $wrong++ }
$entry = @(Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' | ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object { $_.DisplayName -like 'TypoZen*' } | ForEach-Object DisplayVersion)
$lines += "version in Windows' list of apps: $($entry -join ', ')"; if ($entry -notcontains $Version) { $wrong++ }
$lnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\TypoZen.lnk'
$to = if (Test-Path $lnk) { (New-Object -ComObject WScript.Shell).CreateShortcut($lnk).TargetPath } else { 'none' }
$lines += "the Start menu opens: $to"; if ($to -ne (Join-Path $app 'TypoZen.exe')) { $wrong++ }
$lines += $(if ($wrong -or -not $files.Count) { 'WRONG' } else { 'ALL RIGHT' })
$lines | Set-Content -Path $Out -Encoding ascii
