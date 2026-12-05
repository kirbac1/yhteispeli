import SwiftUI
import UIKit

/// Yhteispeli's look, in the style of a Finnish grocery app: a warm background, white cards with a hairline,
/// orange pill buttons and steppers, round price stickers. System text styles, so Dynamic Type still works.
enum Theme {
    /// The brand orange #ff6a00, for fills: the mark, the display sign, shelf strips.
    static let brand = Color(red: 1, green: 0x6A / 255, blue: 0)
    static let brandUI = UIColor(red: 1, green: 0x6A / 255, blue: 0, alpha: 1)
    /// Orange for fills under text (buttons, stickers, the stepper's +), with `onAccent` on it: the accent's own
    /// dark orange in light mode, 4.7:1 under white, because labels are 17 pt and stickers smaller, which need
    /// 4.5:1; a bright orange under near-black in dark mode.
    static let cta = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: 0xFF7A1A) : UIColor(hex: 0xC44F00) })
    /// The screen behind the cards: a warm off-white, a warm near-black in dark mode.
    static let background = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: 0x15110E) : UIColor(hex: 0xFBF6F1) })
    /// A card's own fill.
    static let surface = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: 0x241E1A) : .white })
    /// The thin line around cards and chips.
    static let hairline = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 1, alpha: 0.09) : UIColor(hex: 0xEDE2D7) })
    /// The orange header band at the top of each home: at least 4.5:1 under white at both ends, and still above it
    /// under the band's soft white circles, so the 15 pt role line reads.
    static let header = LinearGradient(colors: [Color(UIColor(hex: 0xC44F00)), Color(UIColor(hex: 0xA83A00))],
                                       startPoint: .topLeading, endPoint: .bottomTrailing)
    /// Orange for text and tints: darker in light mode, lighter in dark mode, so it keeps 4.5:1 contrast.
    static let accent = Color("AccentColor")
    /// Text and symbols on any of the coloured fills here (`cta`, `accent`, `good`, `waiting`, `blue`, `purple`): white in
    /// light mode, where they are dark, near-black in dark mode, where they are light. 4.5:1 or more on each.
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

    /// The supplier's blue and the chain office's purple, for role names, badges and icons: the pack colours in light
    /// mode, over 6:1 with white; lighter in dark mode, so they keep 5:1 as text on a dark card and under `onAccent`.
    static let blue = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: 0x688CDE) : UIColor(hex: 0x2B59C3) })
    static let purple = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: 0xC670BC) : UIColor(hex: 0x8F3985) })

    /// Pack colours, one per product row, the same list as the web's PACK_COLORS. For fills without text on them:
    /// white on the orange, yellow or teal is under 3:1.
    static let packHex: [UInt32] = [0xff6a00, 0x2b59c3, 0x1f8a5b, 0xf3b500, 0x8f3985, 0x0ea5a4, 0xd1495b]
    static func packUIColor(_ index: Int) -> UIColor { UIColor(hex: packHex[index % packHex.count]) }
    static func packColor(_ index: Int) -> Color { Color(uiColor: packUIColor(index)) }

    /// Avatar circles: the pack colours' hues, deepened where needed so white initials keep 4.6:1, in either mode.
    static let avatarHex: [UInt32] = [0xC44F00, 0x2B59C3, 0x1E8457, 0x946E00, 0x8F3985, 0x0B8282, 0xCF4255]
    static func avatarColor(_ index: Int) -> Color { Color(uiColor: UIColor(hex: avatarHex[index % avatarHex.count])) }
}

extension UIColor {
    convenience init(hex: UInt32, alpha: CGFloat = 1) {
        self.init(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255,
                  blue: CGFloat(hex & 0xff) / 255, alpha: alpha)
    }
}

/// The main action: an orange pill that grows with Dynamic Type. Full width by default; `.pill` fits its label.
struct PrimaryButtonStyle: ButtonStyle {
    var fullWidth = true
    @Environment(\.isEnabled) private var isEnabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.bold))
            .multilineTextAlignment(.center)
            .frame(maxWidth: fullWidth ? .infinity : nil, minHeight: 50)
            .padding(.horizontal, fullWidth ? 12 : 22)
            .foregroundStyle(isEnabled ? Theme.onAccent : Color.secondary)
            .background(isEnabled ? Theme.cta : Color(.tertiarySystemFill), in: Capsule())
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.spring(duration: 0.2), value: configuration.isPressed)
    }
}

extension ButtonStyle where Self == PrimaryButtonStyle {
    static var primary: PrimaryButtonStyle { PrimaryButtonStyle() }
    static var pill: PrimaryButtonStyle { PrimaryButtonStyle(fullWidth: false) }
}

