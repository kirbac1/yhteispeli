import SwiftUI

// The app's building blocks: every screen is a column of cards on the warm background, one idea per card.

/// The corner radius every card shares.
let cardRadius: CGFloat = 18

/// A white card with a hairline on the warm background; a tint washes it lightly, a peach card for the money and
/// the progress.
struct CardModifier: ViewModifier {
    var padding: CGFloat = 16
    var tint: Color? = nil

    func body(content: Content) -> some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(padding)
            .background {
                RoundedRectangle(cornerRadius: cardRadius, style: .continuous)
                    .fill(Theme.surface)
                    .overlay {
                        if let tint {
                            RoundedRectangle(cornerRadius: cardRadius, style: .continuous).fill(tint.opacity(0.09))
                        }
                    }
                    .overlay {
                        RoundedRectangle(cornerRadius: cardRadius, style: .continuous)
                            .stroke(tint?.opacity(0.18) ?? Theme.hairline, lineWidth: 1)
                    }
                    .shadow(color: Color(red: 0.45, green: 0.25, blue: 0.1).opacity(0.05), radius: 6, y: 2)
            }
    }
}

extension View {
    func card(padding: CGFloat = 16, tint: Color? = nil) -> some View {
        modifier(CardModifier(padding: padding, tint: tint))
    }
}

/// A screen of cards: scrolls, keeps the grouped background, and gives cards their side margins.
struct CardScreen<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 14) { content }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
        }
        .background(Theme.background)
        .scrollDismissesKeyboard(.interactively)
    }
}

/// A bold heading above a group of cards, as a grocery app titles its sections.
struct CardHeading: View {
    let text: String
    var body: some View {
        Text(text)
            .font(.title3.weight(.heavy))
            .foregroundStyle(.primary)
            .padding(.horizontal, 2)
            .padding(.top, 10)
            .accessibilityAddTraits(.isHeader)
    }
}

/// A category's colour and symbol: what a campaign is about, at a glance.
struct CategoryBadge: View {
    let category: String?
    var size: CGFloat = 48

    static func symbol(_ category: String?) -> String {
        switch category {
        case "dairy": return "drop.fill"
        case "bakery": return "birthday.cake.fill"
        case "drinks": return "waterbottle.fill"
        case "snacks": return "popcorn.fill"
        case "frozen": return "snowflake"
        case "produce": return "carrot.fill"
        default: return "shippingbox.fill"
        }
    }

    static func color(_ category: String?) -> Color {
        let i = category.flatMap { CampaignQuery.categories.firstIndex(of: $0) } ?? 0
        return Theme.packColor(i)
    }

    /// A soft tile in the category's colour, like a product picture on a white card.
    var body: some View {
        let color = Self.color(category)
        RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
            .fill(color.opacity(0.14))
            .overlay {
                Image(systemName: Self.symbol(category))
                    .font(.system(size: size * 0.46, weight: .semibold))
                    .foregroundStyle(color)
            }
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

/// A product's picture stand-in: its category symbol on a soft tile in its pack colour (the colour it has on the
/// display), with the discount sticker on the corner.
struct ProductThumb: View {
    let product: CampaignProduct
    let colorIndex: Int
    var size: CGFloat = 58

    var body: some View {
        let color = Theme.packColor(colorIndex)
        RoundedRectangle(cornerRadius: size * 0.24, style: .continuous)
            .fill(color.opacity(0.14))
            .overlay {
                Image(systemName: CategoryBadge.symbol(product.category))
                    .font(.system(size: size * 0.42, weight: .semibold))
                    .foregroundStyle(color)
            }
            .frame(width: size, height: size)
            .overlay(alignment: .topLeading) {
                if let off = DiscountBadge.percent(list: product.listPriceCents, promo: product.promoPriceCents) {
                    DiscountBadge(percent: off, size: 36).offset(x: -10, y: -10)
                }
            }
            .accessibilityHidden(true)
    }
}

/// The campaign price as a shelf label, the list price struck through beside it.
struct ProductPrices: View {
    let product: CampaignProduct

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            PriceTag(cents: product.promoPriceCents, size: 24)
            if product.listPriceCents > product.promoPriceCents {
                Text(Format.money(product.listPriceCents))
                    .font(.footnote.weight(.medium))
                    .strikethrough()
                    .foregroundStyle(.secondary)
                    .accessibilityLabel("list price \(Format.money(product.listPriceCents))")
            }
        }
    }
}

/// "3 days left": red when it is close, so the next thing to do stands out.
struct CountdownChip: View {
    let replyBy: String
    var today: String = Format.helsinkiToday()

