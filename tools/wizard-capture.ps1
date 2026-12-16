# Drives the Guppy installer wizard (NSIS) with button messages and saves a PNG of each page.
# Usage: powershell -File wizard-capture.ps1 -Setup <GuppySetup.exe> -Dir <install dir> -Out <png prefix> [-CancelAt <page>]
# Pages: welcome, directory, progress (after Install), finish. -CancelAt stops there with Cancel (no install).
param([string]$Setup, [string]$Dir, [string]$Out, [string]$CancelAt = '')
Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -ReferencedAssemblies System.Drawing @'
using System; using System.Text; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class W {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h, int id);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  public static IntPtr Dlg(uint pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h) && Cls(h) == "#32770") { found = h; return false; } return true; }, IntPtr.Zero);
    return found;
  }
  public static string Cls(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
  public static string Txt(IntPtr h) { var s = new StringBuilder(1024); GetWindowText(h, s, 1024); return s.ToString(); }
  // "class|text" of every visible control (children and grandchildren) of the dialog.
  public static string[] Controls(IntPtr main) {
    var list = new List<string>();
    EnumChildWindows(main, (h, l) => { if (IsWindowVisible(h)) { string t = Txt(h); if (t.Length > 0) list.Add(Cls(h) + "|" + t); } return true; }, IntPtr.Zero);
    return list.ToArray();
  }
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, StringBuilder l);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  // Edit controls hide their text from GetWindowText across processes: WM_GETTEXT works.
  public static string[] Edits(IntPtr main) {
    var list = new List<string>();
    EnumChildWindows(main, (h, l) => { if (IsWindowVisible(h) && Cls(h) == "Edit") { var s = new StringBuilder(1024); SendMessage(h, 0x0D, (IntPtr)1024, s); list.Add("Edit|" + s + " (enabled=" + IsWindowEnabled(h) + ", readonly=" + ((GetWindowLong(h, -16) & 0x800) != 0) + ")"); } return true; }, IntPtr.Zero);
    return list.ToArray();
  }
  public static IntPtr FindText(IntPtr main, string part) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(main, (h, l) => { if (IsWindowVisible(h) && Txt(h).Contains(part)) { found = h; return false; } return true; }, IntPtr.Zero);
    return found;
  }
  public static IntPtr Btn(IntPtr main, int id) { return GetDlgItem(main, id); }
  public static string BtnText(IntPtr main, int id) { IntPtr b = GetDlgItem(main, id); return b == IntPtr.Zero ? "" : Txt(b); }
  public static bool Enabled(IntPtr h) { return IsWindowEnabled(h); }
  public static void Click(IntPtr b) { SendMessage(b, 0xF5, IntPtr.Zero, IntPtr.Zero); }
  public static int Checked(IntPtr b) { return (int)SendMessage(b, 0xF0, IntPtr.Zero, IntPtr.Zero); }
  public static void Shot(IntPtr h, string path) {
    RECT r; GetWindowRect(h, out r);
    using (var bmp = new Bitmap(r.R - r.L, r.B - r.T)) { using (var g = Graphics.FromImage(bmp)) { IntPtr dc = g.GetHdc(); PrintWindow(h, dc, 2); g.ReleaseHdc(dc); } bmp.Save(path, ImageFormat.Png); }
  }
}
'@
$p = if ($Dir) { Start-Process -FilePath $Setup -ArgumentList "/D=$Dir" -PassThru } else { Start-Process -FilePath $Setup -PassThru }
try {
  $main = [IntPtr]::Zero
  for ($i = 0; $i -lt 60 -and $main -eq [IntPtr]::Zero; $i++) { Start-Sleep -Milliseconds 500; $main = [W]::Dlg($p.Id) }
  if ($main -eq [IntPtr]::Zero) { throw 'installer window not found (Windows session locked?)' }
  function Page($name) {
    Start-Sleep -Milliseconds 800
    [W]::Shot($main, "$Out-$name.png")
    $c = ([W]::Controls($main) + [W]::Edits($main)) -join ' ; '
    Write-Output "PAGE $name | title=$([W]::Txt($main)) | next=$([W]::BtnText($main,1)) | cancel=$([W]::BtnText($main,2)) | $c"
  }
  function Cancel() { [W]::Click([W]::Btn($main, 2)); $null = $p.WaitForExit(15000); Write-Output "CANCELLED exit=$($p.ExitCode)" }
  Page 'welcome'
  if ($CancelAt -eq 'welcome') { Cancel; return }
  [W]::Click([W]::Btn($main, 1)); Start-Sleep -Milliseconds 800     # Next -> directory page
  Page 'directory'
  if ($CancelAt -eq 'directory') { Cancel; return }
  [W]::Click([W]::Btn($main, 1))                                     # Install
  for ($i = 0; $i -lt 120; $i++) {                                   # wait for the finish page: the Close button text changes and Next is enabled
    Start-Sleep -Milliseconds 500
    if ($p.HasExited) { throw 'installer exited before the finish page' }
    $txt = [W]::Controls($main) -join ' ; '
    if ($i -eq 0) { Page 'progress' }
    if ($txt -match 'Lancer' -or ($txt -match 'Terminer' )) { break } # check-english: allow
  }
  Page 'finish'
  # The run-after-finish checkbox must be ticked by default; untick it so the test never starts Guppy on the real profile.
  $cb = [W]::FindText($main, 'Lancer') # check-english: allow
  if ($cb -ne [IntPtr]::Zero) { Write-Output "RUNBOX checked=$([W]::Checked($cb))"; if ([W]::Checked($cb) -eq 1) { [W]::Click($cb) } } else { Write-Output 'RUNBOX not found' }
  [W]::Click([W]::Btn($main, 1)); $null = $p.WaitForExit(15000)
  Write-Output "FINISHED exit=$($p.ExitCode)"
} finally { if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force } }
