# Copyright (c) 2026 Maître Poisson.
# All rights reserved except under the conditions of the LICENSE file.
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class M {
 public delegate bool EnumProc(IntPtr h, IntPtr l);
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
 [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
 [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
 public static IntPtr Find(uint pid) { IntPtr r = IntPtr.Zero; EnumWindows((h, x) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h)) { var s = new StringBuilder(256); GetWindowText(h, s, 256); if (s.ToString().EndsWith("Guppy")) r = h; } return true; }, IntPtr.Zero); return r; }
}
"@
foreach ($id in (Get-Process guppy -ErrorAction SilentlyContinue).Id) {
  $h = [M]::Find([uint32]$id); if ($h -eq [IntPtr]::Zero) { continue }
  $buf = [Runtime.InteropServices.Marshal]::AllocHGlobal(40)
  for ($i = 0; $i -lt 40; $i += 4) { [Runtime.InteropServices.Marshal]::WriteInt32($buf, $i, 0) }
  [M]::SendMessage($h, 0x24, [IntPtr]::Zero, $buf) | Out-Null
  $minX = [Runtime.InteropServices.Marshal]::ReadInt32($buf, 24); $minY = [Runtime.InteropServices.Marshal]::ReadInt32($buf, 28)
  Write-Output "MIN $minX x $minY dpi $([M]::GetDpiForWindow($h))"
}
