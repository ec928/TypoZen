# Hands for the smoke test, on the desktop the app is on: answers its dialogs, reads its windows, and keeps
# and puts back the clipboard. Started by hands() in app-harness.mjs; ends with the test. ASCII only.
param([string]$Dir, [int]$Owner)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes -TypeDefinition @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Threading;
public static class Hands {
  delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr w, EnumProc f, IntPtr p);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, string l, uint f, uint t, out IntPtr r);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", SetLastError=true)] static extern bool OpenClipboard(IntPtr h);
  [DllImport("user32.dll")] static extern bool CloseClipboard();
  [DllImport("user32.dll")] static extern bool EmptyClipboard();
  [DllImport("user32.dll")] static extern uint EnumClipboardFormats(uint f);
  [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint f);
  [DllImport("user32.dll")] static extern IntPtr SetClipboardData(uint f, IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
  [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr h);
  [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr h);
  [DllImport("kernel32.dll")] static extern UIntPtr GlobalSize(IntPtr h);
  [DllImport("kernel32.dll")] static extern IntPtr GlobalAlloc(uint f, UIntPtr n);
  // A button that closes its window answers 2 s late: not waited for.
  public static void Invoke(object p){ ThreadPool.QueueUserWorkItem(x => { try { ((System.Windows.Automation.InvokePattern)p).Invoke(); } catch { } }); }
  static string Cls(IntPtr h){ var s=new StringBuilder(128); GetClassName(h,s,128); return s.ToString(); }
  static string Txt(IntPtr h){ var s=new StringBuilder(512); GetWindowText(h,s,512); return s.ToString(); }
  public static List<IntPtr> Windows(uint pid){ var l=new List<IntPtr>(); EnumWindows((h,p)=>{ uint q; GetWindowThreadProcessId(h,out q); if(q==pid && IsWindowVisible(h)) l.Add(h); return true; }, IntPtr.Zero); return l; }
  public static List<IntPtr> Prompts(uint pid){ return Windows(pid).FindAll(h => { string t=Txt(h); return Cls(h).StartsWith("HwndWrapper") && t!="" && !t.StartsWith("TypoZen - ") && !t.EndsWith(" - TypoZen"); }); }
  public static string SaveName(uint pid, string path){
    foreach(var w in Windows(pid)) if(Cls(w)=="#32770"){
      IntPtr edit=IntPtr.Zero, ok=IntPtr.Zero;
      EnumChildWindows(w,(h,p)=>{ if(Cls(h)=="Edit" && GetDlgCtrlID(h)==1001) edit=h; if(Cls(h)=="Button" && GetDlgCtrlID(h)==1) ok=h; return true; }, IntPtr.Zero);
      if(edit==IntPtr.Zero || ok==IntPtr.Zero) continue;
      IntPtr r; if(SendMessageTimeout(edit,0x000C,IntPtr.Zero,path,2,2000,out r)==IntPtr.Zero) return ""; PostMessage(ok,0x00F5,IntPtr.Zero,IntPtr.Zero); return "yes"; }
    return ""; }
  static bool Open(){ for(int i=0;i<40;i++){ if(OpenClipboard(IntPtr.Zero)) return true; Thread.Sleep(25);} return false; }
  static List<KeyValuePair<uint,byte[]>> _kept;
  static bool Handle(uint f){ return f==2||f==3||f==9||f==14||f==0x80||f==0x82||f==0x83||f==0x8E||(f>=0x300&&f<=0x3FF); }
  public static string Keep(){ if(!Open()) return "busy"; _kept=new List<KeyValuePair<uint,byte[]>>(); long total=0; int skipped=0;
    try{ for(uint f=EnumClipboardFormats(0); f!=0; f=EnumClipboardFormats(f)){ if(Handle(f)){skipped++;continue;} IntPtr h=GetClipboardData(f); if(h==IntPtr.Zero){skipped++;continue;} IntPtr p=GlobalLock(h); if(p==IntPtr.Zero){skipped++;continue;} var b=new byte[(int)GlobalSize(h)]; Marshal.Copy(p,b,0,b.Length); GlobalUnlock(h); total+=b.Length; _kept.Add(new KeyValuePair<uint,byte[]>(f,b)); } }
    finally{ CloseClipboard(); } return _kept.Count+" formats, "+total+" bytes, "+skipped+" skipped"; }
  public static string Restore(){ if(_kept==null) return "nothing kept"; if(!Open()) return "busy";
    try{ EmptyClipboard(); foreach(var k in _kept){ IntPtr h=GlobalAlloc(2,(UIntPtr)(uint)Math.Max(1,k.Value.Length)); IntPtr p=GlobalLock(h); Marshal.Copy(k.Value,0,p,k.Value.Length); GlobalUnlock(h); SetClipboardData(k.Key,h);} }
    finally{ CloseClipboard(); } return "restored "+_kept.Count; }
}
'@
$A = [Windows.Automation.AutomationElement]; $T = [Windows.Automation.TreeScope]
function Press($p,$name){
  foreach($h in [Hands]::Prompts($p)){
    $w = $A::FromHandle($h)
    $c = New-Object Windows.Automation.AndCondition((New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty,[Windows.Automation.ControlType]::Button)),(New-Object Windows.Automation.PropertyCondition($A::NameProperty,$name)))
    $b = $w.FindFirst($T::Descendants,$c)
    if($b){ [Hands]::Invoke($b.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern))
      return 'yes' }
  } ; '' }
[IO.File]::WriteAllText("$Dir\hands.ready", 'x')
$n = 0
while($true){
  $f = "$Dir\hands.$n.cmd"
  if(-not (Test-Path -LiteralPath $f)){ if(-not (Get-Process -Id $Owner -ErrorAction SilentlyContinue)){ for($i=0; $kept -and $i -lt 600 -and [Hands]::Restore() -eq 'busy'; $i++){ Start-Sleep -Seconds 1 }; break }; Start-Sleep -Milliseconds 25; continue }
  $q = [IO.File]::ReadAllText($f) | ConvertFrom-Json
  $r = ''; $end = (Get-Date).AddMilliseconds([int]$q.ms)
  try {
    do {
      switch($q.do){
        'press'   { $r = Press $q.pid $q.arg }
        'save'    { $r = [Hands]::SaveName($q.pid,$q.arg) }
        'keep'    { $r = [Hands]::Keep(); $kept = $r -ne 'busy' }
        'restore' { $r = [Hands]::Restore(); $kept = $r -eq 'busy' }
        'seq'     { $r = [string][Hands]::GetClipboardSequenceNumber() }
      }
      if($r){ break }; Start-Sleep -Milliseconds 40
    } while((Get-Date) -lt $end)
  } catch { $r = 'error: ' + $_.Exception.Message }
  [IO.File]::WriteAllText("$Dir\hands.$n.tmp",[string]$r); [IO.File]::Move("$Dir\hands.$n.tmp","$Dir\hands.$n.out"); $n++
}
