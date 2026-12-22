# Copyright (c) 2026 Maître Poisson.
# All rights reserved except under the conditions of the LICENSE file.
param([uint32]$ProcessId, [string]$Action = 'state')
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class S {
 public delegate bool EnumProc(IntPtr h, IntPtr l);
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
 [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 public static IntPtr Find(uint pid) { IntPtr r = IntPtr.Zero; EnumWindows((h, x) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h)) { var s = new StringBuilder(256); GetWindowText(h, s, 256); if (s.ToString().EndsWith("Guppy")) r = h; } return true; }, IntPtr.Zero); return r; }
}
"@
$h = [S]::Find($ProcessId)
if ($h -eq [IntPtr]::Zero) { Write-Output 'NOWINDOW'; exit 1 }
if ($Action -eq 'minimize') { [S]::ShowWindow($h, 6) | Out-Null; Start-Sleep -Milliseconds 300 }
Write-Output "ICONIC $([int][S]::IsIconic($h)) FOREGROUND $([int]([S]::GetForegroundWindow() -eq $h))"
