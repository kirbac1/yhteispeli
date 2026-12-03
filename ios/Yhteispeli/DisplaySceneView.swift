import SwiftUI
import UIKit

/// A store display (wall shelf, end cap or floor stand) drawn from the front, like a planogram, filled with the packs a
/// store plans to take. Drawn with Canvas from DisplayLayout, the same drawing as the web's display-scene.tsx.
struct DisplaySceneView: View {
    let model: DisplayLayout.Model
    var height: CGFloat = 300
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let layout = DisplayLayout.layout(model)
        VStack(alignment: .leading, spacing: 8) {
            Canvas { context, size in
                DisplayDrawing(model: model, layout: layout, dark: colorScheme == .dark).draw(in: &context, size: size)
            }
            .frame(height: height)
            .background(colorScheme == .dark ? Color(white: 0.13) : Color(UIColor(hex: 0xfaf7f2)))
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .accessibilityElement()
            .accessibilityLabel(Self.summary(model, layout))
            .accessibilityAddTraits(.isImage)
            if layout.wanted > layout.shown {
                Label(String(localized: "The display holds \(layout.shown) of \(layout.wanted) packs: plan a bigger display or fewer units."),
                      systemImage: "exclamationmark.triangle")
                    .font(.footnote)
                    .foregroundStyle(Theme.waiting)
            }
        }
    }

    /// What VoiceOver reads for the drawing: "End cap with 44 packs of 3 products."
    static func summary(_ model: DisplayLayout.Model, _ layout: DisplayLayout.Result, bundle: Bundle = .main) -> String {
        let products = model.items.filter { $0.units > 0 }.count
        if layout.shown == 0 { return String(localized: "\(model.fixture.label), empty.", bundle: bundle) }
        return String(localized: "\(model.fixture.label) with \(layout.shown) packs of \(products) products.", bundle: bundle)
    }
}

/// Draws one display. Measurements are centimetres from DisplayLayout; `point` turns them into the canvas's points.
private struct DisplayDrawing {
    let model: DisplayLayout.Model
    let layout: DisplayLayout.Result
    let dark: Bool

    private static let margin = 14.0
    private static let floor = 14.0
    private static let headroom = 10.0
    private static let orange = Color(UIColor(hex: 0xff6a00))

