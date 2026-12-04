import SwiftUI

// MARK: Supplier: campaigns

/// A supplier's home: its campaigns by status, with how stores are replying.
struct CampaignsView: View {
    let membership: Membership
    @Environment(AppModel.self) private var model
    @State private var state: Loadable<[CampaignSummary]> = .loading

    private static let order: [CampaignStatus] = [.proposed, .draft, .confirmed, .cancelled]

    var body: some View {
        NavigationStack {
            LoadableView(state: state, retry: load) { campaigns in
                List {
                    Section {
                        OrganizationCaption(membership: membership)
                            .listRowBackground(Color.clear)
                            .listRowInsets(EdgeInsets(top: 0, leading: 4, bottom: 0, trailing: 4))
                        if let cachedAt = state.cachedAt {
                            OfflineBanner(cachedAt: cachedAt).listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                        }
                    }
                    ForEach(Self.order, id: \.self) { status in
                        let group = campaigns.filter { $0.status == status }
                        if !group.isEmpty {
                            Section {
                                ForEach(group) { CampaignRow(campaign: $0, showSupplier: false) }
                            } header: {
                                Text(status == .proposed ? String(localized: "Waiting for stores (\(group.count))", bundle: .app) : "\(status.label) (\(group.count))")
                            } footer: {
                                if status == .draft { Text("Invite stores to drafts on the web.") }
                            }
                        }
                    }
                }
                .listSectionSpacing(.compact)
                .overlay {
                    if campaigns.isEmpty {
                        ContentUnavailableView("No campaigns yet", systemImage: "megaphone",
                                               description: Text("Create a campaign on the web; it shows up here."))
                    }
                }
                .refreshable { await load() }
            }
            .navigationTitle("Campaigns")
            .toolbar { HomeToolbar() }
            .navigationDestination(for: CampaignSummary.self) { c in
                CampaignDetailView(campaignId: c.id, title: c.shortTitle, membership: membership, onChange: load)
            }
            .task { await load() }
        }
    }

    private func load() async {
        do {
            let fetched = try await model.client.campaigns()
            state = .loaded(fetched.value, cachedAt: fetched.cachedAt)
        } catch let error as APIError {
            if !model.handle(error), state.value == nil { state = .failed(error) }
        } catch {}
    }
}

struct CampaignRow: View {
    let campaign: CampaignSummary
    var showSupplier: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        NavigationLink(value: campaign) {
            VStack(alignment: .leading, spacing: 6) {
                let layout = typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                    : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
                layout {
                    Text(showSupplier ? campaign.title : campaign.shortTitle).font(.headline)
                    if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
                    StatusChip(campaign.status)
                }
                Label(Format.period(campaign.startsOn, campaign.endsOn), systemImage: "calendar")
                    .font(.subheadline).foregroundStyle(.secondary)
                if campaign.status == .proposed {
                    Label(Format.replyBy(campaign.replyBy), systemImage: "clock")
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                if campaign.replies.total > 0 {
                    ReplyBar(replies: campaign.replies)
                    Text("\(Format.units(campaign.plannedUnits)) units · support \(Format.money(campaign.supportCents))")
                        .font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                }
            }
            .padding(.vertical, 4)
        }
    }
}

// MARK: Campaign detail (supplier and chain office)

struct CampaignDetailView: View {
    let campaignId: String
    let title: String
    let membership: Membership
    let onChange: () async -> Void

    @Environment(AppModel.self) private var model
    @State private var state: Loadable<CampaignDetail> = .loading
    @State private var filter: ReplyStatus? = nil
    @State private var askConfirm = false
    @State private var busy = false
    @State private var error: APIError?
    @State private var notice: String?

