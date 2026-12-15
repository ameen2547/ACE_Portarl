Add-Type -AssemblyName System.Drawing

$ErrorActionPreference = 'Stop'
$BuildDir = Join-Path $PSScriptRoot '..\desktop\build'
New-Item -ItemType Directory -Force -Path $BuildDir | Out-Null

function New-RoundedRectanglePath([float]$X, [float]$Y, [float]$Width, [float]$Height, [float]$Radius) {
  $path = [System.Drawing.Drawing2D.GraphicsPath]::new()
  $diameter = $Radius * 2
  $path.AddArc($X, $Y, $diameter, $diameter, 180, 90)
  $path.AddArc($X + $Width - $diameter, $Y, $diameter, $diameter, 270, 90)
  $path.AddArc($X + $Width - $diameter, $Y + $Height - $diameter, $diameter, $diameter, 0, 90)
  $path.AddArc($X, $Y + $Height - $diameter, $diameter, $diameter, 90, 90)
  $path.CloseFigure()
  return $path
}

function Draw-AppLogo([int]$Size) {
  $bitmap = [System.Drawing.Bitmap]::new($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $graphics.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $graphics.ScaleTransform($Size / 512.0, $Size / 512.0)

  $tile = New-RoundedRectanglePath 12 12 488 488 112
  $tileBrush = [System.Drawing.Drawing2D.PathGradientBrush]::new($tile)
  $tileBrush.CenterColor = [System.Drawing.Color]::FromArgb(255, 52, 32, 95)
  $tileBrush.SurroundColors = [System.Drawing.Color[]]@([System.Drawing.Color]::FromArgb(255, 16, 7, 31))
  $tileBrush.CenterPoint = [System.Drawing.PointF]::new(155, 85)
  $graphics.FillPath($tileBrush, $tile)
  $edge = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(145, 196, 181, 253), 5)
  $graphics.DrawPath($edge, $tile)

  $inner = New-RoundedRectanglePath 34 34 444 444 94
  $innerPen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(35, 167, 139, 250), 2)
  $graphics.DrawPath($innerPen, $inner)
  $ringPen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(31, 196, 181, 253), 2)
  $graphics.DrawEllipse($ringPen, 105, 62, 302, 302)

  $mark = [System.Drawing.Drawing2D.GraphicsPath]::new()
  $mark.AddBezier(151, 302, 182, 245, 218, 166, 239, 132)
  $mark.AddBezier(239, 132, 246, 118, 266, 118, 273, 132)
  $mark.AddBezier(273, 132, 302, 188, 343, 268, 361, 302)
  $blend = [System.Drawing.Drawing2D.ColorBlend]::new(3)
  $blend.Colors = [System.Drawing.Color[]]@([System.Drawing.Color]::FromArgb(255, 244, 114, 208), [System.Drawing.Color]::FromArgb(255, 155, 92, 246), [System.Drawing.Color]::FromArgb(255, 56, 189, 248))
  $blend.Positions = [single[]]@(0, 0.48, 1)
  $markBrush = [System.Drawing.Drawing2D.LinearGradientBrush]::new([System.Drawing.RectangleF]::new(140, 120, 240, 200), [System.Drawing.Color]::White, [System.Drawing.Color]::White, 45)
  $markBrush.InterpolationColors = $blend
  foreach ($glow in @(@(48, 24), @(39, 48))) {
    $pen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb($glow[1], 167, 139, 250), $glow[0])
    $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round; $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
    $graphics.DrawPath($pen, $mark); $pen.Dispose()
  }
  $markPen = [System.Drawing.Pen]::new($markBrush, 31)
  $markPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round; $markPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $markPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  $graphics.DrawPath($markPen, $mark)
  $barBrush = [System.Drawing.Drawing2D.LinearGradientBrush]::new([System.Drawing.RectangleF]::new(193, 247, 126, 1), [System.Drawing.Color]::FromArgb(255, 244, 114, 208), [System.Drawing.Color]::FromArgb(255, 56, 189, 248), 0)
  $barPen = [System.Drawing.Pen]::new($barBrush, 24)
  $barPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round; $barPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $graphics.DrawLine($barPen, 193, 247, 319, 247)
  $shinePen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(220, 233, 213, 255), 8)
  $shinePen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round; $shinePen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $graphics.DrawBezier($shinePen, 292, 153, 306, 158, 319, 167, 331, 180)

  $brandFont = [System.Drawing.Font]::new('Segoe UI', 59, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
  $brandBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::White)
  $letters = 'ACE'.ToCharArray(); $letterGap = 13.0
  $widths = @($letters | ForEach-Object { $graphics.MeasureString([string]$_, $brandFont).Width - 8 })
  $x = 256 - (($widths | Measure-Object -Sum).Sum + 2 * $letterGap) / 2
  for ($i = 0; $i -lt $letters.Length; $i++) { $graphics.DrawString([string]$letters[$i], $brandFont, $brandBrush, [single]$x, 322); $x += $widths[$i] + $letterGap }
  $linePen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(108, 196, 181, 253), 2)
  $graphics.DrawLine($linePen, 169, 406, 343, 406)
  $subFont = [System.Drawing.Font]::new('Segoe UI', 15, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
  $subBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 216, 180, 254))
  $sub = 'CONTENT PORTAL'.ToCharArray(); $subGap = 4.6
  $subWidths = @($sub | ForEach-Object { $graphics.MeasureString([string]$_, $subFont).Width - 2 })
  $sx = 256 - (($subWidths | Measure-Object -Sum).Sum + ($sub.Length - 1) * $subGap) / 2
  for ($i = 0; $i -lt $sub.Length; $i++) { $graphics.DrawString([string]$sub[$i], $subFont, $subBrush, [single]$sx, 417); $sx += $subWidths[$i] + $subGap }

  foreach ($object in @($subBrush, $subFont, $linePen, $brandBrush, $brandFont, $shinePen, $barPen, $barBrush, $markPen, $markBrush, $ringPen, $innerPen, $edge, $tileBrush, $mark, $inner, $tile, $graphics)) { if ($object -is [System.IDisposable]) { $object.Dispose() } }
  return $bitmap
}

$pngPath = Join-Path $BuildDir 'icon.png'
$icoPath = Join-Path $BuildDir 'icon.ico'
$large = Draw-AppLogo 512
$large.Save($pngPath, [System.Drawing.Imaging.ImageFormat]::Png)
$large.Dispose()
$small = Draw-AppLogo 256
$pngStream = [System.IO.MemoryStream]::new()
$small.Save($pngStream, [System.Drawing.Imaging.ImageFormat]::Png)
$small.Dispose()
$pngBytes = $pngStream.ToArray(); $pngStream.Dispose()

$stream = [System.IO.File]::Open($icoPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
$writer = [System.IO.BinaryWriter]::new($stream)
$writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]1)
$writer.Write([byte]0); $writer.Write([byte]0); $writer.Write([byte]0); $writer.Write([byte]0)
$writer.Write([uint16]1); $writer.Write([uint16]32)
$writer.Write([uint32]$pngBytes.Length); $writer.Write([uint32]22); $writer.Write($pngBytes)
$writer.Dispose(); $stream.Dispose()
Write-Output "Generated $pngPath and $icoPath"
