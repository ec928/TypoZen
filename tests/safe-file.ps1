# Runs the app's own file writer (SafeFile.cs) on a folder. Prints one "name=value" a line for
# tests/safe-file-selftest.mjs. ASCII only.
param([Parameter(Mandatory = $true)][string] $Dir)
$ErrorActionPreference = 'Stop'
Add-Type -Path (Join-Path $PSScriptRoot '..\SafeFile.cs'), (Join-Path $PSScriptRoot '..\Fault.cs') -WarningAction SilentlyContinue
$t = [AppDomain]::CurrentDomain.GetAssemblies() | ForEach-Object { $_.GetType('TypoZen.SafeFile') } | Where-Object { $_ } | Select-Object -First 1
$flags = [Reflection.BindingFlags]'Static,NonPublic'
$text = $t.GetMethod('Write', $flags, $null, [Type[]]@([string], [string], [Text.Encoding]), $null)
$make = $t.GetMethod('Make', $flags)
$copy = $t.GetMethod('Copy', $flags)
function Put([string]$path, [string]$s) { try { $null = $text.Invoke($null, @($path, $s, $null)); 'ok' } catch { 'refused' } }
function Read-Doc($path) { if ([IO.File]::Exists($path)) { [IO.File]::ReadAllText($path) } else { '(none)' } }
[string]$p = Join-Path $Dir 'notes.md'

"new=$(Put $p 'one')"; "newText=$(Read-Doc $p)"
# The reader's own files with the names the old writer used and deleted.
foreach ($e in '.bak', '.old', '.tmp') { [IO.File]::WriteAllText($p + $e, 'mine') }
"again=$(Put $p 'two')"; "againText=$(Read-Doc $p)"
"mine=$(Read-Doc ($p + '.bak')),$(Read-Doc ($p + '.old')),$(Read-Doc ($p + '.tmp'))"
"folder=$(Put (Join-Path $Dir 'a\b\c.json') '{}')"
# Replace refused, but the file may be moved: the second way in.
$h = [IO.File]::Open($p, 'Open', 'Read', 'Read,Delete')
"shared=$(Put $p 'three')"; $h.Dispose()
$before = Read-Doc $p; "sharedText=$before"
# Held by another program: the old file stays whole.
$h = [IO.File]::Open($p, 'Open', 'Read', 'Read')
"locked=$(Put $p 'four')"; $h.Dispose(); "lockedKept=$((Read-Doc $p) -eq $before)"
[IO.File]::SetAttributes($p, 'ReadOnly')
"readOnly=$(Put $p 'five')"; "readOnlyKept=$((Read-Doc $p) -eq $before)"
[IO.File]::SetAttributes($p, 'Normal')
# The writing fails half way, and is called off half way.
$die = [Func[string, bool]] { param($f) [IO.File]::WriteAllText($f, 'half'); throw 'disk full' }
$no = [Func[string, bool]] { param($f) [IO.File]::WriteAllText($f, 'half'); $false }
"failed=$(try { $null = $make.Invoke($null, @($p, $die, $true)); 'ok' } catch { 'refused' })"
"calledOff=$($make.Invoke($null, @($p, $no, $true)))"; "kept=$((Read-Doc $p) -eq $before)"
$null = $copy.Invoke($null, @($p, [string]"$Dir\copy.md")); "copy=$((Read-Doc (Join-Path $Dir 'copy.md')) -eq $before)"
"left=$((Get-ChildItem $Dir -Recurse -File | Where-Object { $_.Name -match '\.tz' }).Count)"
