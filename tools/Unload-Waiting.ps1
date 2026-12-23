# Unload-Waiting.ps1 -- ask a TypoZen that is only waiting in memory (Fast Start) to go.
#
# It holds TypoZen.exe and the files beside it, so a build or a copy over them needs it gone.
# The same line TypoZen.exe --unload sends; a script cannot use that, because an older exe
# would take it for an ordinary start. A TypoZen with a window open ignores it.
$sid  = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$name = "Local\TypoZen_Waiting_v1_${sid}_Portable"
$until = (Get-Date).AddSeconds(10)
while ((Get-Date) -lt $until) {
    $h = $null
    if (-not [Threading.EventWaitHandle]::TryOpenExisting($name, [ref]$h)) { return }
    $h.Dispose()
    try {
        $pipe = New-Object IO.Pipes.NamedPipeClientStream('.', "TypoZen_Open_v1_${sid}_Portable", [IO.Pipes.PipeDirection]::Out)
        $pipe.Connect(250)
        $w = New-Object IO.StreamWriter($pipe, (New-Object Text.UTF8Encoding($false)))
        $w.WriteLine('#tz-unload'); $w.Dispose()
    } catch { } finally { if ($pipe) { $pipe.Dispose() } }
    Start-Sleep -Milliseconds 100
}
Write-Host "A waiting TypoZen did not leave." -ForegroundColor Yellow
