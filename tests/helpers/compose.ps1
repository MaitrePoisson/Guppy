# Stacks PNG layers into one image (capturePage leaves the window's child views out): compose.ps1 out.png width height file x y [file x y ...]
param([string]$Out, [int]$W, [int]$H)
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap $W, $H
$g = [System.Drawing.Graphics]::FromImage($bmp)
for ($i = 0; $i + 2 -lt $args.Count; $i += 3) {
  $img = [System.Drawing.Image]::FromFile($args[$i])
  $g.DrawImage($img, [int]$args[$i + 1], [int]$args[$i + 2], $img.Width, $img.Height)
  $img.Dispose()
}
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