    var body: some View {
        let days = Format.daysLeft(until: replyBy, today: today) ?? 99
        let color = days <= 2 ? Theme.bad : days <= 7 ? Theme.waiting : Theme.good
        Label(Format.replyBy(replyBy, today: today), systemImage: days <= 2 ? "flame.fill" : "hourglass")
            .font(.caption.weight(.bold))
            .foregroundStyle(color)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(color.opacity(0.14), in: Capsule())
    }
}

/// A ring that fills as a share grows: replies given, stores joined.
struct ProgressRing<Label: View>: View {
    let value: Double
    var tint: Color = Theme.accent
    var size: CGFloat = 64
    var line: CGFloat = 8
    @ViewBuilder let label: Label

    var body: some View {
        ZStack {
            Circle().stroke(tint.opacity(0.16), lineWidth: line)
            Circle()
                .trim(from: 0, to: max(0.001, min(1, value)))
                .stroke(tint, style: StrokeStyle(lineWidth: line, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .animation(.spring(duration: 0.8), value: value)
            label
        }
        .frame(width: size, height: size)
    }
}

/// A thin bar with a share filled: "204 of 628 stores joined".
struct MeterBar: View {
    let value: Double
    var tint: Color = Theme.accent

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(tint.opacity(0.15))
                Capsule().fill(tint).frame(width: max(6, geo.size.width * min(1, max(0, value))))
            }
        }
        .frame(height: 8)
        .animation(.spring(duration: 0.6), value: value)
        .accessibilityHidden(true)
    }
}

/// A number with an icon and a label, three to a card.
struct InlineStat: View {
    let value: String
    let label: String
    let symbol: String
    let tint: Color

    var body: some View {
        VStack(spacing: 4) {
            Image(systemName: symbol).font(.subheadline).foregroundStyle(tint)
            Text(value).font(.headline.weight(.bold).monospacedDigit()).lineLimit(1).minimumScaleFactor(0.7)
            Text(label).font(.caption2).foregroundStyle(.secondary).multilineTextAlignment(.center).lineLimit(2)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 4)
        .accessibilityElement(children: .combine)
    }
}

/// A card that opens a screen: a whole-card tap target without the list's chevron outside it.
struct CardLink<Value: Hashable, Content: View>: View {
    let value: Value
    @ViewBuilder let content: Content

    var body: some View {
        NavigationLink(value: value) {
            content
                .card()
                .contentShape(RoundedRectangle(cornerRadius: cardRadius, style: .continuous))
        }
        .buttonStyle(PressableCard())
    }
}

/// A card that shrinks a little under the finger.
struct PressableCard: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(.primary)
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.spring(duration: 0.25), value: configuration.isPressed)
    }
}

/// A big choice card: an icon, a title and a line, selected or not.
struct ChoiceCard: View {
    let title: String
    let detail: String
    let symbol: String
    var tint: Color = Theme.accent
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 14) {
                Image(systemName: symbol)
                    .font(.title2.weight(.semibold))
                    .foregroundStyle(selected ? .white : tint)
                    .frame(width: 52, height: 52)
                    .background(selected ? tint : tint.opacity(0.14), in: Circle())
                VStack(alignment: .leading, spacing: 3) {
                    Text(title).font(.headline)
                    Text(detail).font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                    .font(.title2)
                    .foregroundStyle(selected ? tint : Color(.tertiaryLabel))
            }
            .card()
            .overlay {
                RoundedRectangle(cornerRadius: cardRadius, style: .continuous)
                    .stroke(selected ? tint : .clear, lineWidth: 2)
            }
        }
        .buttonStyle(PressableCard())
        .accessibilityAddTraits(selected ? .isSelected : [])
        .sensoryFeedback(.selection, trigger: selected)
    }
}

/// Dots for "step 2 of 3".
struct StepDots: View {
    let current: Int
    let count: Int

    var body: some View {
        HStack(spacing: 6) {
            ForEach(0..<count, id: \.self) { i in
                Capsule()
                    .fill(i <= current ? Theme.accent : Color(.systemGray4))
                    .frame(width: i == current ? 24 : 8, height: 8)
            }
        }
        .animation(.spring(duration: 0.35), value: current)
        .accessibilityElement()
        .accessibilityLabel(String(localized: "Step \(current + 1) of \(count)", bundle: .app))
    }
}

/// A paging state for a list of cards: a spinner, an error, an empty note, or the cards with the next page at the end.
struct CampaignCards<Card: View, Empty: View>: View {
    let pager: CampaignPager
    @ViewBuilder let card: (CampaignSummary) -> Card
    @ViewBuilder let empty: () -> Empty
    @Environment(AppModel.self) private var model