/// The second action next to a primary one: an orange outline pill (back, save draft).
struct OutlineButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.bold))
            .lineLimit(1)
            .frame(minWidth: 50, minHeight: 50)
            .padding(.horizontal, 16)
            .foregroundStyle(isEnabled ? Theme.accent : Color.secondary)
            .background(Theme.surface, in: Capsule())
            .overlay(Capsule().stroke(isEnabled ? Theme.cta : Theme.hairline, lineWidth: 1.5))
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.spring(duration: 0.2), value: configuration.isPressed)
    }
}

extension ButtonStyle where Self == OutlineButtonStyle {
    static var outline: OutlineButtonStyle { OutlineButtonStyle() }
}

/// A price as on a shelf label: whole euros big, cents raised and small. VoiceOver reads the plain amount.
struct PriceTag: View {
    let cents: Int
    var size: CGFloat = 26
    var color: Color = .primary
    @ScaledMetric(relativeTo: .title) private var scale: CGFloat = 1

    var body: some View {
        let s = size * scale
        HStack(alignment: .top, spacing: 1) {
            Text(verbatim: "\(cents / 100)")
                .font(.system(size: s, weight: .heavy))
            VStack(alignment: .leading, spacing: -s * 0.08) {
                Text(verbatim: String(format: "%02d", cents % 100))
                    .font(.system(size: s * 0.5, weight: .heavy))
                Text(verbatim: "€")
                    .font(.system(size: s * 0.36, weight: .bold))
            }
            .padding(.top, s * 0.1)
        }
        .monospacedDigit()
        .foregroundStyle(color)
        .fixedSize()
        .accessibilityElement()
        .accessibilityLabel(Format.money(cents))
    }
}

/// A round sticker with the discount, "−25 %", tilted a little like one stuck on by hand.
struct DiscountBadge: View {
    let percent: Int
    var size: CGFloat = 46
    @ScaledMetric(relativeTo: .body) private var scale: CGFloat = 1

    /// The discount in whole percent, or nil when the campaign price is not below the list price.
    static func percent(list: Int, promo: Int) -> Int? {
        guard list > 0, promo < list else { return nil }
        let p = Int((Double(list - promo) / Double(list) * 100).rounded())
        return p > 0 ? p : nil
    }

    var body: some View {
        // Grows with the text, but not past 1.5×: at the largest sizes it would cover the product it sits on.
        let s = size * min(scale, 1.5)
        Text(Double(-percent) / 100, format: .percent)
            .font(.system(size: s * 0.28, weight: .heavy))
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .padding(4)
            .foregroundStyle(Theme.onAccent)
            .frame(width: s, height: s)
            .background(Theme.cta, in: Circle())
            .rotationEffect(.degrees(-10))
            .accessibilityLabel(String(localized: "\(percent) percent off", bundle: .app))
    }
}

/// One option of `UnderlineTabs`.
struct TabOption<Value: Hashable>: Identifiable {
    let value: Value
    let label: String
    var id: String { label }
}

/// Tabs with an orange underline under the chosen one, for what a list shows. Scrolls sideways when long.
struct UnderlineTabs<Value: Hashable>: View {
    @Binding var selection: Value
    let options: [TabOption<Value>]
    @Namespace private var namespace

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 22) {
                ForEach(options) { option in
                    let on = option.value == selection
                    Button {
                        withAnimation(.spring(duration: 0.3)) { selection = option.value }
                    } label: {
                        VStack(spacing: 7) {
                            Text(option.label)
                                .font(.subheadline.weight(on ? .bold : .medium))
                                .foregroundStyle(on ? Color.primary : Color.secondary)
                            ZStack {
                                Capsule().fill(Color.clear).frame(height: 3)
                                if on {
                                    Capsule().fill(Theme.cta).frame(height: 3)
                                        .matchedGeometryEffect(id: "underline", in: namespace)
                                }
                            }
                        }
                        .fixedSize()
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            .padding(.horizontal, 2)
        }
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        .background(alignment: .bottom) { Theme.hairline.frame(height: 1) }
        .sensoryFeedback(.selection, trigger: selection)
    }
}

/// A filter menu's label as an outlined chip: "All categories", "Reply by".
struct ChipLabel: View {
    let title: String
    let symbol: String

    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: symbol).foregroundStyle(Theme.accent)
            Text(title).foregroundStyle(Color.primary)
            Image(systemName: "chevron.down").font(.caption2.weight(.bold)).foregroundStyle(.secondary)
        }
        .font(.subheadline.weight(.semibold))
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .background(Theme.surface, in: Capsule())
        .overlay(Capsule().stroke(Theme.hairline, lineWidth: 1))
    }
}

/// The app's mark: two overlapping rounded squares (a supplier and a store planning together).
/// Inverted, it is white with an orange symbol, for the orange header.
struct BrandMark: View {
    var size: CGFloat = 44
    var inverted = false
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.26, style: .continuous).fill(inverted ? Color.white : Theme.brand)
            Image(systemName: "square.on.square.fill")
                .font(.system(size: size * 0.5, weight: .bold))
                .foregroundStyle(inverted ? Theme.brand : Color.white)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
