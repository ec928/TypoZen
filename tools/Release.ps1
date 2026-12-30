# Release.ps1 -- the one way a change gets onto this PC, and out of it (docs/releasing.md).
#
#   .\tools\Release.ps1 -Quick "What changed"      a small change: 0.40.0 -> 0.40.1, about a minute
#   .\tools\Release.ps1 -Full 0.41.0               a release: the version given, with the release check, about three minutes
#   .\tools\Release.ps1 -Publish notes.md          sends the full release just installed to GitHub, and makes the Store package.
#                                                  Only when Ed says so
#
# Quick and Full are the same steps: the version, the build and its checks, the installer, installing it, a commit to the local
# master. Full has the longer checks and makes the zip. Nothing is tagged or sent before -Publish.
# Every check runs once for the same code: the commit hook asks tests\run-gate.mjs --passed.
#
# ASCII only. Windows PowerShell 5.1 reads a BOM-less file as ANSI.
param(
    [Parameter(Mandatory = $true, ParameterSetName = 'Quick')][string]$Quick,       # the first line without the version; more lines may follow
    [Parameter(Mandatory = $true, ParameterSetName = 'Full')][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Full,
    [Parameter(Mandatory = $true, ParameterSetName = 'Publish')][string]$Publish)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if ($Publish) { $Publish = (Resolve-Path $Publish).Path }
Set-Location $root
. (Join-Path $PSScriptRoot 'Use-Build-Tools.ps1')

# --- what would stop it is said now, before anything is done ------------------------
$open = @(Get-CimInstance Win32_Process -Filter "Name='TypoZen.exe'" | Where-Object { $_.CommandLine -notmatch '--waiting' })
if ($open.Count) { throw 'TypoZen is open. Close it first; nothing was changed.' }
$branch = (& git branch --show-current)
if ($branch -ne 'master') { throw "On the branch '$branch': a release is made on master. Nothing was changed." }
$new = @(& git ls-files --others --exclude-standard)
if ($new.Count) { throw "New files git does not know: $($new -join ', '). 'git add' those that belong in, move the others away. Nothing was changed." }

$appCs = Join-Path $root 'TypoZen_App.cs'
$was = [IO.File]::ReadAllText($appCs)
$m = [regex]::Match($was, 'AppVersion = "(\d+\.\d+\.\d+)"')
if (-not $m.Success) { throw 'Could not read AppVersion from TypoZen_App.cs' }
$now = [version]$m.Groups[1].Value
$released = [version](& git describe --tags --abbrev=0 --match 'v[0-9]*').Trim().Substring(1)
$made = Join-Path $root 'dist-installer'

function Invoke-Checked([string]$what, [scriptblock]$do) {
    # Git and gh talk on the error stream when nothing is wrong: only their exit code counts.
    $ErrorActionPreference = 'Continue'
    $global:LASTEXITCODE = 1        # stays, if the program is not there at all
    & $do
    if ($LASTEXITCODE) { throw "$what failed. See above." }
}

# ==== Publish ========================================================================
if ($Publish) {
    $tag = "v$now"
    $send = (Join-Path $made "TypoZen-$tag.zip"), (Join-Path $made "TypoZen-Setup-$now.exe")
    if ((& git log -1 --format=%s) -ne "Release $tag" -or @(& git status --porcelain).Count) { throw "The last commit is not 'Release $tag', or there are changes after it: run -Full first. Nothing was sent." }
    $send | Where-Object { -not (Test-Path $_) } | ForEach-Object { throw "$_ is missing: run -Full first. Nothing was sent." }
    Invoke-Checked 'Signing in to GitHub (gh auth login)' { gh auth status }
    # A tag on this very commit is a try that stopped half way, and is carried on with. gh refuses a release that is there already.
    $tagged = [bool](& git tag -l $tag)
    if ($tagged -and @(& git tag --points-at HEAD) -notcontains $tag) { throw "$tag is there already, on another commit. Nothing was sent." }

    # The Store package comes first: a fault in it is found while nothing has been sent.
    if (-not $tagged) { Invoke-Checked 'The tag' { git tag $tag } }
    try {
        & (Join-Path $PSScriptRoot 'Build-Msix.ps1')
        & (Join-Path $PSScriptRoot 'Test-Packaged.ps1')
    }
    catch { if (-not $tagged) { & git tag -d $tag; Write-Host 'Nothing was sent.' -ForegroundColor Red }; throw }

    Invoke-Checked 'Sending to GitHub' { git push --atomic origin master $tag }
    Invoke-Checked 'The GitHub release' { gh release create $tag @send --title "TypoZen $tag" --notes-file $Publish --verify-tag }
    $archive = Join-Path (Split-Path -Parent $root) 'Release Executables'
    if (Test-Path $archive) {
        Copy-Item $send[0] $archive
        Copy-Item (Join-Path $root 'dist-msix\TypoZen.msix') (Join-Path $archive "TypoZen-$tag.msix")
    }
    Write-Host "TypoZen $now is published. The Store package is dist-msix\TypoZen.msix." -ForegroundColor Green
    return
}

# ==== Quick and Full =================================================================
if ($Full) { $version = [version]$Full; $message = "Release v$version" }
else { $version = [version]"$($now.Major).$($now.Minor).$($now.Build + 1)"; $message = "$version $Quick" }
if ($Full -and $version -le $released) { throw "$released is released already: a new release needs a higher number. Nothing was changed." }
if ($Full -and $version -lt $now) { throw "$now is installed already: a release needs that number or a higher one. Nothing was changed." }
if ($Quick -and ($now.Major -ne $released.Major -or $now.Minor -ne $released.Minor)) { throw "$($now.Major).$($now.Minor) is not released yet (the last is $released): use -Full. Nothing was changed." }
$iscc = Find-InnoSetup

Write-Host "TypoZen $now -> $version" -ForegroundColor Cyan
$setup = Join-Path $made "TypoZen-Setup-$version.exe"
$utf8 = New-Object Text.UTF8Encoding($false)
[IO.File]::WriteAllText($appCs, $was.Replace($m.Value, "AppVersion = `"$version`""), $utf8)
try {
    & (Join-Path $root 'Build_TypoZen.ps1') -Release:([bool]$Full)
    if ($Quick) {
        # Random tests, only of code that changed since they last passed, and only where a fault could lose text. A release has nothing
        # random in it: these were run before it.
        & node tests\edit-fuzz-all.mjs
        if ($LASTEXITCODE) { throw 'Random editing failed.' }
        $env:RUN_APP_E2E = '1'; $env:RANDOM_SECONDS = ''; $env:TYPOZEN_EXE = ''
        & node tests\app-chaos-fuzz.mjs --check
        if ($LASTEXITCODE) { & node tests\app-chaos-fuzz.mjs --random; if ($LASTEXITCODE) { throw 'Random use of the app failed.' } }
    }
    Write-Host 'The installer' -ForegroundColor Yellow
    & $iscc /Q "/DAppVersion=$version" (Join-Path $PSScriptRoot 'TypoZen.iss')
    if ($LASTEXITCODE) { throw "The installer was not made (ISCC gave $LASTEXITCODE)." }
    if ($Full) { Compress-Archive (Join-Path $root 'bin\*') (Join-Path $made "TypoZen-v$version.zip") -Force }
    # Installing to an empty folder and uninstalling is tried when the installer itself changed. Before the real install: they share
    # one entry in Windows' list of apps, and this ends by removing it.
    & git diff --quiet $(if ($Full) { "v$released" } else { 'HEAD' }) -- tools/TypoZen.iss
    if ($LASTEXITCODE) { & (Join-Path $PSScriptRoot 'Test-Installer.ps1') -Setup $setup -Version $version }
}
catch {
    # The number is only used up by a build that is good.
    [IO.File]::WriteAllText($appCs, $was, $utf8)
    Write-Host "Not installed, and the version is $now again." -ForegroundColor Red
    throw
}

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
Write-Host 'Installing' -ForegroundColor Yellow
& (Join-Path $PSScriptRoot 'Unload-Waiting.ps1')
Invoke-Outside "`"$setup`" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /TASKS=`"assocmd,assocepub`"" 90
$out = Join-Path $made 'verify-install.txt'
Remove-Item $out -ErrorAction SilentlyContinue
Invoke-Outside "powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSScriptRoot\Verify-Installed.ps1`" -Out `"$out`" -Version $version" 60
$said = @(Get-Content $out)
$said | ForEach-Object { Write-Host "  $_" }
if ($said[-1] -ne 'ALL RIGHT') { throw "TypoZen $version was installed, but not everything is as it should be. See above." }

# --- and into the local master, by whoever made the last commit ---------------------
$env:GIT_AUTHOR_NAME = $env:GIT_COMMITTER_NAME = (& git log -1 --format=%an)
$env:GIT_AUTHOR_EMAIL = $env:GIT_COMMITTER_EMAIL = (& git log -1 --format=%ae)
$text = [IO.Path]::GetTempFileName()
[IO.File]::WriteAllText($text, "$message`n", $utf8)
try { Invoke-Checked "TypoZen $version is installed, but committing it" { git add -u; git commit -q -F $text } } finally { Remove-Item $text }
Write-Host "TypoZen $version is installed and committed: $(& git log -1 --format='%h %s')" -ForegroundColor Green
if ($Full) { Write-Host 'Look at it, then:  .\tools\Release.ps1 -Publish <notes file>' }