    func draw(in context: inout GraphicsContext, size: CGSize) {
        let f = layout.fixture
        let boxW = f.width + Self.margin * 2
        let boxH = f.height + Self.headroom + Self.floor
        let scale = min(size.width / boxW, size.height / boxH)
        let floorY = size.height - Self.floor * scale

        // The floor runs the full width, under the drawing.
        let floorRect = CGRect(x: 0, y: floorY, width: size.width, height: size.height - floorY)
        context.fill(Path(floorRect), with: .linearGradient(
            Gradient(colors: dark ? [Color(white: 0.2), Color(white: 0.16)] : [Color(UIColor(hex: 0xe6ddd1)), Color(UIColor(hex: 0xf1ebe3))]),
            startPoint: floorRect.origin, endPoint: CGPoint(x: 0, y: floorRect.maxY)))
        context.fill(Path(CGRect(x: 0, y: floorY, width: size.width, height: 0.6 * scale)),
                     with: .color(dark ? Color(white: 0.28) : Color(UIColor(hex: 0xd9cfc2))))

        // From now on, draw in centimetres: x from the fixture's middle, y up from the floor.
        var cm = context
        cm.translateBy(x: size.width / 2, y: floorY)
        cm.scaleBy(x: scale, y: scale)

        var shadow = cm
        shadow.addFilter(.blur(radius: 1.8 * scale))
        shadow.fill(Path(ellipseIn: CGRect(x: -f.width / 2 - 8, y: -2.6, width: f.width + 16, height: 5.2)),
                    with: .color(.black.opacity(0.18)))

        if f.kind == .floor_stand {
            cm.fill(rect(-46, 60, 92, 112), with: .color(Color(UIColor(hex: 0xc99c6c))))
            drawSign(&cm, scale: scale)
            for i in stride(from: 2, through: 0, by: -1) {
                drawTier(&cm, i)
                drawPacks(&cm, on: i)
            }
            return
        }

        let endCap = f.kind == .end_cap
        let frame = Color(UIColor(hex: endCap ? 0x26292d : 0xc7ccd3))
        let W = f.width
        let base = f.surfaces[0].y
        cm.fill(rect(-W / 2, base, W, f.body - base), with: .color(Color(UIColor(hex: endCap ? 0x3a3e44 : 0xeceff2))))
        for s in f.surfaces {
            // The shadow each shelf casts on the back panel.
            let r = CGRect(x: -W / 2, y: -(s.y - 2), width: W, height: 8)
            cm.fill(Path(r), with: .linearGradient(Gradient(colors: [.black.opacity(0.14), .black.opacity(0)]),
                                                     startPoint: CGPoint(x: 0, y: r.minY), endPoint: CGPoint(x: 0, y: r.maxY)))
        }
        cm.fill(rect(-W / 2, 0, W, base), with: .color(frame))
        cm.fill(rect(-W / 2, 0, W, 2), with: .color(.black.opacity(0.12)))
        for s in f.surfaces {
            cm.fill(rect(-W / 2 + 3, s.y - 2, W - 6, 2), with: .color(Color(UIColor(hex: endCap ? 0xe9ebee : 0xf8f9fa))))
        }
        for i in f.surfaces.indices { drawPacks(&cm, on: i) }
        for s in f.surfaces {
            cm.fill(rect(-W / 2 + 3, s.y - 5.5, W - 6, 3.5, radius: 0.6), with: .color(Self.orange))
        }
        for t in layout.tags {
            cm.fill(rect(t.x - 3.5, t.y - 5, 7, 2.6, radius: 0.4), with: .color(.white))
        }
        cm.fill(rect(-W / 2, 0, 3, f.body), with: .color(frame))
        cm.fill(rect(W / 2 - 3, 0, 3, f.body), with: .color(frame))
        cm.fill(rect(-W / 2, f.body - 3, W, 3), with: .color(frame))
        drawSign(&cm, scale: scale)
    }

    /// A rectangle given by its bottom edge, in centimetres with y up.
    private func rect(_ x: Double, _ y: Double, _ w: Double, _ h: Double, radius: Double = 0) -> Path {
        let r = CGRect(x: x, y: -(y + h), width: w, height: h)
        return radius > 0 ? Path(roundedRect: r, cornerRadius: radius) : Path(r)
    }

    private func drawTier(_ cm: inout GraphicsContext, _ i: Int) {
        let w = DisplayLayout.standTiers[i].w
        let y = Double(i) * DisplayLayout.tier
        let face = rect(-w / 2, y, w, DisplayLayout.tier, radius: 0.8)
        cm.fill(face, with: .linearGradient(Gradient(colors: [Color(UIColor(hex: 0xdcb487)), Color(UIColor(hex: 0xc99d6d))]),
                                             startPoint: CGPoint(x: 0, y: -(y + DisplayLayout.tier)), endPoint: CGPoint(x: 0, y: -y)))
        cm.fill(rect(-w / 2, y + DisplayLayout.tier - 1, w, 1), with: .color(Color(UIColor(hex: 0xecd0aa))))
        cm.fill(rect(-w / 2, y + DisplayLayout.tier - 6, w, 4), with: .color(Self.orange))
    }

    private func drawPacks(_ cm: inout GraphicsContext, on surface: Int) {
        for pack in layout.packs where pack.surface == surface {
            let item = model.items[pack.itemIndex]
            var at = cm
            at.translateBy(x: pack.x, y: -pack.y)
            PackArt.draw(DisplayLayout.shape(for: item.category), color: Theme.packUIColor(item.colorIndex), in: &at)
        }
    }

