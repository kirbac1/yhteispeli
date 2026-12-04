import SwiftUI

// The bottom menu. A store has All campaigns and My campaigns; a supplier also has Suggest items.
// The chain office keeps its one overview screen.

enum HomeTab: Hashable { case all, mine, suggest }

// MARK: Store

/// A store's reply record, shared by both tabs: a reply in one updates the badge, the streak and the rewards.
@MainActor
@Observable
final class StoreProgress {
    private(set) var stats: StoreStats?

    func reload(_ model: AppModel) async {
        do {
            stats = try await model.client.stats().value
        } catch let error as APIError {
            _ = model.handle(error)
        } catch {}
    }
}

struct StoreTabs: View {
    let membership: Membership
    @Environment(AppModel.self) private var model
    @State private var progress = StoreProgress()
    @State private var tab = HomeTab.all

    var body: some View {
        TabView(selection: $tab) {
            InvitationsView(membership: membership)
                .tabItem { Label("All campaigns", systemImage: "tray.full") }
                .badge(progress.stats?.awaiting ?? 0)
                .tag(HomeTab.all)
            JoinedView(membership: membership)
                .tabItem { Label("My campaigns", systemImage: "star.circle") }
                .tag(HomeTab.mine)
        }
        .environment(progress)
        .task { await progress.reload(model) }
    }
}

/// The campaigns this store joined, under its rewards: support won, the reply streak and badges.
struct JoinedView: View {
    let membership: Membership
    @Environment(AppModel.self) private var model
    @Environment(StoreProgress.self) private var progress
    @State private var pager = CampaignPager(CampaignQuery(state: .joined, sort: .newest))

    var body: some View {
        NavigationStack {
            CardScreen {
                if let stats = progress.stats {
                    RewardsCard(stats: stats)
                    CardHeading(text: String(localized: "Badges", bundle: .app))
                    BadgesCard(tiles: StoreBadge.all(stats))
                }
                CardHeading(text: String(localized: "Campaigns you joined", bundle: .app))
                CampaignCards(pager: pager) {
                    InvitationCard(campaign: $0, today: Format.helsinkiToday())
                } empty: {
                    ContentUnavailableView("Nothing joined yet", systemImage: "star",
                                           description: Text("Take part in a campaign from All campaigns. Every campaign you join shows up here."))
                }
            }
            .refreshable {
                async let list: Void = pager.reload(model)
                async let stats: Void = progress.reload(model)
                _ = await (list, stats)
            }
            .modifier(CampaignSearch(pager: pager))
            .navigationTitle("My campaigns")
            .toolbar { HomeToolbar() }
            .navigationDestination(for: CampaignSummary.self) { c in
                InvitationDetailView(campaignId: c.id, title: c.shortTitle, membership: membership) {
                    await pager.reload(model)
                    await progress.reload(model)
                }
            }
        }
    }
}

/// The money first (it is the store's own), then the streak and what keeps it going.
struct RewardsCard: View {
    let stats: StoreStats

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 14) {
                Image(systemName: "eurosign.circle.fill")
                    .font(.system(size: 40))
                    .foregroundStyle(Theme.good)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: Format.wholeMoney(stats.supportCents))
                        .font(.title.weight(.heavy).monospacedDigit())
                        .contentTransition(.numericText())
                    Text("supplier support won").font(.subheadline).foregroundStyle(.secondary)
                }
            }
            Divider()
            StreakRow(stats: stats)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(tint: Theme.good)
        .accessibilityElement(children: .combine)
    }
}

/// "5 in a row": replies given in time, newest first. A missed reply-by day starts it again.
struct StreakRow: View {
    let stats: StoreStats

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: stats.streak > 0 ? "flame.fill" : "flame")
                .font(.title2.weight(.semibold))
                .foregroundStyle(stats.streak > 0 ? Theme.accent : Color.secondary)
                .frame(width: 32)
                .symbolEffect(.bounce, value: stats.streak)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(String(localized: "\(stats.streak) in a row", bundle: .app, comment: "Reply streak"))
                    .font(.headline)
                Text(Self.hint(stats)).font(.subheadline).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                if stats.bestStreak > stats.streak {
                    Text(String(localized: "Best: \(stats.bestStreak)", bundle: .app)).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                }
            }
        }
    }

    static func hint(_ stats: StoreStats) -> String {
        if stats.dueThisWeek > 0 {
            return String(localized: "Reply to the \(stats.dueThisWeek) due this week to keep it going.", bundle: .app)
        }
        if stats.awaiting > 0 {
            return String(localized: "\(stats.awaiting) invitations wait for a reply. Each reply in time adds one.", bundle: .app)
        }
        if stats.replied == 0 {
            return String(localized: "Reply to an invitation before its reply-by day to start a streak.", bundle: .app)
        }
        return String(localized: "All caught up. New invitations show up in All campaigns.", bundle: .app)
    }
}

