import SwiftUI
import UIKit

/// Yhteispeli's look: system colours and text styles, plus the brand orange.
enum Theme {
    /// The brand orange #ff6a00, for fills: the mark, the display sign, shelf strips.
    static let brand = Color(red: 1, green: 0x6A / 255, blue: 0)
    static let brandUI = UIColor(red: 1, green: 0x6A / 255, blue: 0, alpha: 1)
    /// Orange for text and tints: darker in light mode, lighter in dark mode, so it keeps 4.5:1 contrast.
    static let accent = Color("AccentColor")
    /// Text on an `accent` fill: white on the dark orange, near-black on the light one.
    static let onAccent = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 0.08, alpha: 1) : .white })
    static let accentSoft = Color(UIColor {
        $0.userInterfaceStyle == .dark
            ? UIColor(red: 0.23, green: 0.14, blue: 0.08, alpha: 1)
            : UIColor(red: 1.0, green: 0.94, blue: 0.89, alpha: 1)
    })

    static let good = Color(UIColor {
        $0.userInterfaceStyle == .dark
            ? UIColor(red: 0.30, green: 0.75, blue: 0.50, alpha: 1)
            : UIColor(red: 0.11, green: 0.47, blue: 0.29, alpha: 1)
    })
    static let bad = Color(UIColor {
        $0.userInterfaceStyle == .dark
            ? UIColor(red: 0.95, green: 0.47, blue: 0.43, alpha: 1)
            : UIColor(red: 0.70, green: 0.15, blue: 0.12, alpha: 1)
    })
    static let waiting = Color(UIColor {
        $0.userInterfaceStyle == .dark
            ? UIColor(red: 0.96, green: 0.76, blue: 0.25, alpha: 1)
            : UIColor(red: 0.55, green: 0.38, blue: 0.0, alpha: 1)
    })

    /// Pack colours, one per product row, the same list as the web's PACK_COLORS.
    static let packHex: [UInt32] = [0xff6a00, 0x2b59c3, 0x1f8a5b, 0xf3b500, 0x8f3985, 0x0ea5a4, 0xd1495b]
    static func packUIColor(_ index: Int) -> UIColor { UIColor(hex: packHex[index % packHex.count]) }
    static func packColor(_ index: Int) -> Color { Color(uiColor: packUIColor(index)) }
}

extension UIColor {
    convenience init(hex: UInt32, alpha: CGFloat = 1) {
        self.init(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255,
                  blue: CGFloat(hex & 0xff) / 255, alpha: alpha)
    }
}

/// The main action: a full-width orange button that grows with Dynamic Type.
struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity, minHeight: 50)
            .padding(.horizontal, 12)
            .foregroundStyle(isEnabled ? Theme.onAccent : Color.secondary)
            .background(isEnabled ? Theme.accent : Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .opacity(configuration.isPressed ? 0.8 : 1)
    }
}

extension ButtonStyle where Self == PrimaryButtonStyle {
    static var primary: PrimaryButtonStyle { PrimaryButtonStyle() }
}

/// The app's mark: two overlapping rounded squares (a supplier and a store planning together).
struct BrandMark: View {
    var size: CGFloat = 44
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.26, style: .continuous).fill(Theme.brand)
            Image(systemName: "square.on.square.fill")
                .font(.system(size: size * 0.5, weight: .bold))
                .foregroundStyle(.white)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
