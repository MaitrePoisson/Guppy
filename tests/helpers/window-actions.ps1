# Copyright (c) 2026 Maître Poisson.
# All rights reserved except under the conditions of the LICENSE file.
param([uint32]$ProcessId, [string]$Action, [int]$Dx = 0, [int]$Dy = 0)
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class W {
 public delegate bool EnumProc(IntPtr h, IntPtr l);
 [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
 [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int hh, uint f);
 public static IntPtr Find(uint pid) { IntPtr r = IntPtr.Zero; EnumWindows((h, x) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h)) { var s = new StringBuilder(256); GetWindowText(h, s, 256); if (s.ToString().EndsWith("Guppy") && r == IntPtr.Zero) r = h; } return true; }, IntPtr.Zero); return r; }
}
"@
$h = [W]::Find($ProcessId)
if ($h -eq [IntPtr]::Zero) { Write-Output "nowindow"; exit 0 }
switch ($Action) {
  'other' { Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.Form; $f.TopMost = $true; $f.Show(); Start-Sleep -Milliseconds 800; $ok = [W]::SetForegroundWindow($f.Handle); $f.Activate(); Start-Sleep -Milliseconds 800; Write-Output ("foreground=" + $ok + " now-other=" + ([W]::GetForegroundWindow() -eq $f.Handle)); Start-Sleep -Milliseconds 1500; $f.Close(); exit 0 }
  'restore' { [W]::ShowWindow($h, 9) | Out-Null }
  'move' { $r = New-Object W+RECT; [W]::GetWindowRect($h, [ref]$r) | Out-Null; [W]::SetWindowPos($h, [IntPtr]::Zero, $r.L + $Dx, $r.T + $Dy, 0, 0, 0x0235) | Out-Null }
}
$r = New-Object W+RECT; [W]::GetWindowRect($h, [ref]$r) | Out-Null
Write-Output ("iconic=" + [W]::IsIconic($h) + " rect=" + $r.L + "," + $r.T + "," + $r.R + "," + $r.B)
