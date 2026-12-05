// Draws Kage's mark (desktop-electron-legacy/resources/kage-mark.svg) as the Mac app icon: an
// .iconset folder for iconutil, every size Finder asks for. Run by scripts/mac/pack-server-mac.sh:
//   swift scripts/mac/icon-render.swift <out.iconset>
import AppKit

let out = URL(fileURLWithPath: CommandLine.arguments[1])
try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)

func color(_ hex: UInt32) -> NSColor {
  NSColor(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
}

/// The mark in its 100 x 100 units, y down, inset like other Mac app icons (about 82 % of the square).
func render(_ pixels: Int) -> Data {
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels, bitsPerSample: 8,
    samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  let ctx = NSGraphicsContext.current!.cgContext
  let size = CGFloat(pixels)
  ctx.translateBy(x: 0, y: size)
  ctx.scaleBy(x: 1, y: -1)
  ctx.translateBy(x: size * 0.09, y: size * 0.09)
  ctx.scaleBy(x: size * 0.82 / 100, y: size * 0.82 / 100)
  let circle = { (r: CGFloat) in NSBezierPath(ovalIn: NSRect(x: 50 - r, y: 50 - r, width: r * 2, height: r * 2)) }

  color(0x0B0B0D).setFill()
  circle(49).fill()
  let ring = circle(44)
  ring.lineWidth = 5
  NSGraphicsContext.saveGraphicsState()
  ctx.addPath(ring.cgPath.copy(strokingWithWidth: 5, lineCap: .butt, lineJoin: .miter, miterLimit: 10))
  ctx.clip()
  NSGradient(starting: color(0xF6D98A), ending: color(0xC8912E))!.draw(in: NSRect(x: 0, y: 0, width: 100, height: 100), angle: 45)
  NSGraphicsContext.restoreGraphicsState()
  color(0xEADBB8).setFill()
  circle(36).fill()
  NSGraphicsContext.saveGraphicsState()
  circle(36).addClip()
  color(0x0B0B0D).setFill()
  NSBezierPath(rect: NSRect(x: 10, y: 40, width: 80, height: 20)).fill()
  NSGraphicsContext.restoreGraphicsState()
  color(0xD9A441).setFill()
  for eye in [[(26, 44), (46, 50), (45, 55), (28, 54)], [(54, 50), (74, 44), (72, 54), (55, 55)]] {
    let path = NSBezierPath()
    path.move(to: NSPoint(x: eye[0].0, y: eye[0].1))
    for point in eye.dropFirst() { path.line(to: NSPoint(x: point.0, y: point.1)) }
    path.close()
    path.fill()
  }
  NSGraphicsContext.restoreGraphicsState()
  return rep.representation(using: .png, properties: [:])!
}

for base in [16, 32, 128, 256, 512] {
  try render(base).write(to: out.appendingPathComponent("icon_\(base)x\(base).png"))
  try render(base * 2).write(to: out.appendingPathComponent("icon_\(base)x\(base)@2x.png"))
}
