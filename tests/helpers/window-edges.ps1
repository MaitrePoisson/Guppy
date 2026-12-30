# Copyright (c) 2026 Maitre Poisson.
# All rights reserved except under the conditions of the LICENSE file.
param([uint32]$ProcessId, [int]$Inside = 2)
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class E {
 public delegate bool EnumProc(IntPtr h, IntPtr l);
 [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
 [StructLayout(LayoutKind.Sequential)] public struct PT { public int X, Y; }
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
 [DllImport("user32.dll")] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
 [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
 [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref PT p);
 [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(PT p);
 [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);
 [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
 [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
 [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
 [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
 [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int n);
 public static IntPtr Find(uint pid) { IntPtr r = IntPtr.Zero; EnumWindows((h, x) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h)) { var s = new StringBuilder(256); GetWindowText(h, s, 256); if (s.ToString().EndsWith("Guppy")) r = h; } return true; }, IntPtr.Zero); return r; }
 public static int[] MinTrack(IntPtr h) { IntPtr m = Marshal.AllocHGlobal(40); for (int i = 0; i < 40; i += 4) Marshal.WriteInt32(m, i, 0); SendMessage(h, 0x24, IntPtr.Zero, m); int[] r = new int[] { Marshal.ReadInt32(m, 24), Marshal.ReadInt32(m, 28) }; Marshal.FreeHGlobal(m); return r; }
 public static string Cls(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
 public static int Hit(int x, int y, out string cls) {
  PT p; p.X = x; p.Y = y; IntPtr h = WindowFromPoint(p); cls = Cls(h);
  return (int)(long)SendMessage(h, 0x84, IntPtr.Zero, (IntPtr)(((y & 0xFFFF) << 16) | (x & 0xFFFF)));
 }
}
"@
[E]::SetProcessDPIAware() | Out-Null
$h = [E]::Find($ProcessId)
if ($h -eq [IntPtr]::Zero) { Write-Output '{"error":"NOWINDOW"}'; exit 1 }
if (-not [E]::IsZoomed($h)) { [E]::SetWindowPos($h, [IntPtr]::Zero, 40, 40, 0, 0, 0x15) | Out-Null }
$v = New-Object E+RECT
[E]::DwmGetWindowAttribute($h, 9, [ref]$v, 16) | Out-Null
$w = New-Object E+RECT; [E]::GetWindowRect($h, [ref]$w) | Out-Null
$c = New-Object E+RECT; [E]::GetClientRect($h, [ref]$c) | Out-Null
$o = New-Object E+PT; [E]::ClientToScreen($h, [ref]$o) | Out-Null
$mx = [int](($v.L + $v.R) / 2); $my = [int](($v.T + $v.B) / 2)
$points = [ordered]@{
  left = @(($v.L + $Inside), $my); right = @(($v.R - 1 - $Inside), $my); top = @($mx, ($v.T + $Inside)); bottom = @($mx, ($v.B - 1 - $Inside))
  topLeft = @(($v.L + $Inside), ($v.T + $Inside)); topRight = @(($v.R - 1 - $Inside), ($v.T + $Inside))
  bottomLeft = @(($v.L + $Inside), ($v.B - 1 - $Inside)); bottomRight = @(($v.R - 1 - $Inside), ($v.B - 1 - $Inside))
  center = @($mx, $my)
}
$hits = [ordered]@{}
foreach ($k in $points.Keys) { $cls = ''; $code = [E]::Hit($points[$k][0], $points[$k][1], [ref]$cls); $hits[$k] = @{ code = $code; cls = $cls; x = $points[$k][0]; y = $points[$k][1] } }
$min = [E]::MinTrack($h)
@{ minTrack = @{ w = $min[0]; h = $min[1] }; style = [E]::GetWindowLong($h, -16); visible = @{ l = $v.L; t = $v.T; r = $v.R; b = $v.B }; window = @{ l = $w.L; t = $w.T; r = $w.R; b = $w.B }; client = @{ x = $o.X; y = $o.Y; w = $c.R; h = $c.B }; hits = $hits } | ConvertTo-Json -Depth 5 -Compress