    /// The campaign sign: the title shrunk to fit, the price or note under it.
    private func drawSign(_ cm: inout GraphicsContext, scale: Double) {
        guard let text = model.sign else { return }
        let s = layout.fixture.sign
        let box = CGRect(x: s.x, y: -(s.y + s.h), width: s.w, height: s.h)
        var sign = cm
        sign.clip(to: Path(roundedRect: box, cornerRadius: 1.6))
        sign.fill(Path(box), with: .color(Color(UIColor(hex: s.colorHex))))
        let r = s.h * 0.62
        sign.fill(Path(ellipseIn: CGRect(x: box.maxX - s.h * 0.2 - r, y: box.minY + s.h * 0.12 - r, width: r * 2, height: r * 2)),
                  with: .color(.white.opacity(0.12)))
        sign.fill(Path(CGRect(x: box.minX, y: box.maxY - 1.4, width: s.w, height: 1.4)), with: .color(.black.opacity(0.12)))

        // Text is laid out in points, so it is drawn unscaled at the sign's position on the canvas.
        let pad = s.h * 0.24
        let room = (s.w - pad * 2) * scale
        func fitted(_ string: String, size: Double, weight: Font.Weight) -> GraphicsContext.ResolvedText {
            var points = size * scale
            var resolved = cm.resolve(Text(string).font(.system(size: points, weight: weight)).foregroundColor(.white))
            while resolved.measure(in: CGSize(width: CGFloat.infinity, height: CGFloat.infinity)).width > room, points > 6 {
                points -= 1
                resolved = cm.resolve(Text(string).font(.system(size: points, weight: weight)).foregroundColor(.white))
            }
            return resolved
        }
        var flat = sign
        flat.scaleBy(x: 1 / scale, y: 1 / scale)
        let left = (box.minX + pad) * scale
        let title = fitted(text.title, size: s.h * (text.detail == nil ? 0.5 : 0.4), weight: .heavy)
        flat.draw(title, at: CGPoint(x: left, y: (box.minY + s.h * (text.detail == nil ? 0.5 : 0.36)) * scale), anchor: .leading)
        if let detail = text.detail {
            let small = fitted(detail, size: s.h * 0.24, weight: .semibold)
            flat.draw(small, at: CGPoint(x: left, y: (box.minY + s.h * 0.74) * scale), anchor: .leading)
        }
    }
}

