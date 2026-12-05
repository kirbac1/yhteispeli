import SwiftUI

/// The first screen when no one is signed in: what the app is for, one card per role, then sign in.
/// Tapping a role card opens the sign-in with that role already chosen.
struct LandingView: View {
    @Environment(AppModel.self) private var model
    @State private var path: [OrgKind] = []

    var body: some View {
        NavigationStack(path: $path) {
            CardScreen {
                hero
                if let notice = model.notice { Banner(kind: .info, message: notice) }
                CardHeading(text: String(localized: "Who are you?", bundle: .app))
                ForEach(OrgKind.allCases) { kind in
                    NavigationLink(value: kind) { RolePitchCard(kind: kind) }
                        .buttonStyle(PressableCard())
                }
                CardHeading(text: String(localized: "How it works", bundle: .app))
                howItWorks
                Label {
                    Text("Portfolio project, not affiliated with Kesko. All stores, people and products are made up (the fictional chain Ruokapiste).")
                } icon: {
                    Image(systemName: "info.circle")
                }
                .font(.footnote)
                .foregroundStyle(.secondary)
                .padding(.horizontal, 4)
            }
            .safeAreaInset(edge: .bottom) {
                NavigationLink(value: OrgKind.store) {
                    Label("Sign in", systemImage: "person.crop.circle.badge.checkmark")
                }
                .buttonStyle(.primary)
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .background(.bar)
            }
            .navigationTitle("Welcome")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { LanguageToolbarItem() }
            .navigationDestination(for: OrgKind.self) { SignInView(kind: $0) }
            // After an expired sign-in, go straight to the people: the notice says why.
            .onAppear { if model.notice != nil, path.isEmpty { path = [.store] } }
        }
    }

    /// An orange band with the name and what the app is for, white on orange like a grocery app's front page.
    private var hero: some View {
        VStack(alignment: .leading, spacing: 12) {
            BrandMark(size: 60, inverted: true)
            Text("Yhteispeli").font(.largeTitle.weight(.black))
            Text("Suppliers and stores plan campaigns together")
                .font(.title3.weight(.heavy))
                .fixedSize(horizontal: false, vertical: true)
            Text("Suppliers propose, stores reply in a minute, the chain office sees it all.")
                .font(.subheadline.weight(.semibold))
                .opacity(0.95)
                .fixedSize(horizontal: false, vertical: true)
        }
        .foregroundStyle(.white)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(22)
        .background {
            RoundedRectangle(cornerRadius: cardRadius, style: .continuous).fill(Theme.header)
                .overlay(alignment: .bottomTrailing) {
                    Circle().fill(Color.white.opacity(0.10)).frame(width: 190, height: 190).offset(x: 60, y: 70)
                }
                .overlay(alignment: .topTrailing) {
                    Circle().fill(Color.white.opacity(0.08)).frame(width: 90, height: 90).offset(x: -40, y: 30)
                }
                .clipShape(RoundedRectangle(cornerRadius: cardRadius, style: .continuous))
        }
    }

    private var howItWorks: some View {
        VStack(alignment: .leading, spacing: 14) {
            step(1, String(localized: "A supplier proposes a campaign", bundle: .app), kind: .supplier)
            step(2, String(localized: "Stores reply with their units", bundle: .app), kind: .store)
            step(3, String(localized: "The confirmed campaign goes to order", bundle: .app), kind: .chain)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
    }

    private func step(_ number: Int, _ text: String, kind: OrgKind) -> some View {
        HStack(spacing: 12) {
            Text(verbatim: "\(number)")
                .font(.headline)
                .foregroundStyle(.white)
                .frame(width: 32, height: 32)
                .background(kind.tint, in: Circle())
                .accessibilityHidden(true)
            Text(text).font(.subheadline.weight(.medium)).fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// One role on the landing: its icon, its name and what it gets out of the app.
private struct RolePitchCard: View {
    let kind: OrgKind

    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: kind.symbol)
                .font(.title2.weight(.semibold))
                .foregroundStyle(kind.tint)
                .frame(width: 52, height: 52)
                .background(kind.tint.opacity(0.12), in: Circle())
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(kind.title).font(.headline)
                Text(kind.pitch).font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
        }
        .card()
        .contentShape(Rectangle())
    }
}

/// Store | Supplier | Chain office as a row of round icons, like a grocery app's quick actions: the chosen one
/// fills orange.
struct RoleToggle: View {
    @Binding var selection: OrgKind
    /// The circle grows with the text size, up to what still fits three across; the icon is sized from it.
    @ScaledMetric(relativeTo: .title3) private var scaledCircle: CGFloat = 58
    private var circle: CGFloat { min(scaledCircle, 96) }

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            ForEach(OrgKind.allCases) { kind in
                let on = kind == selection
                Button {
                    withAnimation(.spring(duration: 0.3)) { selection = kind }
                } label: {
                    VStack(spacing: 6) {
                        Image(systemName: on ? "\(kind.symbol).fill" : kind.symbol)
                            .font(.system(size: circle * 0.38, weight: .semibold))
                            .foregroundStyle(on ? Theme.onAccent : Theme.accent)
                            .frame(width: circle, height: circle)
                            .background(on ? Theme.cta : Theme.surface, in: Circle())
                            .overlay(Circle().stroke(on ? Color.clear : Theme.cta.opacity(0.45), lineWidth: 1.5))
                            .scaleEffect(on ? 1.06 : 1)
                        Text(kind.title)
                            .font(.caption.weight(on ? .bold : .semibold))
                            .foregroundStyle(on ? Color.primary : Color.secondary)
                            .multilineTextAlignment(.center)
                            .lineLimit(2)
                            .minimumScaleFactor(0.8)
                    }
                    .frame(maxWidth: .infinity)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(.vertical, 4)
        .sensoryFeedback(.selection, trigger: selection)
    }
}

extension OrgKind {
    var symbol: String {
        switch self {
        case .store: return "storefront"
        case .supplier: return "shippingbox"
        case .chain: return "building.2"
        }
    }

    var tint: Color {
        switch self {
        case .store: return Theme.good
        case .supplier: return Theme.packColor(1)
        case .chain: return Theme.packColor(4)
        }
    }

    var pitch: String {
        switch self {
        case .store: return String(localized: "Reply to campaign invitations in three taps, before the deadline.", bundle: .app)
        case .supplier: return String(localized: "Propose campaigns, see which stores are in, confirm the order.", bundle: .app)
        case .chain: return String(localized: "Every campaign and every store reply at a glance.", bundle: .app)
        }
    }
}
