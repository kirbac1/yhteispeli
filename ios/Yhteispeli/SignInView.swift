import SwiftUI

/// The local sign-in stub: pick a seeded person (GET /dev/users), get a token (POST /dev/token), load /me.
/// In production this screen becomes the company sign-in; nothing after it changes.
struct SignInView: View {
    @Environment(AppModel.self) private var model
    @State private var users: Loadable<DevUsers> = .loading
    @State private var kind: OrgKind = .store
    @State private var search = ""
    @State private var signingIn: DevUser.ID?
    @State private var error: APIError?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        NavigationStack {
            List {
                Section {
                    header
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 8, leading: 4, bottom: 4, trailing: 4))

                if let notice = model.notice {
                    Section { Banner(kind: .info, message: notice) }
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets())
                }
                if let error {
                    Section { Banner(kind: .error, message: error.message) }
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets())
                }

                Section {
                    Picker("Organization type", selection: $kind) {
                        ForEach(OrgKind.allCases) { Text($0.title).tag($0) }
                    }
                    .pickerStyle(.segmented)
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())

                switch users {
                case .loading:
                    Section { HStack { Spacer(); ProgressView(); Spacer() } }
                case .failed(let error):
                    Section {
                        Banner(kind: error.isOffline ? .offline : .error,
                               message: error.isOffline ? String(localized: "Can't reach the local API at \(APIClient.defaultBaseURL.absoluteString). Start it with npm run dev.", bundle: .app) : error.message,
                               actionTitle: String(localized: "Try again", bundle: .app)) { Task { await load() } }
                    }
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                case .loaded(let all, _):
                    people(all)
                }
            }
            .listSectionSpacing(.compact)
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Name, store or region")
            .navigationTitle("Sign in")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { LanguageToolbarItem() }
            // The server searches: at chain scale there are tens of thousands of people. Wait for typing to pause.
            .task(id: search) {
                if !search.isEmpty { try? await Task.sleep(for: .milliseconds(300)) }
                if !Task.isCancelled { await load() }
            }
            .refreshable { await load() }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 12) {
            // At accessibility sizes the title gets the full width under the mark.
            let layout = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 12))
            layout {
                BrandMark(size: 52)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Yhteispeli").font(.largeTitle.weight(.bold))
                    Text("Suppliers and stores plan campaigns together")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Label {
                Text("Portfolio project, not affiliated with Kesko. All stores, people and products are made up (the fictional chain Ruokapiste).")
            } icon: {
                Image(systemName: "info.circle")
            }
            .font(.footnote)
            .foregroundStyle(.secondary)
            Text("Local sign-in: pick a person to act as.")
                .font(.subheadline.weight(.semibold))
        }
    }

    @ViewBuilder private func people(_ all: DevUsers) -> some View {
        // Already searched by the server; it sends the first matches of each kind and how many there are in all.
        let rows = all.users(kind)
        let total = all.matches(kind)
        if search.trimmingCharacters(in: .whitespaces).isEmpty {
            let suggested = Self.suggested(rows, all: all)
            if !suggested.isEmpty {
                Section("Try these") {
                    ForEach(suggested) { row($0, note: Self.why($0, all: all)) }
                }
            }
            Section {
                ForEach(rows) { row($0) }
            } header: {
                Text("Everyone (\(Format.units(total)))")
            } footer: {
                more(shown: rows.count, total: total)
            }
        } else {
            Section {
                ForEach(rows) { row($0) }
            } header: {
                Text(rows.isEmpty ? String(localized: "No one matches “\(search)”", bundle: .app) : String(localized: "\(total) found", bundle: .app))
            } footer: {
                more(shown: rows.count, total: total)
            }
        }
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
                VStack(alignment: .leading, spacing: 2) {
                    Text(user.userName).font(.body.weight(.semibold)).foregroundStyle(.primary)
                    Text([user.organization, user.region].compactMap { $0 }.joined(separator: " · "))
                        .font(.subheadline).foregroundStyle(.secondary)
                    Text(user.role.label).font(.subheadline).foregroundStyle(Theme.accent)
                    if let note { Text(note).font(.footnote).foregroundStyle(.secondary) }
                }
                // Full width for the text; a Spacer here would take half of it at large sizes.
                .frame(maxWidth: .infinity, alignment: .leading)
                if signingIn == user.id { ProgressView() } else {
                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(signingIn != nil)
        .accessibilityHint("Signs in as \(user.userName)")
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
        } catch let e as APIError {
            error = e
        } catch {}
    }
}
