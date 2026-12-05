import SwiftUI

/// The local sign-in stub: pick a seeded person (GET /dev/users), get a token (POST /dev/token), load /me.
/// In production this screen becomes the company sign-in; nothing after it changes.
/// Pushed from the landing, with the role the person tapped there.
struct SignInView: View {
    @State var kind: OrgKind

    var body: some View {
        PeopleScreen(kind: $kind) {
            Label {
                Text("Local demo: pick a person to act as. In production you sign in with your company account (Microsoft Entra ID).")
            } icon: {
                Image(systemName: "lock.shield")
            }
            .font(.footnote)
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .card(padding: 14)
        } done: {}
        .navigationTitle("Sign in")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { LanguageToolbarItem() }
    }
}

/// From the account menu: become someone else, in any role, without signing out first.
struct SwitchUserView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var kind: OrgKind

    init(current: OrgKind) { _kind = State(initialValue: current) }

    var body: some View {
        NavigationStack {
            PeopleScreen(kind: $kind) {
                if let me = model.me, let active = model.active {
                    HStack(spacing: 12) {
                        Avatar(name: me.name, size: 48)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Signed in as").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                            Text(me.name).font(.headline)
                            Text("\(active.organization.name) · \(active.role.label)")
                                .font(.subheadline).foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        Image(systemName: active.organization.kind.symbol)
                            .font(.title3.weight(.semibold))
                            .foregroundStyle(active.organization.kind.tint)
                            .accessibilityHidden(true)
                    }
                    .card(tint: active.organization.kind.tint)
                }
            } done: { dismiss() }
            .navigationTitle("Switch user")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            }
        }
    }
}

/// A person's initials in a coloured circle. The colour comes from the name, so it stays the same everywhere.
struct Avatar: View {
    let name: String
    var size: CGFloat = 44
    var body: some View {
        Text(Self.initials(name))
            .font(size > 46 ? .title3.weight(.semibold) : .headline)
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            // Sum of the scalars, not hashValue: that changes on every launch.
            .background(Theme.avatarColor(name.unicodeScalars.reduce(0) { $0 + Int($1.value) }), in: Circle())
            .accessibilityHidden(true)
    }

    static func initials(_ name: String) -> String {
        name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined()
    }
}

/// The people to act as, for sign-in and for switching: a role toggle, then person cards, searched by the server.
struct PeopleScreen<Header: View>: View {
    @Environment(AppModel.self) private var model
    @Binding var kind: OrgKind
    @ViewBuilder let header: Header
    /// Called after a successful sign-in, for example to close the switch sheet.
    let done: () -> Void
    @State private var users: Loadable<DevUsers> = .loading
    @State private var search = ""
    @State private var signingIn: DevUser.ID?
    @State private var error: APIError?

    var body: some View {
        CardScreen {
            header
            if let notice = model.notice { Banner(kind: .info, message: notice) }
            if let error { Banner(kind: .error, message: error.message) }
            RoleToggle(selection: $kind)
            switch users {
            case .loading:
                ProgressView().frame(maxWidth: .infinity).padding(.vertical, 30)
            case .failed(let error):
                Banner(kind: error.isOffline ? .offline : .error,
                       message: error.isOffline ? String(localized: "Can't reach the local API at \(APIClient.defaultBaseURL.absoluteString). Start it with npm run dev.", bundle: .app) : error.message,
                       actionTitle: String(localized: "Try again", bundle: .app)) { Task { await load() } }
            case .loaded(let all, _):
                people(all)
            }
        }
        .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Name, store or region")
        // The server searches: at chain scale there are tens of thousands of people. Wait for typing to pause.
        .task(id: search) {
            if !search.isEmpty { try? await Task.sleep(for: .milliseconds(300)) }
            if !Task.isCancelled { await load() }
        }
        .refreshable { await load() }
    }