/// One pack standing on (0, 0) with up as negative y, in its product's colour; the shading overlay gives it volume.
private enum PackArt {
    static func draw(_ shape: DisplayLayout.PackShape, color: UIColor, in g: inout GraphicsContext) {
        let w = shape.w, h = shape.h
        let fill = Color(uiColor: color)
        let label = Color.white.opacity(0.92)
        switch shape.kind {
        case .carton:
            var body = Path()
            body.move(to: CGPoint(x: -w / 2, y: 0))
            body.addLine(to: CGPoint(x: -w / 2, y: -h + 3))
            body.addLine(to: CGPoint(x: -w / 2 + 0.9, y: -h + 1))
            body.addLine(to: CGPoint(x: w / 2 - 0.9, y: -h + 1))
            body.addLine(to: CGPoint(x: w / 2, y: -h + 3))
            body.addLine(to: CGPoint(x: w / 2, y: 0))
            body.closeSubpath()
            g.fill(body, with: .color(fill))
            g.fill(Path(roundedRect: CGRect(x: -w / 2 + 0.9, y: -h, width: w - 1.8, height: 1.2), cornerRadius: 0.3),
                   with: .color(Color(uiColor: darker(color, 0.25))))
            g.fill(Path(CGRect(x: -w / 2, y: -h * 0.62, width: w, height: h * 0.3)), with: .color(label))
            g.fill(Path(ellipseIn: CGRect(x: -w * 0.17, y: -h * 0.47 - w * 0.17, width: w * 0.34, height: w * 0.34)), with: .color(fill))
            shade(body, in: &g)
        case .bottle:
            var body = Path()
            body.move(to: CGPoint(x: -w / 2, y: -1))
            body.addQuadCurve(to: CGPoint(x: -w / 2 + 1, y: 0), control: CGPoint(x: -w / 2, y: 0))
            body.addLine(to: CGPoint(x: w / 2 - 1, y: 0))
            body.addQuadCurve(to: CGPoint(x: w / 2, y: -1), control: CGPoint(x: w / 2, y: 0))
            body.addLine(to: CGPoint(x: w / 2, y: -14))
            body.addCurve(to: CGPoint(x: 1.3, y: -20.5), control1: CGPoint(x: w / 2, y: -17.5), control2: CGPoint(x: 1.3, y: -17))
            body.addLine(to: CGPoint(x: 1.3, y: -22))
            body.addLine(to: CGPoint(x: -1.3, y: -22))
            body.addLine(to: CGPoint(x: -1.3, y: -20.5))
            body.addCurve(to: CGPoint(x: -w / 2, y: -14), control1: CGPoint(x: -1.3, y: -17), control2: CGPoint(x: -w / 2, y: -17.5))
            body.closeSubpath()
            g.fill(body, with: .color(fill))
            g.fill(Path(roundedRect: CGRect(x: -1.6, y: -h, width: 3.2, height: 2.4), cornerRadius: 0.5),
                   with: .color(Color(uiColor: darker(color, 0.45))))
            g.fill(Path(CGRect(x: -w / 2, y: -12.5, width: w, height: 6.5)), with: .color(label))
            g.fill(Path(roundedRect: CGRect(x: -w / 2 + 1.2, y: -10.4, width: w - 2.4, height: 1.4), cornerRadius: 0.4), with: .color(fill))
            shade(body, in: &g)
        case .loaf:
            var body = Path()
            body.move(to: CGPoint(x: -w / 2, y: -1))
            body.addQuadCurve(to: CGPoint(x: -w / 2 + 1, y: 0), control: CGPoint(x: -w / 2, y: 0))
            body.addLine(to: CGPoint(x: w / 2 - 1, y: 0))
            body.addQuadCurve(to: CGPoint(x: w / 2, y: -1), control: CGPoint(x: w / 2, y: 0))
            body.addLine(to: CGPoint(x: w / 2, y: -h * 0.55))
            body.addCurve(to: CGPoint(x: -w / 2, y: -h * 0.55), control1: CGPoint(x: w / 2, y: -h * 1.08), control2: CGPoint(x: -w / 2, y: -h * 1.08))
            body.closeSubpath()
            g.fill(body, with: .color(fill))
            for x in [-5.0, 0, 5] {
                var cut = Path()
                cut.move(to: CGPoint(x: x - 1.6, y: -h * 0.62))
                cut.addQuadCurve(to: CGPoint(x: x + 1.6, y: -h * 0.78), control: CGPoint(x: x, y: -h * 0.92))
                g.stroke(cut, with: .color(.white.opacity(0.5)), style: StrokeStyle(lineWidth: 0.7, lineCap: .round))
            }
            g.fill(Path(roundedRect: CGRect(x: -4, y: -3.9, width: 8, height: 2.4), cornerRadius: 0.6), with: .color(label))
            shade(body, in: &g)
        case .bag:
            let c = 1.4
            let crimp = Color(uiColor: darker(color, 0.2))
            g.fill(teeth(w: w, from: -h + c, to: -h), with: .color(crimp))
            g.fill(teeth(w: w, from: -c, to: 0), with: .color(crimp))
            var body = Path()
            body.move(to: CGPoint(x: -w / 2 + 0.4, y: -c))
            body.addQuadCurve(to: CGPoint(x: -w / 2 + 0.4, y: -h + c), control: CGPoint(x: -w / 2 - 0.5, y: -h / 2))
            body.addLine(to: CGPoint(x: w / 2 - 0.4, y: -h + c))
            body.addQuadCurve(to: CGPoint(x: w / 2 - 0.4, y: -c), control: CGPoint(x: w / 2 + 0.5, y: -h / 2))
            body.closeSubpath()
            g.fill(body, with: .color(fill))
            g.fill(Path(ellipseIn: CGRect(x: -w * 0.3, y: -h / 2 - h * 0.2, width: w * 0.6, height: h * 0.4)), with: .color(label))
            g.fill(Path(ellipseIn: CGRect(x: -w * 0.13, y: -h / 2 - h * 0.07, width: w * 0.26, height: h * 0.14)), with: .color(fill))
            shade(body, in: &g)
        case .tray:
            let body = Path(roundedRect: CGRect(x: -w / 2, y: -h, width: w, height: h), cornerRadius: 0.5)
            g.fill(body, with: .color(fill))
            g.fill(Path(roundedRect: CGRect(x: -w / 2 + 1.5, y: -h + 0.9, width: 5.5, height: h - 1.8), cornerRadius: 0.4), with: .color(label))
            g.fill(Path(CGRect(x: -w / 2 + 0.5, y: -h, width: w - 1, height: 0.6)), with: .color(.white.opacity(0.45)))
            shade(body, in: &g)
        case .fruit:
            let r = w / 2
            let body = Path(ellipseIn: CGRect(x: -r, y: -w, width: w, height: w))
            g.fill(body, with: .color(fill))
            g.fill(body, with: .radialGradient(
                Gradient(stops: [.init(color: .white.opacity(0.45), location: 0), .init(color: .white.opacity(0), location: 0.35),
                                 .init(color: .black.opacity(0.25), location: 1)]),
                center: CGPoint(x: -r * 0.3, y: -w + r * 0.6), startRadius: 0, endRadius: w * 0.75))
            var stem = Path()
            stem.move(to: CGPoint(x: 0, y: -w + 0.4))
            stem.addQuadCurve(to: CGPoint(x: 1, y: -w - 1.2), control: CGPoint(x: 0.3, y: -w - 0.8))
            g.stroke(stem, with: .color(Color(UIColor(hex: 0x5b3a1e))), style: StrokeStyle(lineWidth: 0.5, lineCap: .round))
            var leaf = g
            leaf.translateBy(x: 1.7, y: -w - 0.6)
            leaf.rotate(by: .degrees(-25))
            leaf.fill(Path(ellipseIn: CGRect(x: -1.3, y: -0.55, width: 2.6, height: 1.1)), with: .color(Color(UIColor(hex: 0x3f8f3a))))
        }
    }

