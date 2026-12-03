import SwiftUI

@main
struct YhteispeliApp: App {
    @State private var model = AppModel()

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
                SignInView()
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
        case .store: InvitationsView(membership: membership)
        case .supplier: CampaignsView(membership: membership)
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
                                Label("\(m.organization.name) · \(m.role.label)", systemImage: icon(m.organization.kind))
                                    .tag(m.organization.id)
                            }
                        }
                        .pickerStyle(.inline)
                    } else {
                        Label(active.organization.name, systemImage: icon(active.organization.kind))
                    }
                }
            }
            Button(role: .destructive) { model.signOut() } label: {
                Label("Sign out", systemImage: "rectangle.portrait.and.arrow.right")
            }
        } label: {
            Image(systemName: "person.crop.circle")
                .imageScale(.large)
                .accessibilityLabel("Account and organization")
        }
    }

    private func icon(_ kind: OrgKind) -> String {
        switch kind {
        case .store: return "storefront"
        case .supplier: return "shippingbox"
        case .chain: return "building.2"
        }
    }
}

/// The acting organization under the title, so a person in two stores always sees which one they reply for.
struct OrganizationCaption: View {
    let membership: Membership
    var body: some View {
        Text("\(membership.organization.name) · \(membership.role.label)")
            .font(.subheadline)
            .foregroundStyle(.secondary)
    }
}
