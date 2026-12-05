import SwiftUI
import XCTest
@testable import Yhteispeli

/// Text on Theme's coloured fills, and those colours as text on a card, keep 4.5:1 (WCAG AA for text under 18 pt)
/// in light and in dark mode.
final class ContrastTests: XCTestCase {
    private let fills: [(String, Color)] = [
        ("cta", Theme.cta), ("accent", Theme.accent), ("good", Theme.good),
        ("waiting", Theme.waiting), ("blue", Theme.blue), ("purple", Theme.purple),
    ]

    private func ratio(_ a: Color, _ b: Color, _ scheme: ColorScheme) -> Double {
        var environment = EnvironmentValues()
        environment.colorScheme = scheme
        func luminance(_ color: Color) -> Double {
            let c = color.resolve(in: environment)
            return 0.2126 * Double(c.linearRed) + 0.7152 * Double(c.linearGreen) + 0.0722 * Double(c.linearBlue)
        }
        let (x, y) = (luminance(a), luminance(b))
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    func testOnAccentReadsOnEveryFill() {
        for scheme in [ColorScheme.light, .dark] {
            for (name, fill) in fills {
                XCTAssertGreaterThanOrEqual(ratio(Theme.onAccent, fill, scheme), 4.5, "\(name) in \(scheme)")
            }
        }
    }

    /// Role names, "Earned" and the like are these colours as text on a card.
    func testFillsReadAsTextOnACard() {
        for scheme in [ColorScheme.light, .dark] {
            for (name, fill) in fills where name != "cta" {
                XCTAssertGreaterThanOrEqual(ratio(fill, Theme.surface, scheme), 4.5, "\(name) in \(scheme)")
            }
            for kind in OrgKind.allCases {
                XCTAssertGreaterThanOrEqual(ratio(kind.tint, Theme.surface, scheme), 4.5, "\(kind) in \(scheme)")
            }
        }
    }

    func testWhiteInitialsReadOnEveryAvatar() {
        for (i, hex) in Theme.avatarHex.enumerated() {
            XCTAssertGreaterThanOrEqual(ratio(.white, Theme.avatarColor(i), .light), 4.5, String(format: "#%06X", hex))
        }
    }

    /// Guards the test itself: if colours stopped resolving per scheme, the dark checks above would pass on light values.
    func testColoursResolvePerScheme() {
        XCTAssertGreaterThan(ratio(Theme.good, .black, .dark), ratio(Theme.good, .black, .light))
        XCTAssertGreaterThan(ratio(Theme.blue, .black, .dark), ratio(Theme.blue, .black, .light))
    }
}