    /// Light from the left, shadow on the right, across the pack's width.
    private static func shade(_ path: Path, in g: inout GraphicsContext) {
        let b = path.boundingRect
        g.fill(path, with: .linearGradient(
            Gradient(stops: [.init(color: .white.opacity(0.28), location: 0), .init(color: .white.opacity(0), location: 0.3),
                             .init(color: .black.opacity(0), location: 0.68), .init(color: .black.opacity(0.2), location: 1)]),
            startPoint: CGPoint(x: b.minX, y: b.midY), endPoint: CGPoint(x: b.maxX, y: b.midY)))
    }

    /// The crimped seal of a snack bag, between two heights.
    private static func teeth(w: Double, from y0: Double, to y1: Double) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: -w / 2 + 0.4, y: y0))
        for i in 0...10 {
            p.addLine(to: CGPoint(x: -w / 2 + 0.4 + (w - 0.8) * Double(i) / 10, y: i % 2 == 1 ? y1 : y0))
        }
        p.addLine(to: CGPoint(x: w / 2 - 0.4, y: y0))
        p.closeSubpath()
        return p
    }

    private static func darker(_ color: UIColor, _ by: CGFloat) -> UIColor {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        color.getRed(&r, green: &g, blue: &b, alpha: &a)
        return UIColor(red: r * (1 - by), green: g * (1 - by), blue: b * (1 - by), alpha: a)
    }
}
