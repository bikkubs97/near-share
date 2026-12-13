import AppKit

// Draw a dark blue gradient behind the original transparent mark.
let icon = NSImage(size: NSSize(width: 1024, height: 1024))
let bounds = NSRect(origin: .zero, size: icon.size)
let bolt = NSImage(contentsOfFile: CommandLine.arguments[1])!
let top = NSColor(srgbRed: 18/255, green: 92/255, blue: 190/255, alpha: 1)
let bottom = NSColor(srgbRed: 5/255, green: 28/255, blue: 88/255, alpha: 1)
let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1024, pixelsHigh: 1024,
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
NSGradient(starting: bottom, ending: top)!.draw(in: bounds, angle: 90)
NSGraphicsContext.current?.imageInterpolation = .high
bolt.draw(in: bounds.insetBy(dx: 110, dy: 110))
NSGraphicsContext.restoreGraphicsState()
try bitmap.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[2]))