    var body: some View {
        switch pager.state {
        case .loading:
            ProgressView().frame(maxWidth: .infinity).padding(.vertical, 40)
        case .failed(let error):
            ContentUnavailableView {
                Label(error.isOffline ? "No connection" : "Could not load",
                      systemImage: error.isOffline ? "wifi.slash" : "exclamationmark.triangle")
            } description: {
                Text(error.message)
            } actions: {
                Button("Try again") { Task { await pager.start(model) } }.buttonStyle(.pill)
            }
        case .loaded(let page, _):
            if page.items.isEmpty {
                empty().padding(.vertical, 20)
            } else {
                CardHeading(text: String(localized: "\(page.total) found", bundle: .app))
                ForEach(page.items) { card($0) }
                if page.items.count < page.total {
                    if let moreError = pager.moreError {
                        Button { pager.retryMore() } label: { Label(moreError.message, systemImage: "arrow.clockwise") }
                            .frame(maxWidth: .infinity)
                    } else {
                        // Loads the next page as this spinner scrolls into view.
                        ProgressView()
                            .frame(maxWidth: .infinity)
                            .task(id: page.items.count) { await pager.loadMore(model) }
                    }
                }
            }
        }
    }
}

/// Which campaigns (tabs) and the category, region and sort menus, in a card.
struct FilterCard: View {
    let pager: CampaignPager
    let states: [CampaignQuery.State]
    var regions: [String] = []

    var body: some View {
        // On the background, not in a card: tabs and chips read as part of the list they filter.
        CampaignFilters(pager: pager, states: states, regions: regions)
            .padding(.top, 2)
    }
}

/// The acting organization as an orange header band: who you act for, at the top of each home, the way a grocery
/// app shows your own store first.
struct OrganizationCard<Trailing: View>: View {
    let membership: Membership
    @ViewBuilder var trailing: Trailing
    @ScaledMetric(relativeTo: .title3) private var iconSize: CGFloat = 46

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .font(.system(size: iconSize * 0.44, weight: .bold))
                .foregroundStyle(Theme.brand)
                .frame(width: iconSize, height: iconSize)
                .background(Color.white, in: Circle())
            VStack(alignment: .leading, spacing: 2) {
                Text(membership.organization.name).font(.headline.weight(.heavy))
                Text(membership.role.label).font(.subheadline.weight(.semibold)).opacity(0.95)
            }
            .foregroundStyle(.white)
            Spacer(minLength: 0)
            trailing
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background {
            // The circle is an overlay, so it cannot make the band taller than the card (a ZStack would).
            RoundedRectangle(cornerRadius: cardRadius, style: .continuous).fill(Theme.header)
                .overlay(alignment: .topTrailing) {
                    // A soft circle in the corner, so the band is not flat.
                    Circle().fill(Color.white.opacity(0.10)).frame(width: 120, height: 120).offset(x: 40, y: -50)
                }
                .clipShape(RoundedRectangle(cornerRadius: cardRadius, style: .continuous))
        }
        .accessibilityElement(children: .combine)
    }

    private var icon: String {
        switch membership.organization.kind {
        case .store: return "storefront.fill"
        case .supplier: return "shippingbox.fill"
        case .chain: return "building.2.fill"
        }
    }
}

extension OrganizationCard where Trailing == EmptyView {
    init(membership: Membership) { self.init(membership: membership) { EmptyView() } }
}

/// A full-screen moment after a reply is saved: a badge pops in, a burst of dots flies out, then it fades.
struct Celebration: View {
    let title: String
    let detail: String
    let symbol: String
    var tint: Color = Theme.good
    @State private var shown = false

    var body: some View {
        ZStack {
            Color.black.opacity(shown ? 0.35 : 0).ignoresSafeArea()
            VStack(spacing: 16) {
                ZStack {
                    ForEach(0..<14, id: \.self) { i in
                        let angle = Double(i) / 14 * 2 * .pi
                        Circle()
                            .fill(Theme.packColor(i))
                            .frame(width: 10, height: 10)
                            .offset(x: shown ? cos(angle) * 110 : 0, y: shown ? sin(angle) * 110 : 0)
                            .opacity(shown ? 0 : 1)
                            .animation(.easeOut(duration: 0.9), value: shown)
                    }
                    Circle().fill(tint).frame(width: 104, height: 104)
                        .shadow(color: tint.opacity(0.5), radius: 20)
                    Image(systemName: symbol)
                        .font(.system(size: 50, weight: .bold))
                        .foregroundStyle(.white)
                }
                .scaleEffect(shown ? 1 : 0.3)
                Text(title).font(.title2.weight(.bold)).multilineTextAlignment(.center)
                Text(detail).font(.headline).foregroundStyle(.secondary).multilineTextAlignment(.center)
            }
            .padding(28)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 28, style: .continuous))
            .padding(40)
            .scaleEffect(shown ? 1 : 0.8)
            .opacity(shown ? 1 : 0)
        }
        .onAppear { withAnimation(.spring(duration: 0.5, bounce: 0.45)) { shown = true } }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isModal)
    }
}