/// The streak on the All campaigns tab, where the replies happen.
struct StreakCard: View {
    let stats: StoreStats
    var body: some View {
        StreakRow(stats: stats)
            .frame(maxWidth: .infinity, alignment: .leading)
            .card(padding: 14)
            .accessibilityElement(children: .combine)
    }
}

/// Badges for replying, and replying early. None of them grows with how many units a store plans.
enum StoreBadge {
    static func all(_ s: StoreStats) -> [BadgeInfo] {
        [
            BadgeInfo(id: "first", title: String(localized: "First reply", bundle: .app),
                       detail: String(localized: "Reply to one invitation", bundle: .app),
                       symbol: "paperplane.fill", tint: Theme.packColor(1), progress: s.replied, goal: 1),
            BadgeInfo(id: "early", title: String(localized: "Early bird", bundle: .app),
                       detail: String(localized: "Reply 2 or more days early, 3 times", bundle: .app),
                       symbol: "sunrise.fill", tint: Theme.packColor(3), progress: s.early, goal: 3),
            BadgeInfo(id: "roll", title: String(localized: "On a roll", bundle: .app),
                       detail: String(localized: "5 replies in a row", bundle: .app),
                       symbol: "flame.fill", tint: Theme.accent, progress: s.bestStreak, goal: 5),
            BadgeInfo(id: "reliable", title: String(localized: "Reliable partner", bundle: .app),
                       detail: String(localized: "10 replies in a row", bundle: .app),
                       symbol: "checkmark.seal.fill", tint: Theme.good, progress: s.bestStreak, goal: 10),
        ]
    }
}

/// Earned badges in colour, the others grey with how far along they are.
struct BadgesCard: View {
    let tiles: [BadgeInfo]

    var body: some View {
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
            ForEach(tiles) { BadgeTile(badge: $0) }
        }
    }
}

struct BadgeInfo: Identifiable, Equatable {
    let id: String
    let title: String
    let detail: String
    let symbol: String
    let tint: Color
    let progress: Int
    let goal: Int
    var earned: Bool { progress >= goal }
}

private struct BadgeTile: View {
    let badge: BadgeInfo

    var body: some View {
        VStack(spacing: 8) {
            Image(systemName: badge.symbol)
                .font(.title2.weight(.semibold))
                .foregroundStyle(badge.earned ? .white : Color.secondary)
                .frame(width: 52, height: 52)
                .background(badge.earned ? badge.tint : Color(.tertiarySystemFill), in: Circle())
            Text(badge.title).font(.subheadline.weight(.semibold)).multilineTextAlignment(.center)
            if badge.earned {
                Label("Earned", systemImage: "checkmark").font(.caption.weight(.semibold)).foregroundStyle(badge.tint)
            } else {
                Text(badge.detail).font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                MeterBar(value: Double(min(badge.progress, badge.goal)) / Double(badge.goal), tint: badge.tint)
                Text(verbatim: "\(min(badge.progress, badge.goal))/\(badge.goal)")
                    .font(.caption2.weight(.semibold).monospacedDigit()).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .top)
        .card(padding: 12)
        .opacity(badge.earned ? 1 : 0.85)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(badge.earned
            ? String(localized: "\(badge.title), earned", bundle: .app)
            : String(localized: "\(badge.title): \(badge.detail), \(min(badge.progress, badge.goal)) of \(badge.goal)", bundle: .app))
    }
}

// MARK: Supplier

/// The supplier's campaigns, loaded once for both tabs: the My campaigns badge counts what needs doing.
@MainActor
@Observable
final class SupplierCampaigns {
    private(set) var state: Loadable<[CampaignSummary]> = .loading

    func load(_ model: AppModel) async {
        do {
            let fetched = try await model.client.campaigns()
            state = .loaded(fetched.value, cachedAt: fetched.cachedAt)
        } catch let error as APIError {
            if !model.handle(error), state.value == nil { state = .failed(error) }
        } catch {}
    }

    /// Drafts to send, and closed campaigns with stores in that wait for a confirm.
    static func todo(_ campaigns: [CampaignSummary], today: String = Format.helsinkiToday()) -> (drafts: [CampaignSummary], confirm: [CampaignSummary]) {
        (campaigns.filter { $0.status == .draft },
         campaigns.filter { $0.status == .proposed && !$0.replyOpen(today: today) && $0.replies.accepted > 0 })
    }
}

struct SupplierTabs: View {
    let membership: Membership
    @Environment(AppModel.self) private var model
    @State private var campaigns = SupplierCampaigns()
    @State private var tab = HomeTab.all

