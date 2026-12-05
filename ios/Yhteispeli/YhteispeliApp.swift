import SwiftUI

@main
struct YhteispeliApp: App {
    @State private var model = AppModel()

    init() {
        // Heavy titles, as grocery apps set their headings; scaled, so Dynamic Type still applies.
        let bar = UINavigationBar.appearance()
        bar.largeTitleTextAttributes = [.font: UIFontMetrics(forTextStyle: .largeTitle).scaledFont(for: .systemFont(ofSize: 34, weight: .heavy))]
        bar.titleTextAttributes = [.font: UIFontMetrics(forTextStyle: .headline).scaledFont(for: .systemFont(ofSize: 17, weight: .bold))]
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .tint(Theme.accent)
        }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Group {
            switch model.phase {
            case .starting:
                ProgressView().task { await model.restore() }
            case .signedOut:
                LandingView()
            case .signedIn:
                if let active = model.active {
                    home(for: active)
                        // A new organization starts from a fresh home, so nothing from the previous one lingers.
                        .id(active.organization.id)
                }
            }
        }
        .animation(.default, value: model.phase)
        .environment(\.locale, model.language.locale)
        // A new language redraws every screen and reloads it, so API messages come back in that language too.
        .id(model.language)
    }

    @ViewBuilder private func home(for membership: Membership) -> some View {
        switch membership.organization.kind {
        case .store: StoreTabs(membership: membership)
        case .supplier: SupplierTabs(membership: membership)
        case .chain: OverviewView(membership: membership)
        }
    }
}

/// Top-right on every home: FI | EN, then the account menu.
struct HomeToolbar: ToolbarContent {
    var body: some ToolbarContent {
        LanguageToolbarItem()
        ToolbarItem(placement: .topBarTrailing) { AccountMenu() }
    }
}

/// Who you are, which organization you act for, switching, signing out.
struct AccountMenu: View {
    @Environment(AppModel.self) private var model
    @State private var switching = false

    var body: some View {
        Menu {
            if let me = model.me, let active = model.active {
                Section("\(me.name) · \(active.role.label)") {
                    if me.memberships.count > 1 {
                        Picker("Act for", selection: Binding(
                            get: { active.organization.id },
                            set: { model.switchTo($0) }
                        )) {
                            ForEach(me.memberships) { m in
                                Label("\(m.organization.name) · \(m.role.label)", systemImage: m.organization.kind.symbol)
                                    .tag(m.organization.id)
                            }
                        }
                        .pickerStyle(.inline)
                    } else {
                        Label(active.organization.name, systemImage: active.organization.kind.symbol)
                    }
                }
            }
            Button { switching = true } label: {
                Label("Switch user", systemImage: "person.2.badge.gearshape")
            }
            Button(role: .destructive) { model.signOut() } label: {
                Label("Sign out", systemImage: "rectangle.portrait.and.arrow.right")
            }
        } label: {
            Image(systemName: "person.crop.circle")
                .imageScale(.large)
                .accessibilityLabel("Account and organization")
        }
        .sheet(isPresented: $switching) {
            SwitchUserView(current: model.active?.organization.kind ?? .store)
        }
    }
}
