# Reads and writes settings with the app's own classes (SettingsFile.cs, TypoZen_Prefs.cs) out of
# the exe. Prints one "name=value" a line for tests/settings-file-selftest.mjs. ASCII only.
# -Exe and two files: settings.json and window_state.json, only read.
param([Parameter(Mandatory = $true)][string] $Exe, [string] $Settings, [string] $Window)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
$asm = [Reflection.Assembly]::LoadFrom((Resolve-Path $Exe).Path)
$win = $asm.GetType('TypoZen.TypoZenWindow')
$any = [Reflection.BindingFlags]'Public,NonPublic,Instance,Static'
$host1 = $win.GetNestedType('HostPrefs', $any)
$state = $win.GetNestedType('WindowPrefs', $any)
$sf = $asm.GetType('TypoZen.SettingsFile')
function New-Of($type, [string]$json) { $a = New-Object 'object[]' 1; $a[0] = $json; $type.GetConstructors($any)[0].Invoke($a) }
function Out-Json($o) {
    $sb = New-Object Text.StringBuilder
    $a = New-Object 'object[]' 3; $a[0] = $sb.PSObject.BaseObject; $a[1] = $o.PSObject.BaseObject; $a[2] = ''
    $null = $sf.GetMethod('Write', $any).Invoke($null, $a)
    '{' + $sb.ToString() + '}'
}
function Host-Json([string]$json) { $o = New-Of $host1 $json; $host1.GetMethod('ToJson', $any).Invoke($o, $null) }
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$utf8 = New-Object Text.UTF8Encoding $false
"fresh=$(Host-Json '{}')"
"freshWindow=$(Out-Json (New-Of $state '{}'))"
$sw = [Diagnostics.Stopwatch]::StartNew()
"settings=$(Host-Json ([IO.File]::ReadAllText($Settings, $utf8)))"
"ms=$($sw.ElapsedMilliseconds)"
"window=$(Out-Json (New-Of $state ([IO.File]::ReadAllText($Window, $utf8))))"
# A long book's cast is over 2 MB, where the .NET reader stops unless told not to.
$json = $asm.GetType('TypoZen.Json')
$read = @($json.GetMethods($any) | Where-Object { $_.Name -eq 'Read' -and -not $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 })[0]
"big=$($read.Invoke($null, [object[]]@('{"cast":"' + (New-Object string 'a', 3000000) + '"}'))['cast'].Length)"