    var body: some View {
        LoadableView(state: state, retry: load) { c in
            List {
                header(c)
                if let cachedAt = state.cachedAt {
                    Section { OfflineBanner(cachedAt: cachedAt) }.listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                }
                summary(c)
                if membership.can(.campaignsWrite), c.status == .proposed { confirmSection(c) }
                if let notice, !(membership.can(.campaignsWrite) && c.status == .proposed) {
                    Section { Banner(kind: .success, message: notice) }.listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                }
                productsSection(c)
                repliesSection(c)
            }
            .listSectionSpacing(.compact)
            .refreshable { await load() }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    private func header(_ c: CampaignDetail) -> some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                Text(c.shortTitle).font(.title2.weight(.bold))
                Text(c.supplier.name).font(.subheadline).foregroundStyle(.secondary)
                Label(Format.period(c.startsOn, c.endsOn), systemImage: "calendar").font(.subheadline).foregroundStyle(.secondary)
                Label(c.status == .proposed ? Format.replyBy(c.replyBy) : String(localized: "Reply by \(Format.day(c.replyBy))", bundle: .app), systemImage: "clock")
                    .font(.subheadline).foregroundStyle(.secondary)
                StatusChip(c.status)
            }
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets(top: 4, leading: 4, bottom: 4, trailing: 4))
        }
    }

    @ViewBuilder private func summary(_ c: CampaignDetail) -> some View {
        Section("Store replies") {
            ReplyBar(replies: c.replies).padding(.vertical, 4)
        }
        Section {
            StatGrid {
                StatTile(label: "Accepted", value: Format.units(c.replies.accepted), symbol: "checkmark.circle", tint: Theme.good)
                StatTile(label: "Awaiting", value: Format.units(c.replies.awaiting), symbol: "clock", tint: Theme.waiting)
                StatTile(label: "Planned units", value: Format.units(c.plannedUnits), symbol: "shippingbox")
                StatTile(label: "Support", value: Format.money(c.supportCents), symbol: "eurosign.circle")
            }
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets())
        }
    }

    private func confirmSection(_ c: CampaignDetail) -> some View {
        Section {
            Text(c.replies.accepted > 0
                 ? String(localized: "Confirm to go ahead with the \(c.replies.accepted) stores that accepted. Stores that have not replied are left out.", bundle: .app)
                 : String(localized: "You can confirm once at least one store has accepted.", bundle: .app))
                .font(.subheadline)
            if let error {
                Banner(kind: error.isOffline ? .offline : .error, message: error.message)
            } else if let notice {
                Banner(kind: .success, message: notice)
            }
            Button {
                askConfirm = true
            } label: {
                if busy { ProgressView().tint(Theme.onAccent) } else { Text("Confirm campaign") }
            }
            .buttonStyle(.primary)
            .disabled(busy || c.replies.accepted == 0 || state.cachedAt != nil)
            .confirmationDialog("Confirm this campaign?", isPresented: $askConfirm, titleVisibility: .visible) {
                Button("Confirm with \(c.replies.accepted) stores") { Task { await confirm(c) } }
                Button("Not yet", role: .cancel) {}
            } message: {
                Text(c.replies.awaiting > 0
                     ? String(localized: "Stores that accepted go ahead (\(c.replies.accepted)). Stores that have not replied are left out (\(c.replies.awaiting)). Stores can no longer change their replies.", bundle: .app)
                     : String(localized: "Stores that accepted go ahead (\(c.replies.accepted)). Stores can no longer change their replies.", bundle: .app))
            }
            .listRowInsets(EdgeInsets(top: 8, leading: 12, bottom: 8, trailing: 12))
        }
    }

    private func productsSection(_ c: CampaignDetail) -> some View {
        Section("Products") {
            ForEach(Array(c.products.enumerated()), id: \.element.id) { i, p in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Circle().fill(Theme.packColor(i)).frame(width: 12, height: 12).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(p.name).font(.body.weight(.medium))
                        Text("\(Format.money(p.promoPriceCents)) (list \(Format.money(p.listPriceCents))) · support \(Format.money(p.supportCentsPerUnit)) / unit")
                            .font(.subheadline).foregroundStyle(.secondary)
                        Text("\(Category.title(p.category)) · GTIN \(p.gtin)").font(.footnote).foregroundStyle(.tertiary)
                    }
                }
            }
        }
    }

    private func repliesSection(_ c: CampaignDetail) -> some View {
        let shown = c.participations.filter { filter == nil || $0.status == filter }
        return Section {
            Picker("Show", selection: $filter) {
                Text("All").tag(ReplyStatus?.none)
                Text("Accepted").tag(ReplyStatus?.some(.accepted))
                Text("Declined").tag(ReplyStatus?.some(.declined))
                Text("Awaiting").tag(ReplyStatus?.some(.invited))
            }
            .pickerStyle(.segmented)
            if shown.isEmpty {
                Text(c.participations.isEmpty ? String(localized: "No stores invited yet.", bundle: .app) : String(localized: "No stores here.", bundle: .app)).foregroundStyle(.secondary)
            }
            ForEach(shown) { p in
                VStack(alignment: .leading, spacing: 3) {
                    // Name and chip on one line when they fit, stacked at large text sizes.
                    ViewThatFits(in: .horizontal) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(p.storeName).font(.body.weight(.medium))
                            Spacer(minLength: 8)
                            StatusChip(p.status)
                        }
                        VStack(alignment: .leading, spacing: 4) {
                            Text(p.storeName).font(.body.weight(.medium))
                            StatusChip(p.status)
                        }
                    }
                    Text([p.region, p.display?.label, p.status == .accepted ? String(localized: "\(Format.units(p.plannedUnits)) units", bundle: .app) : nil]
                        .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                .accessibilityElement(children: .combine)
            }
        } header: {
            Text("Stores (\(Format.units(c.participations.count)))")
        }
    }

    private func load() async {
        do {
            let fetched = try await model.client.campaign(campaignId)
            state = .loaded(fetched.value, cachedAt: fetched.cachedAt)
        } catch let e as APIError {
            if !model.handle(e), state.value == nil { state = .failed(e) }
        } catch {}
    }

    private func confirm(_ c: CampaignDetail) async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            let updated = try await model.client.confirm(c.id)
            state = .loaded(updated, cachedAt: nil)
            notice = String(localized: "Confirmed with \(updated.replies.accepted) stores.", bundle: .app)
            await onChange()
        } catch let e as APIError {
            if !model.handle(e) { error = e }
        } catch {}
    }
}

