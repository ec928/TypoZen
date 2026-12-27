# Use-Build-Tools.ps1 -- finds build tools kept in a folder instead of installed.
#
#   . .\tools\Use-Build-Tools.ps1        (the build scripts do this themselves)
#
# For a PC without the .NET 4.7.2 targeting pack, the Windows SDK, Inno Setup or gh. The folder is
# TypoZen-build-refs in the user's own folder, or wherever TYPOZEN_TOOLS says. What it holds:
# docs/releasing.md, "The tools a build needs". No folder: nothing happens, and what is installed is used.
#
# ASCII only. Windows PowerShell 5.1 reads a BOM-less file as ANSI.

$tools = if ($env:TYPOZEN_TOOLS) { $env:TYPOZEN_TOOLS } else { Join-Path $env:USERPROFILE 'TypoZen-build-refs' }
if (Test-Path "$tools\.NETFramework\v4.7.2") { if (-not $env:TargetFrameworkRootPath) { $env:TargetFrameworkRootPath = "$tools\" } }
if (Test-Path "$tools\sdk-buildtools\bin") { if (-not $env:TYPOZEN_SDK_BIN) { $env:TYPOZEN_SDK_BIN = "$tools\sdk-buildtools\bin" } }
if (Test-Path "$tools\inno\ISCC.exe") { if (-not $env:TYPOZEN_ISCC) { $env:TYPOZEN_ISCC = "$tools\inno\ISCC.exe" } }
if ((Test-Path "$tools\gh\bin\gh.exe") -and -not (Get-Command gh -ErrorAction SilentlyContinue)) { $env:Path = "$tools\gh\bin;$env:Path" }
