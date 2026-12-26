# What the Word reader in one TypoZen.exe makes of some Word files: a hash of every file it writes (the
# Reader's page, Print Layout's, pictures), and how long each took.
param([string]$Exe, [string]$State, [string]$List, [string]$File)
$files = if ($File) { @($File) } else { [IO.File]::ReadAllLines($List) }
$asm = [Reflection.Assembly]::LoadFrom($Exe)
$read = $asm.GetType('TypoZen.DocxReader').GetMethod('ReadToPayload')
$sha = [Security.Cryptography.SHA256]::Create()
foreach ($f in $files) {
  $t = [Diagnostics.Stopwatch]::StartNew()
  $a = @($f, $State, $null)
  $p = $read.Invoke($null, $a)
  $ms = $t.Elapsed.TotalMilliseconds
  if (-not $p) { "NOTHING READ: $f"; continue }
  $dir = $a[2]; $end = (Get-Date).AddSeconds(30)
  # Print Layout and the diagrams are written in the background.
  while ((Get-Date) -lt $end -and (-not (Test-Path "$dir\print-layout.json") -or (Test-Path "$dir\.typozen-media-pending"))) { Start-Sleep -Milliseconds 3 }
  "TIME $([Math]::Round($ms)) $([Math]::Round($t.Elapsed.TotalMilliseconds))"
  Get-ChildItem $dir -Recurse -File -Force | Sort-Object FullName | ForEach-Object {
    $_.FullName.Substring($dir.Length - [IO.Path]::GetFileName($dir).Length) + ' ' + [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($_.FullName))).Replace('-', '').Substring(0, 16)
  }
}
