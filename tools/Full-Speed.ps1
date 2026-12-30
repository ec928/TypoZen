<#
  Asks Windows to run a test run's own processes at full speed, until that run ends.

  On battery Windows slows a program that has no window on screen, and that is how every check
  runs: on Ed's laptop the processor stayed at a third of its speed, real-files-roundtrip took
  21 s instead of 9, and every build failed its 20-second budget (2026-12-23). This is the
  per-process request a program can make for itself (SetProcessInformation, power throttling
  off). No power setting is changed, and only processes the run started are touched.

    powershell -File tools\Full-Speed.ps1 -RootPid <the runner's pid>
#>
param([Parameter(Mandatory = $true)][int]$RootPid)
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public static class TzSpeed {
  [StructLayout(LayoutKind.Sequential)] struct Throttling { public uint Version, ControlMask, StateMask; }
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern bool SetProcessInformation(IntPtr h, int kind, ref Throttling t, int size);
  public static void Full(int pid) {
    IntPtr h = OpenProcess(0x0200, false, pid);              // set information
    if (h == IntPtr.Zero) return;
    var t = new Throttling { Version = 1, ControlMask = 1, StateMask = 0 };   // execution speed: never throttled
    SetProcessInformation(h, 4, ref t, 12);
    CloseHandle(h);
  }
}
"@
$ours = @{ $RootPid = $true }      # pid -> asked for. A parent stays listed after it ends: its child is still ours.
[TzSpeed]::Full($RootPid)
[TzSpeed]::Full($PID)
while (Get-Process -Id $RootPid -ErrorAction SilentlyContinue) {
    $all = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CommandLine
    do {
        $more = @($all | Where-Object {
            -not $ours[[int]$_.ProcessId] -and $_.ProcessId -ne $PID -and
            # An app on the hidden desktop is not the run's child; its throwaway profile or --debug flag says whose it is.
            ($ours[[int]$_.ParentProcessId] -or "$($_.CommandLine)" -match 'typozen-e2e-' -or ($_.Name -eq 'TypoZen.exe' -and "$($_.CommandLine)" -match ' --debug(\s|$)')) })
        foreach ($p in $more) { $ours[[int]$p.ProcessId] = $true; [TzSpeed]::Full([int]$p.ProcessId) }
    } while ($more.Count)
    Start-Sleep -Milliseconds 400
}
