# Build_TypoZen.ps1 -- the one build. Compiles TypoZen.exe, checks it, and puts what ships in bin\.
#
#   .\Build_TypoZen.ps1              with the quick checks, 25 seconds at most: trying a change out
#   .\Build_TypoZen.ps1 -Release     with the release check, 3 minutes at most (tools\Release.ps1 -Full runs it)
#
# bin\ is filled only by a build that passed, and holds exactly what ships: the installer, the zip and the Store package are all
# made from it. Run TypoZen from there, not from this folder.
#
# ASCII only. Windows PowerShell 5.1 reads a BOM-less file as ANSI.
param([switch]$Release)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$bin = Join-Path $root 'bin'
. (Join-Path $root 'tools\Use-Build-Tools.ps1')

# WHAT SHIPS. The only list: a new file the app reads goes here, and nowhere else.
$ships = @(
    'TypoZen.exe', 'TypoZen.xaml', 'TypoZen.ico', 'TypoZen_Template.html', 'library.html', 'TypoZen_Themes.json', 'css', 'js', 'fonts', 'hyphen-data'
    'dictionary.tsv', 'thesaurus.tsv', 'tools\Make-Dictionary.ps1'
    'README.md', 'LICENSE', 'WORDNET-LICENSE.txt', 'THIRD-PARTY-NOTICES.txt'
    # The browser. The WinForms flavour only: the control sits in a WindowsFormsHost.
    'WebView2Loader.dll', 'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll'
    # PdfPig and what it needs (Save All Images in PDF). A library that is compiled against is also a reference in TypoZen.csproj.
    'UglyToad.PdfPig.dll', 'UglyToad.PdfPig.Core.dll', 'UglyToad.PdfPig.Fonts.dll', 'UglyToad.PdfPig.Tokenization.dll', 'UglyToad.PdfPig.Tokens.dll'
    'Microsoft.Bcl.HashCode.dll', 'System.Memory.dll', 'System.Buffers.dll', 'System.Numerics.Vectors.dll', 'System.Runtime.CompilerServices.Unsafe.dll'
    # The narrators' scripts and voices: only the files they run from, never a __pycache__ a local run left behind.
    'tools\qwen-narrator\*.py', 'tools\qwen-narrator\*.npy', 'tools\breeze-narrator\*.py', 'tools\breeze-narrator\*.wav'
)

# A copy run from here or from bin\ holds the files. It is asked to close, as its X would, and never forced: it may have unsaved
# text. The installed TypoZen holds nothing here and is left alone.
& (Join-Path $root 'tools\Unload-Waiting.ps1')
function Get-OurCopies { @(Get-Process TypoZen -ErrorAction SilentlyContinue | Where-Object { $_.Path -in (Join-Path $root 'TypoZen.exe'), (Join-Path $bin 'TypoZen.exe') }) }
Get-OurCopies | ForEach-Object { Write-Host "Asking the TypoZen run from $($_.Path) to close."; $null = $_.CloseMainWindow() }
$until = (Get-Date).AddSeconds(10)
while ((Get-OurCopies).Count) {
    if ((Get-Date) -gt $until) { throw 'A TypoZen run from this folder or bin\ is still open. Save and close it, and build again.' }
    Start-Sleep -Milliseconds 200
}

# TypoZen.xaml is read when the app starts, so the compiler never sees a mistake in it: the app would crash on launch.
Write-Host '[1/4] The window (TypoZen.xaml)' -ForegroundColor Yellow
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
$xaml = [IO.File]::OpenRead((Join-Path $root 'TypoZen.xaml'))
try { $null = [Windows.Markup.XamlReader]::Load($xaml) } finally { $xaml.Close() }

Write-Host '[2/4] TypoZen.exe' -ForegroundColor Yellow
& dotnet build (Join-Path $root 'TypoZen.csproj') -c Release -v m --nologo
if ($LASTEXITCODE) { throw 'It does not compile. See above.' }

Write-Host "[3/4] The $(if ($Release) { 'release check' } else { 'quick checks' })" -ForegroundColor Yellow
& node (Join-Path $root 'tests\run-gate.mjs') $(if ($Release) { '--release' } else { '--quick' })
if ($LASTEXITCODE) { throw 'The checks failed: bin\ is as it was.' }

Write-Host '[4/4] bin\' -ForegroundColor Yellow
$missing = @($ships | Where-Object { -not (Test-Path (Join-Path $root $_)) })
if ($missing.Count) { throw "Not found: $($missing -join ', '). bin\ is as it was." }
# Emptied first: copying over the top left files in it that had long gone from the source, and they shipped.
New-Item -ItemType Directory -Force $bin | Out-Null
Get-ChildItem $bin -Force | Remove-Item -Recurse -Force
foreach ($f in $ships) {
    $to = Split-Path (Join-Path $bin $f)
    New-Item -ItemType Directory -Force $to | Out-Null
    Copy-Item (Join-Path $root $f) $to -Recurse
}
Write-Host "Built: bin\TypoZen.exe $((Get-Item (Join-Path $bin 'TypoZen.exe')).VersionInfo.FileVersion)" -ForegroundColor Green
