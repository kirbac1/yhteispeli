import SwiftUI

// MARK: Supplier: campaigns

/// A supplier's home: its campaigns by status, with how stores are replying.
struct CampaignsView: View {
    let membership: Membership
    @Environment(AppModel.self) private var model
    @Environment(SupplierCampaigns.self) private var store
    private var state: Loadable<[CampaignSummary]> { store.state }

    private static let order: [CampaignStatus] = [.proposed, .draft, .confirmed, .cancelled]

    var body: some View {
        NavigationStack {
            LoadableView(state: state, retry: load) { campaigns in
                CardScreen {
                    OrganizationCard(membership: membership)
                    if let cachedAt = state.cachedAt { OfflineBanner(cachedAt: cachedAt) }
                    if campaigns.isEmpty {
                        ContentUnavailableView("No campaigns yet", systemImage: "megaphone",
                                               description: Text("Suggest your items to stores from the Suggest items tab."))
                    } else {
                        SupplierScoreCard(campaigns: campaigns)
                    }
                    ForEach(Self.order, id: \.self) { status in
                        let group = campaigns.filter { $0.status == status }
                        if !group.isEmpty {
                            CardHeading(text: status == .proposed ? String(localized: "Waiting for stores (\(group.count))", bundle: .app) : "\(status.label) (\(group.count))")
                            ForEach(group) { CampaignCard(campaign: $0, showSupplier: false) }
                        }
                    }
                }
                .refreshable { await load() }
            }
            .navigationTitle("All campaigns")
            .toolbar { HomeToolbar() }
            .navigationDestination(for: CampaignSummary.self) { c in
                CampaignDetailView(campaignId: c.id, title: c.shortTitle, membership: membership, onChange: load)
            }
        }
    }

    private func load() async { await store.load(model) }
}

/// A supplier's progress across its proposed campaigns: how many invited stores have answered.
private struct SupplierScoreCard: View {
    let campaigns: [CampaignSummary]