    @ViewBuilder private func people(_ all: DevUsers) -> some View {
        // Already searched by the server; it sends the first matches of each kind and how many there are in all.
        let rows = all.users(kind)
        let total = all.matches(kind)
        if search.trimmingCharacters(in: .whitespaces).isEmpty {
            let suggested = Self.suggested(rows, all: all)
            if !suggested.isEmpty {
                CardHeading(text: String(localized: "Try these", bundle: .app))
                // Their own stack: these people are listed again under Everyone, and two rows with the same id in
                // CardScreen's LazyVStack leave the second one blank.
                VStack(alignment: .leading, spacing: 14) {
                    ForEach(suggested) { row($0, note: Self.why($0, all: all)) }
                }
            }
            CardHeading(text: String(localized: "Everyone (\(Format.units(total)))", bundle: .app))
            ForEach(rows) { row($0) }
        } else {
            CardHeading(text: rows.isEmpty ? String(localized: "No one matches “\(search)”", bundle: .app) : String(localized: "\(total) found", bundle: .app))
            ForEach(rows) { row($0) }
        }
        more(shown: rows.count, total: total)
            .font(.footnote).foregroundStyle(.secondary).padding(.horizontal, 4)
    }

    @ViewBuilder private func more(shown: Int, total: Int) -> some View {
        if total > shown {
            Text("Showing \(Format.units(shown)) of \(Format.units(total)). Search to find the others.")
        }
    }

    private func row(_ user: DevUser, note: String? = nil) -> some View {
        Button {
            Task { await signIn(user) }
        } label: {
            HStack(spacing: 12) {
                Avatar(name: user.userName)
                VStack(alignment: .leading, spacing: 2) {
                    Text(user.userName).font(.body.weight(.semibold)).foregroundStyle(.primary)
                    Text([user.organization, user.region].compactMap { $0 }.joined(separator: " · "))
                        .font(.subheadline).foregroundStyle(.secondary)
                    Text(user.role.label).font(.subheadline.weight(.medium)).foregroundStyle(kind.tint)
                    if let note { Text(note).font(.footnote).foregroundStyle(.secondary) }
                }
                // Full width for the text; a Spacer here would take half of it at large sizes.
                .frame(maxWidth: .infinity, alignment: .leading)
                if isCurrent(user) {
                    Text("You").font(.caption.weight(.bold)).foregroundStyle(Theme.onAccent)
                        .padding(.horizontal, 8).padding(.vertical, 4)
                        .background(kind.tint, in: Capsule())
                } else if signingIn == user.id { ProgressView() } else {
                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                }
            }
            .card(padding: 14, tint: isCurrent(user) ? kind.tint : nil)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableCard())
        .disabled(signingIn != nil || isCurrent(user))
        .accessibilityHint("Signs in as \(user.userName)")
    }

    private func isCurrent(_ user: DevUser) -> Bool {
        model.phase == .signedIn && model.me?.id == user.userId && model.activeOrganizationId == user.organizationId
    }

    /// One person per interesting role, so a demo does not have to scroll through 300 stores.
    static func suggested(_ rows: [DevUser], all: DevUsers) -> [DevUser] {
        var seen = Set<String>()
        var picked: [DevUser] = []
        let multi = Dictionary(grouping: rows, by: \.userId).filter { $0.value.count > 1 }
        for user in rows {
            let key: String
            if multi[user.userId] != nil { key = "multi" } else { key = user.role.rawValue }
            if seen.insert(key).inserted { picked.append(user) }
        }
        return picked
    }

    static func why(_ user: DevUser, all: DevUsers) -> String? {
        let count = all.users(.store).filter { $0.userId == user.userId }.count
        if count > 1 { return String(localized: "Works in \(count) stores: switch between them in the app.", bundle: .app) }
        switch user.role {
        case .retailer, .manager: return String(localized: "Replies for the store.", bundle: .app)
        case .staff: return String(localized: "Sees invitations, cannot reply.", bundle: .app)
        case .admin: return String(localized: "Full access for the organization.", bundle: .app)
        case .key_account: return String(localized: "Runs campaigns, can confirm.", bundle: .app)
        case .viewer: return String(localized: "Read-only.", bundle: .app)
        case .category_manager: return String(localized: "Sees their categories only.", bundle: .app)
        }
    }

    private func load() async {
        do {
            users = .loaded(try await APIClient(loader: model.loader).devUsers(search: search), cachedAt: nil)
        } catch let e as APIError {
            users = .failed(e)
        } catch {}
    }

    private func signIn(_ user: DevUser) async {
        signingIn = user.id
        error = nil
        defer { signingIn = nil }
        do {
            try await model.signIn(as: user)
            done()
        } catch let e as APIError {
            error = e
        } catch {}
    }
}