    var body: some View {
        let todo = campaigns.state.value.map { SupplierCampaigns.todo($0) }
        TabView(selection: $tab) {
            CampaignsView(membership: membership)
                .tabItem { Label("All campaigns", systemImage: "tray.full") }
                .tag(HomeTab.all)
            SupplierMineView(membership: membership) { tab = .suggest }
                .tabItem { Label("My campaigns", systemImage: "checklist") }
                .badge((todo?.drafts.count ?? 0) + (todo?.confirm.count ?? 0))
                .tag(HomeTab.mine)
            if membership.can(.campaignsWrite) {
                SuggestView(membership: membership) { tab = $0 }
                    .tabItem { Label("Suggest items", systemImage: "plus.circle.fill") }
                    .tag(HomeTab.suggest)
            }
        }
        .environment(campaigns)
        .task { await campaigns.load(model) }
    }
}

/// What needs the supplier: drafts to send, campaigns to confirm, then milestones.
struct SupplierMineView: View {
    let membership: Membership
    let suggest: () -> Void
    @Environment(AppModel.self) private var model
    @Environment(SupplierCampaigns.self) private var campaigns
    @State private var proposing: CampaignSummary?

    var body: some View {
        NavigationStack {
            LoadableView(state: campaigns.state, retry: { await campaigns.load(model) }) { all in
                let todo = SupplierCampaigns.todo(all)
                CardScreen {
                    if todo.drafts.isEmpty && todo.confirm.isEmpty {
                        VStack(spacing: 12) {
                            Image(systemName: "checkmark.seal.fill").font(.system(size: 44)).foregroundStyle(Theme.good)
                            Text("Nothing needs you right now").font(.title3.weight(.bold))
                            Text("Suggest your items to stores: a new campaign takes a minute.")
                                .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                            if membership.can(.campaignsWrite) {
                                Button("Suggest items", systemImage: "plus.circle.fill", action: suggest).buttonStyle(.primary)
                            }
                        }
                        .frame(maxWidth: .infinity)
                        .card(tint: Theme.good)
                    }
                    if !todo.confirm.isEmpty {
                        CardHeading(text: String(localized: "Ready to confirm (\(todo.confirm.count))", bundle: .app))
                        ForEach(todo.confirm) { CampaignCard(campaign: $0, showSupplier: false) }
                    }
                    if !todo.drafts.isEmpty {
                        CardHeading(text: String(localized: "Drafts to send (\(todo.drafts.count))", bundle: .app))
                        ForEach(todo.drafts) { draft in
                            VStack(alignment: .leading, spacing: 12) {
                                CampaignCard(campaign: draft, showSupplier: false)
                                if membership.can(.campaignsWrite) {
                                    Button("Invite stores", systemImage: "paperplane.fill") { proposing = draft }
                                        .buttonStyle(.primary)
                                }
                            }
                        }
                    }
                    CardHeading(text: String(localized: "Milestones", bundle: .app))
                    BadgesCard(tiles: Self.milestones(all))
                }
                .refreshable { await campaigns.load(model) }
            }
            .navigationTitle("My campaigns")
            .toolbar { HomeToolbar() }
            .navigationDestination(for: CampaignSummary.self) { c in
                CampaignDetailView(campaignId: c.id, title: c.shortTitle, membership: membership) { await campaigns.load(model) }
            }
            .sheet(item: $proposing) { draft in
                NavigationStack {
                    StorePickerScreen(title: draft.shortTitle, showsSteps: false) { storeIds in
                        _ = try await model.client.propose(draft.id, storeIds: storeIds)
                        await campaigns.load(model)
                    } finished: {
                        proposing = nil
                    }
                    .navigationTitle("Invite stores")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { proposing = nil } }
                    }
                }
            }
        }
    }

    /// Reached by getting stores on board and following through, not by how many campaigns were made.
    static func milestones(_ all: [CampaignSummary]) -> [BadgeInfo] {
        let sent = all.filter { $0.status == .proposed || $0.status == .confirmed }.count
        let joined = all.filter { $0.status != .cancelled }.reduce(0) { $0 + ($1.reach?.joined ?? $1.replies.accepted) }
        let confirmed = all.filter { $0.status == .confirmed }.count
        return [
            BadgeInfo(id: "sent", title: String(localized: "First campaign sent", bundle: .app),
                         detail: String(localized: "Invite stores to a campaign", bundle: .app),
                         symbol: "paperplane.fill", tint: Theme.packColor(1), progress: sent, goal: 1),
            BadgeInfo(id: "stores100", title: String(localized: "100 stores in", bundle: .app),
                         detail: String(localized: "Stores that joined your campaigns", bundle: .app),
                         symbol: "storefront.fill", tint: Theme.good, progress: joined, goal: 100),
            BadgeInfo(id: "confirmed", title: String(localized: "First order", bundle: .app),
                         detail: String(localized: "Confirm a campaign", bundle: .app),
                         symbol: "shippingbox.fill", tint: Theme.accent, progress: confirmed, goal: 1),
            BadgeInfo(id: "stores1000", title: String(localized: "1,000 stores in", bundle: .app),
                         detail: String(localized: "Stores that joined your campaigns", bundle: .app),
                         symbol: "trophy.fill", tint: Theme.packColor(3), progress: joined, goal: 1000),
        ]
    }
}