    var body: some View {
        let open = campaigns.filter { $0.status == .proposed }
        let replies = open.reduce(ReplyCounts(awaiting: 0, accepted: 0, declined: 0)) {
            ReplyCounts(awaiting: $0.awaiting + $1.replies.awaiting, accepted: $0.accepted + $1.replies.accepted,
                        declined: $0.declined + $1.replies.declined)
        }
        let answered = replies.accepted + replies.declined
        let share = replies.total == 0 ? 0 : Double(answered) / Double(replies.total)
        HStack(spacing: 16) {
            ProgressRing(value: share, size: 76, line: 9) {
                Text(verbatim: "\(Int((share * 100).rounded()))%").font(.headline.weight(.heavy).monospacedDigit())
            }
            VStack(alignment: .leading, spacing: 4) {
                Text("\(Format.units(replies.accepted)) stores in").font(.title3.weight(.bold))
                Text("\(Format.units(answered)) of \(Format.units(replies.total)) invited stores have answered")
                    .font(.subheadline).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .card(tint: Theme.accent)
        .accessibilityElement(children: .combine)
    }
}

/// One campaign for a supplier or the chain office: what, when, and how stores are answering.
struct CampaignCard: View {
    let campaign: CampaignSummary
    var showSupplier: Bool

    var body: some View {
        CardLink(value: campaign) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .top, spacing: 12) {
                    CategoryBadge(category: campaign.offer?.categories.first, size: 44)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(campaign.shortTitle).font(.headline).lineLimit(2).multilineTextAlignment(.leading)
                        Text(showSupplier ? campaign.supplier.name : Format.period(campaign.startsOn, campaign.endsOn))
                            .font(.subheadline).foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.footnote.weight(.bold)).foregroundStyle(.tertiary)
                }
                HStack(spacing: 8) {
                    if campaign.status == .proposed && campaign.replyOpen() {
                        CountdownChip(replyBy: campaign.replyBy)
                    } else {
                        StatusChip(campaign.status)
                    }
                }
                if campaign.replies.total > 0 {
                    ReplyBar(replies: campaign.replies)
                    HStack(spacing: 16) {
                        Label(Format.units(campaign.plannedUnits), systemImage: "shippingbox.fill")
                        Label(Format.money(campaign.supportCents), systemImage: "eurosign.circle.fill")
                    }
                    .font(.subheadline.weight(.semibold).monospacedDigit())
                    .foregroundStyle(.secondary)
                }
            }
        }
        .accessibilityElement(children: .combine)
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
            CardScreen {
                header(c)
                if let cachedAt = state.cachedAt { OfflineBanner(cachedAt: cachedAt) }
                summary(c)
                if membership.can(.campaignsWrite), c.status == .proposed { confirmSection(c) }
                if let notice, !(membership.can(.campaignsWrite) && c.status == .proposed) {
                    Banner(kind: .success, message: notice)
                }
                productsSection(c)
                repliesSection(c)
            }
            .refreshable { await load() }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    private func header(_ c: CampaignDetail) -> some View {
        HStack(alignment: .top, spacing: 12) {
            CategoryBadge(category: c.products.first?.category, size: 54)
            VStack(alignment: .leading, spacing: 4) {
                Text(c.shortTitle).font(.title3.weight(.bold)).fixedSize(horizontal: false, vertical: true)
                Text(c.supplier.name).font(.subheadline).foregroundStyle(.secondary)
                Label(Format.period(c.startsOn, c.endsOn), systemImage: "calendar").font(.subheadline).foregroundStyle(.secondary)
                HStack(spacing: 6) {
                    if c.status == .proposed && c.replyOpen { CountdownChip(replyBy: c.replyBy) } else { StatusChip(c.status) }
                }
                .padding(.top, 2)
            }
            Spacer(minLength: 0)
        }
        .card()
    }

    /// How stores are answering: a ring for the share that said yes, then four numbers.
    @ViewBuilder private func summary(_ c: CampaignDetail) -> some View {
        let answered = c.replies.accepted + c.replies.declined
        HStack(spacing: 16) {
            ProgressRing(value: c.replies.total == 0 ? 0 : Double(answered) / Double(c.replies.total), tint: Theme.good, size: 72, line: 9) {
                Text(verbatim: "\(answered)").font(.headline.weight(.heavy).monospacedDigit())
            }
            VStack(alignment: .leading, spacing: 6) {
                Text("\(Format.units(answered)) of \(Format.units(c.replies.total)) stores answered").font(.headline)
                ReplyBar(replies: c.replies)
            }
        }
        .card()
        // The rest in one row: what the accepted stores add up to.
        HStack(alignment: .top, spacing: 0) {
            InlineStat(value: Format.units(c.replies.accepted), label: String(localized: "Accepted", bundle: .app),
                       symbol: "checkmark.circle.fill", tint: Theme.good)
            Divider()
            InlineStat(value: Format.units(c.plannedUnits), label: String(localized: "Planned units", bundle: .app),
                       symbol: "shippingbox.fill", tint: Theme.accent)
            Divider()
            InlineStat(value: Format.money(c.supportCents), label: String(localized: "Support", bundle: .app),
                       symbol: "eurosign.circle.fill", tint: Theme.good)
        }
        .card(padding: 12)
    }

    private func confirmSection(_ c: CampaignDetail) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("Ready to go?", systemImage: "flag.checkered").font(.headline)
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
        }
        .card(tint: Theme.accent)
    }

    @ViewBuilder private func productsSection(_ c: CampaignDetail) -> some View {
        CardHeading(text: String(localized: "Products", bundle: .app))
        ForEach(Array(c.products.enumerated()), id: \.element.id) { i, p in
            HStack(alignment: .top, spacing: 12) {
                RoundedRectangle(cornerRadius: 6, style: .continuous).fill(Theme.packColor(i))
                    .frame(width: 10, height: 44).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    Text(p.name).font(.body.weight(.semibold))
                    HStack(spacing: 6) {
                        Text(Format.money(p.promoPriceCents)).font(.subheadline.weight(.bold)).foregroundStyle(Theme.accent)
                        Text(Format.money(p.listPriceCents)).font(.subheadline).strikethrough().foregroundStyle(.secondary)
                    }
                    Label("Support \(Format.money(p.supportCentsPerUnit)) / unit", systemImage: "eurosign.circle")
                        .font(.caption.weight(.medium)).foregroundStyle(Theme.good)
                    Text("\(Category.title(p.category)) · GTIN \(p.gtin)").font(.caption).foregroundStyle(.tertiary)
                }
            }
            .card(padding: 14)
            .accessibilityElement(children: .combine)
        }
    }

    @ViewBuilder private func repliesSection(_ c: CampaignDetail) -> some View {
        let shown = c.participations.filter { filter == nil || $0.status == filter }
        CardHeading(text: String(localized: "Stores (\(Format.units(c.participations.count)))", bundle: .app))
        Picker("Show", selection: $filter) {
            Text("All").tag(ReplyStatus?.none)
            Text("Accepted").tag(ReplyStatus?.some(.accepted))
            Text("Declined").tag(ReplyStatus?.some(.declined))
            Text("Awaiting").tag(ReplyStatus?.some(.invited))
        }
        .pickerStyle(.segmented)
        if shown.isEmpty {
            Text(c.participations.isEmpty ? String(localized: "No stores invited yet.", bundle: .app) : String(localized: "No stores here.", bundle: .app))
                .foregroundStyle(.secondary).card()
        }
        ForEach(shown) { p in
            HStack(spacing: 12) {
                Image(systemName: "storefront.fill")
                    .foregroundStyle(statusTint(p.status))
                    .frame(width: 40, height: 40)
                    .background(statusTint(p.status).opacity(0.14), in: Circle())
                VStack(alignment: .leading, spacing: 3) {
                    // Name and chip on one line when they fit, stacked at large text sizes.
                    ViewThatFits(in: .horizontal) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(p.storeName).font(.body.weight(.semibold))
                            Spacer(minLength: 8)
                            StatusChip(p.status)
                        }
                        VStack(alignment: .leading, spacing: 4) {
                            Text(p.storeName).font(.body.weight(.semibold))
                            StatusChip(p.status)
                        }
                    }
                    Text([p.region, p.display?.label, p.status == .accepted ? String(localized: "\(Format.units(p.plannedUnits)) units", bundle: .app) : nil]
                        .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.subheadline).foregroundStyle(.secondary)
                }
            }
            .card(padding: 12)
            .accessibilityElement(children: .combine)
        }
    }

    private func statusTint(_ s: ReplyStatus) -> Color {
        switch s {
        case .accepted: return Theme.good
        case .declined: return Theme.bad
        case .invited: return Theme.waiting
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
                CardScreen {
                    OrganizationCard(membership: membership)
                    if let categories = membership.categories {
                        Banner(kind: .info, message: String(localized: "Showing campaigns with products in your categories: \(categories.map(Category.name).joined(separator: ", ")).", bundle: .app))
                    }
                    if let cachedAt = state.cachedAt ?? pager.state.cachedAt { OfflineBanner(cachedAt: cachedAt) }
                    let replies = overview.totals.replies
                    let answered = replies.accepted + replies.declined
                    HStack(spacing: 16) {
                        ProgressRing(value: replies.total == 0 ? 0 : Double(answered) / Double(replies.total), tint: Theme.good, size: 72, line: 9) {
                            Text(verbatim: "\(replies.total == 0 ? 0 : Int((Double(answered) / Double(replies.total) * 100).rounded()))%")
                                .font(.headline.weight(.heavy).monospacedDigit())
                        }
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Store replies").font(.headline)
                            ReplyBar(replies: replies)
                        }
                    }
                    .card()
                    HStack(alignment: .top, spacing: 0) {
                        InlineStat(value: Format.units(overview.totals.campaigns), label: String(localized: "Campaigns", bundle: .app),
                                   symbol: "megaphone.fill", tint: Theme.accent)
                        Divider()
                        InlineStat(value: Format.units(overview.totals.plannedUnits), label: String(localized: "Planned units", bundle: .app),
                                   symbol: "shippingbox.fill", tint: Theme.packColor(1))
                        Divider()
                        InlineStat(value: Format.wholeMoney(overview.totals.supportCents), label: String(localized: "Supplier support", bundle: .app),
                                   symbol: "eurosign.circle.fill", tint: Theme.good)
                    }
                    .card(padding: 12)
                    if overview.totals.campaigns == 0 {
                        Text("No supplier has proposed a campaign yet.").foregroundStyle(.secondary).card()
                    } else {
                        FilterCard(pager: pager, states: [.open, .closed], regions: overview.regions ?? [])
                        CampaignCards(pager: pager) {
                            CampaignCard(campaign: $0, showSupplier: true)
                        } empty: {
                            if pager.query.text.isEmpty {
                                ContentUnavailableView("No campaigns match.", systemImage: "megaphone")
                            } else {
                                ContentUnavailableView.search(text: pager.query.text)
                            }
                        }
                    }
                }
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