// MARK: Chain office: overview

struct OverviewView: View {
    let membership: Membership
    @Environment(AppModel.self) private var model
    @State private var state: Loadable<Overview> = .loading
    // Thousands of campaigns at chain scale: the totals come from /overview, the list pages through /campaigns.
    @State private var pager = CampaignPager(CampaignQuery(state: .open))

    var body: some View {
        NavigationStack {
            LoadableView(state: state, retry: load) { overview in
                List {
                    Section {
                        OrganizationCaption(membership: membership)
                            .listRowBackground(Color.clear)
                            .listRowInsets(EdgeInsets(top: 0, leading: 4, bottom: 0, trailing: 4))
                        if let categories = membership.categories {
                            Banner(kind: .info, message: String(localized: "Showing campaigns with products in your categories: \(categories.map(Category.name).joined(separator: ", ")).", bundle: .app))
                                .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                        }
                        if let cachedAt = state.cachedAt ?? pager.state.cachedAt {
                            OfflineBanner(cachedAt: cachedAt).listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                        }
                    }
                    Section("Totals") {
                        StatGrid {
                            StatTile(label: "Campaigns", value: Format.units(overview.totals.campaigns), symbol: "megaphone")
                            StatTile(label: "Awaiting reply", value: Format.units(overview.totals.awaiting), symbol: "clock", tint: Theme.waiting)
                            StatTile(label: "Planned units", value: Format.units(overview.totals.plannedUnits), symbol: "shippingbox")
                            StatTile(label: "Supplier support", value: Format.wholeMoney(overview.totals.supportCents), symbol: "eurosign.circle")
                        }
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets())
                    }
                    Section("Store replies") {
                        ReplyBar(replies: overview.totals.replies).padding(.vertical, 4)
                    }
                    if overview.totals.campaigns == 0 {
                        Section { Text("No supplier has proposed a campaign yet.").foregroundStyle(.secondary) }
                    } else {
                        Section {
                            CampaignFilters(pager: pager, states: [.open, .closed], regions: overview.regions ?? [])
                                .listRowBackground(Color.clear)
                                .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                        }
                        CampaignRows(pager: pager) {
                            CampaignRow(campaign: $0, showSupplier: true)
                        } empty: {
                            if pager.query.text.isEmpty {
                                ContentUnavailableView("No campaigns match.", systemImage: "megaphone")
                            } else {
                                ContentUnavailableView.search(text: pager.query.text)
                            }
                        }
                    }
                }
                .listSectionSpacing(.compact)
                .refreshable {
                    async let totals: Void = load()
                    async let list: Void = pager.reload(model)
                    _ = await (totals, list)
                }
            }
            .modifier(CampaignSearch(pager: pager))
            .navigationTitle("Overview")
            .toolbar { HomeToolbar() }
            .navigationDestination(for: CampaignSummary.self) { c in
                CampaignDetailView(campaignId: c.id, title: c.shortTitle, membership: membership) {
                    await load()
                    await pager.reload(model)
                }
            }
            .task { await load() }
        }
    }

    private func load() async {
        do {
            let fetched = try await model.client.overview()
            state = .loaded(fetched.value, cachedAt: fetched.cachedAt)
        } catch let error as APIError {
            if !model.handle(error), state.value == nil { state = .failed(error) }
        } catch {}
    }
}
