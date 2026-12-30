# Test-Packaged.ps1 -- does the BUILT dist-msix\TypoZen.msix work as Windows runs a Store app? Unpacks and registers it, starts it
# with a book, runs tests\packaged-smoke-app.mjs, closes it, and takes it all away again. About 20 seconds; a window appears.
# tools\Release.ps1 -Publish runs it before anything is sent.
#
# Needs Developer Mode. Build-Msix.ps1 -Register registers a fresh stage of bin\ instead, which can hold later work than the package
# about to be submitted. It unpacks inside dist-msix rather than under %LocalAppData%.
#
# ASCII only. Windows PowerShell 5.1 reads a BOM-less file as ANSI.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'Use-Build-Tools.ps1')
$dir  = Join-Path $root 'dist-msix\verify-unpacked'

# Someone's own TypoZen from the Store has the same name, and taking it away would take its settings too.
$theirs = @(Get-AppxPackage *TypoZen* | Where-Object { $_.InstallLocation -ne $dir })
if ($theirs.Count) { throw "A packaged TypoZen is installed already ($($theirs[0].InstallLocation)). It is not touched: the package was not tested." }

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IApplicationActivationManager {
    int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string appUserModelId, [MarshalAs(UnmanagedType.LPWStr)] string arguments, int options, out uint processId);
    int ActivateForFile(IntPtr a, IntPtr b, [MarshalAs(UnmanagedType.LPWStr)] string c, out uint d);
    int ActivateForProtocol(IntPtr a, IntPtr b, out uint c);
}
[ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")]
public class ApplicationActivationManager { }
public static class TzActivator {
    public static uint Run(string aumid, string args) {
        var m = (IApplicationActivationManager)new ApplicationActivationManager();
        uint pid; int hr = m.ActivateApplication(aumid, args, 0, out pid);
        if (hr != 0) throw new Exception("ActivateApplication hr=0x" + hr.ToString("X8"));
        return pid;
    }
}
'@

$makeappx = Find-MakeAppx
if (Test-Path $dir) { Remove-Item $dir -Recurse -Force }
& $makeappx unpack /p (Join-Path $root 'dist-msix\TypoZen.msix') /d $dir /o | Out-Null
if ($LASTEXITCODE -ne 0) { throw "unpack failed $LASTEXITCODE" }
# Loose registration wants a plain folder layout, not the packed-only metadata.
foreach ($f in 'AppxBlockMap.xml', 'AppxSignature.p7x', '[Content_Types].xml') {
    $p = Join-Path $dir $f; if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force }
}
$app = $null
try {
    Add-AppxPackage -Register (Join-Path $dir 'AppxManifest.xml') -ForceUpdateFromAnyVersion
    $pkg = Get-AppxPackage *TypoZen*
    "registered: $($pkg.Name) $($pkg.Version) $($pkg.PackageFamilyName)"
    $app = Get-Process -Id ([TzActivator]::Run("$($pkg.PackageFamilyName)!TypoZen", "--debug `"$(Join-Path $root 'tests\alices-adventures-in-wonderland3.epub')`""))
    & node (Join-Path $root 'tests\packaged-smoke-app.mjs')
    if ($LASTEXITCODE) { throw 'The packaged TypoZen does not work. See above.' }
}
finally {
    if ($app -and -not $app.HasExited) {
        $null = $app.CloseMainWindow()
        if (-not $app.WaitForExit(10000)) { $app.Kill() }      # ours, on a throwaway profile
    }
    Get-AppxPackage *TypoZen* | Where-Object { $_.InstallLocation -eq $dir } | Remove-AppxPackage
    Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue
}
