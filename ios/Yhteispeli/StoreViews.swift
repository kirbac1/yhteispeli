import SwiftUI

// MARK: Invitations

/// A store's home: how many open invitations it has answered, then its invitations as cards, searched, filtered,
/// sorted and paged by the server. At chain scale a store can have hundreds of open invitations, so the app never
/// loads the whole list.
struct InvitationsView: View {
    let membership: Membership
    @Environment(AppModel.self) private var model
    @Environment(StoreProgress.self) private var progress
    @State private var pager = CampaignPager(CampaignQuery(state: .awaiting))
    @State private var score: StoreScore?

    var body: some View {
        NavigationStack {
            CardScreen {
                OrganizationCard(membership: membership)
                if let score { ScoreCard(score: score) }
                if let stats = progress.stats { StreakCard(stats: stats) }
                if let cachedAt = pager.state.cachedAt { OfflineBanner(cachedAt: cachedAt) }
                FilterCard(pager: pager, states: [.awaiting, .replied, .closed])
                CampaignCards(pager: pager) {
                    InvitationCard(campaign: $0, today: Format.helsinkiToday())
                } empty: {
                    empty
                }
                if pager.query.state == .replied {
                    Text("You can change a reply until its reply-by day.")
                        .font(.footnote).foregroundStyle(.secondary).padding(.horizontal, 4)
                }
            }
            .refreshable {
                async let list: Void = pager.reload(model)
                async let counts: Void = loadScore()
                async let stats: Void = progress.reload(model)
                _ = await (list, counts, stats)
            }
            .modifier(CampaignSearch(pager: pager))
            .navigationTitle("All campaigns")
            .toolbar { HomeToolbar() }
            .navigationDestination(for: CampaignSummary.self) { c in
                InvitationDetailView(campaignId: c.id, title: c.shortTitle, membership: membership) {
                    await pager.reload(model)
                    await loadScore()
                    await progress.reload(model)
                }
            }
            .task { await loadScore() }
        }
    }

    @ViewBuilder private var empty: some View {
        if !pager.query.text.isEmpty {
            ContentUnavailableView.search(text: pager.query.text)
        } else if pager.query.state == .awaiting && pager.query.category == nil {
            ContentUnavailableView("All caught up", systemImage: "checkmark.seal",
                                   description: Text("Every open invitation has a reply. New ones show up here."))
        } else if pager.query.state == nil && pager.query.category == nil {
            ContentUnavailableView("No invitations yet", systemImage: "envelope.open",
                                   description: Text("When a supplier invites \(membership.organization.name) to a campaign, it shows up here."))
        } else {
            ContentUnavailableView("No campaigns match.", systemImage: "envelope.open")
        }
    }

    /// Two one-row queries: how many open invitations wait and how many have a reply, and the next deadline.
    private func loadScore() async {
        do {
            async let awaiting = model.client.campaigns(CampaignQuery(state: .awaiting, limit: 1))
            async let replied = model.client.campaigns(CampaignQuery(state: .replied, limit: 1))
            let (a, r) = try await (awaiting, replied)
            score = StoreScore(awaiting: a.value.total, replied: r.value.total, next: a.value.items.first)
        } catch let error as APIError {
            _ = model.handle(error)
        } catch {}
    }
}

/// What the score card shows: replies given to open invitations, and the one due first.
struct StoreScore: Equatable {
    let awaiting: Int
    let replied: Int
    let next: CampaignSummary?
    var open: Int { awaiting + replied }
    var share: Double { open == 0 ? 1 : Double(replied) / Double(open) }
}

/// The store's progress: replying to every open invitation in time is the game, never how much is ordered.
private struct ScoreCard: View {
    let score: StoreScore

    var body: some View {
        HStack(spacing: 16) {
            ProgressRing(value: score.share, tint: score.awaiting == 0 ? Theme.good : Theme.accent, size: 76, line: 9) {
                if score.awaiting == 0 {
                    Image(systemName: "trophy.fill").font(.title2).foregroundStyle(Theme.good)
                } else {
                    VStack(spacing: 0) {
                        Text(verbatim: "\(score.replied)").font(.title3.weight(.heavy).monospacedDigit())
                        Text(verbatim: "/\(score.open)").font(.caption2.weight(.semibold).monospacedDigit()).foregroundStyle(.secondary)
                    }
                }
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(score.awaiting == 0
                     ? String(localized: "All caught up!", bundle: .app)
                     : String(localized: "\(score.awaiting) to reply", bundle: .app))
                    .font(.title3.weight(.bold))
                Text(score.awaiting == 0
                     ? String(localized: "Every open invitation has your reply.", bundle: .app)
                     : String(localized: "Replied to \(score.replied) of \(score.open) open invitations", bundle: .app))
                    .font(.subheadline).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                if let next = score.next {
                    CountdownChip(replyBy: next.replyBy)
                        .padding(.top, 2)
                }
            }
            Spacer(minLength: 0)
        }
        .card(tint: score.awaiting == 0 ? Theme.good : Theme.accent)
        .accessibilityElement(children: .combine)
    }
}

/// One invitation: what it is about, what it pays, how many stores have joined, and how long is left.
struct InvitationCard: View {
    let campaign: CampaignSummary
    let today: String

    var body: some View {
        CardLink(value: campaign) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .top, spacing: 12) {
                    CategoryBadge(category: campaign.offer?.categories.first)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(campaign.shortTitle).font(.headline).lineLimit(2).multilineTextAlignment(.leading)
                        Text(campaign.supplier.name).font(.subheadline).foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.footnote.weight(.bold)).foregroundStyle(.tertiary)
                }
                HStack(spacing: 8) {
                    if campaign.replyOpen(today: today) && campaign.storeReply == .invited {
                        CountdownChip(replyBy: campaign.replyBy, today: today)
                    } else if campaign.status == .proposed {
                        StatusChip(campaign.storeReply)
                    } else {
                        StatusChip(campaign.status)
                    }
                    if let offer = campaign.offer, offer.maxSupportCentsPerUnit > 0 {
                        Label(String(localized: "up to \(Format.money(offer.maxSupportCentsPerUnit))/unit", bundle: .app),
                              systemImage: "eurosign.circle.fill")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Theme.good)
                    }
                }
                if let reach = campaign.reach, reach.stores > 0 {
                    VStack(alignment: .leading, spacing: 5) {
                        MeterBar(value: Double(reach.joined) / Double(reach.stores), tint: Theme.accent)
                        Text("\(Format.units(reach.joined)) of \(Format.units(reach.stores)) stores joined")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
                if campaign.storeReply == .accepted, campaign.plannedUnits > 0 {
                    Label("\(Format.units(campaign.plannedUnits)) units · support \(Format.money(campaign.supportCents))",
                          systemImage: "checkmark.circle.fill")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.good)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: Invitation and reply

struct InvitationDetailView: View {
    let campaignId: String
    let title: String
    let membership: Membership
    /// Tells the list to reload after a reply, so its cards and counts stay right.
    let onChange: () async -> Void

    @Environment(AppModel.self) private var model
    @State private var state: Loadable<CampaignDetail> = .loading
    @State private var notice: String?
    @State private var celebration: CelebrationInfo?

    var body: some View {
        LoadableView(state: state, retry: load) { campaign in
            ReplyFlow(campaign: campaign, membership: membership, cachedAt: state.cachedAt, notice: $notice,
                      reload: { notice = nil; await load() },
                      saved: { saved in
                          celebration = CelebrationInfo(saved, campaign: campaign)
                          notice = String(localized: "Saved. Your reply is \(saved.status.label.lowercased()).", bundle: .app)
                          await load()
                          await onChange()
                      })
                // A new version (saved here, or by a colleague and reloaded) starts the form again from what is saved.
                .id(campaign.participations.first?.version ?? 0)
        }
        .overlay {
            if let celebration {
                Celebration(title: celebration.title, detail: celebration.detail, symbol: celebration.symbol, tint: celebration.tint)
                    .transition(.opacity)
                    .onTapGesture { self.celebration = nil }
                    .task {
                        try? await Task.sleep(for: .seconds(2.2))
                        withAnimation { self.celebration = nil }
                    }
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    private func load() async {
        do {
            let fetched = try await model.client.campaign(campaignId)
            state = .loaded(fetched.value, cachedAt: fetched.cachedAt)
        } catch let error as APIError {
            if !model.handle(error) { state = .failed(error) }
        } catch {}
    }
}

/// The moment after a reply is saved. It praises answering in time, never the number of units.
private struct CelebrationInfo {
    let title: String
    let detail: String
    let symbol: String
    let tint: Color

    init(_ saved: Participation, campaign: CampaignDetail) {
        let days = Format.daysLeft(until: campaign.replyBy) ?? 0
        let early = days > 0
            ? String(localized: "Replied \(days) days before the deadline", bundle: .app)
            : String(localized: "Replied in time", bundle: .app)
        if saved.status == .accepted {
            title = String(localized: "You’re in!", bundle: .app)
            let support = campaign.products.reduce(0) { $0 + saved.units(of: $1.id) * $1.supportCentsPerUnit }
            detail = String(localized: "Support \(Format.money(support)) · \(early)", bundle: .app)
            symbol = "checkmark"
            tint = Theme.good
        } else {
            title = String(localized: "Reply sent", bundle: .app)
            detail = early
            symbol = "paperplane.fill"
            tint = Theme.accent
        }
    }
}

/// The reply as a short game of three steps, one decision a screen: take part or not, which display, how many units.
/// Once replied (or when replies are closed) it shows a summary card instead, with "Change reply" while it is open.
private struct ReplyFlow: View {
    let campaign: CampaignDetail
    let membership: Membership
    let cachedAt: Date?
    @Binding var notice: String?
    let reload: () async -> Void
    let saved: (Participation) async -> Void

    enum Step: Int { case decide, display, units }

    @Environment(AppModel.self) private var model
    /// nil: the summary; a step: replying.
    @State private var step: Step?
    @State private var decision: ReplyStatus?
    @State private var display: Display
    @State private var planned: [String: String]
    @State private var error: APIError?
    @State private var busy = false
    @State private var savedCount = 0
    @FocusState private var focused: String?

    init(campaign: CampaignDetail, membership: Membership, cachedAt: Date?, notice: Binding<String?>,
         reload: @escaping () async -> Void, saved: @escaping (Participation) async -> Void) {
        self.campaign = campaign
        self.membership = membership
        self.cachedAt = cachedAt
        self._notice = notice
        self.reload = reload
        self.saved = saved
        let mine = campaign.participations.first
        _decision = State(initialValue: mine?.status == .invited ? nil : mine?.status)
        _display = State(initialValue: mine?.display ?? .end_cap)
        _planned = State(initialValue: Dictionary(uniqueKeysWithValues: campaign.products.map { p in
            let u = mine?.units(of: p.id) ?? 0
            return (p.id, u > 0 ? String(u) : "")
        }))
        // Not replied yet and allowed to: go straight to the first step.
        let open = campaign.replyOpen && membership.can(.repliesWrite) && mine != nil
        _step = State(initialValue: open && mine?.status == .invited ? .decide : nil)
    }

    private var mine: Participation? { campaign.participations.first }
    private var mayReply: Bool { membership.can(.repliesWrite) }
    private var open: Bool { campaign.replyOpen && mayReply && mine != nil }

    private func unitsOf(_ productId: String) -> Int {
        guard let n = Int(planned[productId]?.trimmingCharacters(in: .whitespaces) ?? ""), n > 0 else { return 0 }
        return min(n, 100_000)
    }
    private var lines: [ReplyLine] {
        campaign.products.map { ReplyLine(productId: $0.id, plannedUnits: unitsOf($0.id)) }.filter { $0.plannedUnits > 0 }
    }
    private var plannedTotal: Int { lines.reduce(0) { $0 + $1.plannedUnits } }
    private var support: Int { campaign.products.reduce(0) { $0 + unitsOf($1.id) * $1.supportCentsPerUnit } }

    var body: some View {
        CardScreen {
            header
            if let cachedAt { OfflineBanner(cachedAt: cachedAt) }
            if let step {
                stepContent(step)
            } else {
                summary
            }
        }
        .refreshable { await reload() }
        .safeAreaInset(edge: .bottom) {
            if let step { actionBar(step) } else if open { changeBar }
        }
        .animation(.spring(duration: 0.4), value: step)
        .sensoryFeedback(.success, trigger: savedCount)
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") { focused = nil }
            }
        }
    }

    // MARK: Header

    /// What the invitation is, in one card: the same on every step, so the store never loses its place.
    @ViewBuilder private var header: some View {
        if let step, step != .decide { compactHeader } else { fullHeader }
    }

    /// On the later steps the invitation shrinks to one line, so the display and the units get the screen.
    private var compactHeader: some View {
        HStack(spacing: 10) {
            CategoryBadge(category: campaign.products.first?.category, size: 32)
            Text(campaign.shortTitle).font(.headline).lineLimit(1)
            Spacer(minLength: 0)
            if campaign.replyOpen { CountdownChip(replyBy: campaign.replyBy) }
        }
        .card(padding: 10)
    }

    private var fullHeader: some View {
        HStack(alignment: .top, spacing: 12) {
            CategoryBadge(category: campaign.products.first?.category, size: 54)
            VStack(alignment: .leading, spacing: 4) {
                Text(campaign.shortTitle).font(.title3.weight(.bold)).fixedSize(horizontal: false, vertical: true)
                Text(campaign.supplier.name).font(.subheadline).foregroundStyle(.secondary)
                HStack(spacing: 6) {
                    if campaign.replyOpen {
                        CountdownChip(replyBy: campaign.replyBy)
                    } else {
                        StatusChip(campaign.status)
                    }
                }
                .padding(.top, 2)
            }
            Spacer(minLength: 0)
        }
        .card()
    }

    // MARK: Steps

    @ViewBuilder private func stepContent(_ step: Step) -> some View {
        HStack {
            StepDots(current: step.rawValue, count: decision == .declined ? 1 : 3)
            Spacer()
            Text(stepTitle(step)).font(.subheadline.weight(.semibold)).foregroundStyle(.secondary)
        }
        .padding(.horizontal, 4)
        if let notice { Banner(kind: .success, message: notice) }
        switch step {
        case .decide: decideStep
        case .display: displayStep
        case .units: unitsStep
        }
        if let error { errorBanner(error) }
    }

    private func stepTitle(_ step: Step) -> String {
        switch step {
        case .decide: return String(localized: "Take part?", bundle: .app)
        case .display: return String(localized: "Pick a display", bundle: .app)
        case .units: return String(localized: "Fill your display", bundle: .app)
        }
    }

    @ViewBuilder private var decideStep: some View {
        offerCard
        ChoiceCard(title: String(localized: "Take part", bundle: .app),
                   detail: String(localized: "Plan a display and units; the supplier supports every unit.", bundle: .app),
                   symbol: "hand.thumbsup.fill", tint: Theme.good, selected: decision == .accepted) {
            decision = .accepted
        }
        ChoiceCard(title: String(localized: "Not this time", bundle: .app),
                   detail: String(localized: "The supplier hears no in time and can plan without you.", bundle: .app),
                   symbol: "hand.raised.fill", tint: Theme.bad, selected: decision == .declined) {
            decision = .declined
        }
    }

    /// What is on offer, before deciding: three numbers in one card, nothing else.
    private var offerCard: some View {
        let best = campaign.products.map(\.supportCentsPerUnit).max() ?? 0
        return HStack(alignment: .top, spacing: 0) {
            InlineStat(value: "\(campaign.products.count)", label: String(localized: "products", bundle: .app),
                       symbol: "shippingbox.fill", tint: Theme.accent)
            Divider()
            InlineStat(value: Format.money(best), label: String(localized: "support up to, per unit", bundle: .app),
                       symbol: "eurosign.circle.fill", tint: Theme.good)
            Divider()
            // A store sees only its own reply in the detail, so the stores-joined count stays on the list's card.
            InlineStat(value: Format.day(campaign.startsOn), label: String(localized: "campaign starts", bundle: .app),
                       symbol: "calendar", tint: Theme.packColor(1))
        }
        .card(padding: 12)
    }

    @ViewBuilder private var displayStep: some View {
        ForEach(Display.allCases) { d in
            ChoiceCard(title: d.label, detail: d.detail, symbol: d.symbol, selected: display == d) { display = d }
        }
        DisplaySceneView(model: sceneModel(units: true), height: 170)
            .card(padding: 10)
    }

    @ViewBuilder private var unitsStep: some View {
        DisplaySceneView(model: sceneModel(units: true), height: 180)
            .card(padding: 10)
        ForEach(Array(campaign.products.enumerated()), id: \.element.id) { i, p in
            ProductCard(product: p, colorIndex: i, units: unitsText(for: p.id), editable: true, savedUnits: nil, focused: $focused)
        }
        Text("− and + change one pack (\(DisplayLayout.unitsPerPack) units); type any number.")
            .font(.footnote).foregroundStyle(.secondary).padding(.horizontal, 4)
    }

    /// Units and support, counting up as packs go on the display; it rides above the save button.
    private var totals: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(Format.units(plannedTotal))
                    .font(.title2.weight(.heavy).monospacedDigit())
                    .contentTransition(.numericText(value: Double(plannedTotal)))
                Text("units planned").font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 2) {
                Text(Format.money(support))
                    .font(.title2.weight(.heavy).monospacedDigit())
                    .foregroundStyle(Theme.good)
                    .contentTransition(.numericText(value: Double(support)))
                Text("supplier support").font(.caption).foregroundStyle(.secondary)
            }
        }
        .animation(.snappy, value: plannedTotal)
        .accessibilityElement(children: .combine)
    }

    // MARK: Bottom bar

    private func actionBar(_ step: Step) -> some View {
        VStack(spacing: 8) {
            if step == .units { totals }
            buttons(step)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(.bar)
    }

    private func buttons(_ step: Step) -> some View {
        HStack(spacing: 10) {
            if step != .decide || mine?.status != .invited {
                Button {
                    focused = nil
                    error = nil
                    if let back = Step(rawValue: step.rawValue - 1) { self.step = back } else { self.step = nil }
                } label: {
                    Image(systemName: "chevron.left").font(.body.weight(.bold))
                }
                .buttonStyle(.outline)
                .accessibilityLabel("Back")
            }
            Button {
                next(from: step)
            } label: {
                if busy { ProgressView().tint(Theme.onAccent) } else { Text(nextTitle(step)) }
            }
            .buttonStyle(.primary)
            .disabled(busy || nextDisabled(step))
        }
    }

    private func nextTitle(_ step: Step) -> String {
        switch step {
        case .decide where decision == .declined: return String(localized: "Send reply", bundle: .app)
        case .units: return String(localized: "Save reply", bundle: .app)
        default: return String(localized: "Next", bundle: .app)
        }
    }

    private func nextDisabled(_ step: Step) -> Bool {
        switch step {
        case .decide: return decision == nil
        case .display: return false
        case .units: return lines.isEmpty
        }
    }

    private func next(from step: Step) {
        switch step {
        case .decide: if decision == .declined { Task { await save() } } else { self.step = .display }
        case .display: self.step = .units
        case .units: Task { await save() }
        }
    }

    private var changeBar: some View {
        Button {
            notice = nil
            step = .decide
        } label: {
            Label(mine?.status == .invited ? String(localized: "Reply", bundle: .app) : String(localized: "Change reply", bundle: .app),
                  systemImage: "square.and.pencil")
        }
        .buttonStyle(.primary)
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(.bar)
    }

    // MARK: Summary

    @ViewBuilder private var summary: some View {
        if let notice { Banner(kind: .success, message: notice) }
        if !open { lockCard }
        replyCard
        if mine?.status == .accepted {
            DisplaySceneView(model: sceneModel(units: false), height: 230)
                .card(padding: 10)
        }
        CardHeading(text: String(localized: "Products", bundle: .app))
        ForEach(Array(campaign.products.enumerated()), id: \.element.id) { i, p in
            ProductCard(product: p, colorIndex: i, units: .constant(""), editable: false,
                        savedUnits: mine?.status == .accepted ? mine?.units(of: p.id) : nil, focused: $focused)
        }
        if open {
            Text("You can change your reply until \(Format.day(campaign.replyBy)).")
                .font(.footnote).foregroundStyle(.secondary).padding(.horizontal, 4)
        }
    }

    /// Why the reply cannot be changed, first, so nobody hunts for a button that is not there.
    private var lockCard: some View {
        Label {
            Text(why).fixedSize(horizontal: false, vertical: true)
        } icon: {
            Image(systemName: "lock.fill").foregroundStyle(Theme.waiting)
        }
        .font(.subheadline.weight(.medium))
        .card(tint: Theme.waiting)
    }

    private var replyCard: some View {
        let status = mine?.status ?? .invited
        let tint: Color = status == .accepted ? Theme.good : status == .declined ? Theme.bad : Theme.waiting
        return HStack(spacing: 14) {
            Image(systemName: status == .accepted ? "checkmark" : status == .declined ? "xmark" : "hourglass")
                .font(.title2.weight(.bold))
                .foregroundStyle(.white)
                .frame(width: 52, height: 52)
                .background(tint, in: Circle())
            VStack(alignment: .leading, spacing: 3) {
                Text("Your store’s reply").font(.caption).foregroundStyle(.secondary)
                Text(status.label).font(.title3.weight(.bold))
                if status == .accepted, let mine, let d = mine.display {
                    let earned = campaign.products.reduce(0) { $0 + mine.units(of: $1.id) * $1.supportCentsPerUnit }
                    Text("\(d.label) · \(Format.units(mine.plannedUnits)) units · support \(Format.money(earned))")
                        .font(.subheadline).foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 0)
        }
        .card(tint: tint)
        .accessibilityElement(children: .combine)
    }

    // MARK: Pieces

    private func sceneModel(units: Bool) -> DisplayLayout.Model {
        let editing = step != nil
        return DisplayLayout.Model(
            fixture: editing ? display : (mine?.display ?? display),
            items: campaign.products.enumerated().map { i, p in
                .init(id: p.id, category: p.category,
                      units: editing ? unitsOf(p.id) : (mine?.units(of: p.id) ?? 0),
                      colorIndex: i)
            },
            sign: (campaign.shortTitle, campaign.products.first.map { Format.money($0.promoPriceCents) }))
    }

    private func unitsText(for id: String) -> Binding<String> {
        Binding(get: { planned[id] ?? "" }, set: { planned[id] = $0.filter(\.isNumber) })
    }

    @ViewBuilder private func errorBanner(_ error: APIError) -> some View {
        switch error.status {
        case 412:
            // Someone else at the store saved first: show their version instead of overwriting it.
            Banner(kind: .error, message: error.message, actionTitle: String(localized: "Reload their version", bundle: .app)) {
                Task { await reload() }
            }
        case 409:
            Banner(kind: .error, message: error.message, actionTitle: String(localized: "Reload", bundle: .app)) { Task { await reload() } }
        case nil:
            Banner(kind: .offline, message: String(localized: "Not sent: no connection. Your reply is still here; save again when you are back online.", bundle: .app))
        default:
            Banner(kind: .error, message: error.message, detail: error.issues.map { "\($0.path): \($0.message)" })
        }
    }

    private var why: String {
        if !mayReply {
            return String(localized: "As \(membership.role.label.lowercased()) you can see this invitation; the retailer or a store manager replies.", bundle: .app)
        }
        switch campaign.status {
        case .proposed: return String(localized: "Replies closed on \(Format.day(campaign.replyBy)).", bundle: .app)
        case .confirmed: return String(localized: "The supplier has confirmed this campaign.", bundle: .app)
        case .cancelled: return String(localized: "The supplier has cancelled this campaign.", bundle: .app)
        case .draft: return String(localized: "The supplier has not proposed this campaign yet.", bundle: .app)
        }
    }

    private func save() async {
        guard let decision, let mine else { return }
        focused = nil
        busy = true
        error = nil
        notice = nil
        defer { busy = false }
        let body: ReplyBody = decision == .accepted ? .accepted(display: display, lines: lines) : .declined
        do {
            let result = try await model.client.reply(campaignId: campaign.id, storeId: membership.organization.id,
                                                      version: mine.version, body: body)
            savedCount += 1
            await saved(result)
        } catch let e as APIError {
            if !model.handle(e) { error = e }
        } catch {}
    }
}

extension Display {
    /// One line under the display's name when choosing it.
    var detail: String {
        switch self {
        case .shelf: return String(localized: "On the regular shelf: small and simple.", bundle: .app)
        case .end_cap: return String(localized: "At the end of an aisle: seen by everyone passing.", bundle: .app)
        case .floor_stand: return String(localized: "A stand of its own on the floor: the most room.", bundle: .app)
        }
    }
}

/// A product as a card: its colour on the display, the prices and support, and the stepper while replying.
private struct ProductCard: View {
    let product: CampaignProduct
    let colorIndex: Int
    @Binding var units: String
    let editable: Bool
    let savedUnits: Int?
    var focused: FocusState<String?>.Binding
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The stepper's − and + grow with the text, so the glyphs stay inside the pill.
    @ScaledMetric(relativeTo: .body) private var stepperButton: CGFloat = 42

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            ProductThumb(product: product, colorIndex: colorIndex)
            VStack(alignment: .leading, spacing: 4) {
                Text(product.name).font(.subheadline.weight(.semibold))
                // Beside the price, as a shop's + button sits, so the name and the support line keep the card's whole
                // width (beside all of them it broke the support line in two). Under the price from xxLarge text,
                // where both no longer fit on one line. Not ViewThatFits: that would build the stepper's text field
                // twice, both on one focus binding.
                if editable && typeSize < .xxLarge {
                    HStack(alignment: .center, spacing: 8) {
                        ProductPrices(product: product)
                        Spacer(minLength: 0)
                        stepper
                    }
                } else {
                    ProductPrices(product: product)
                    if editable { stepper.padding(.vertical, 4) }
                }
                Label("Support \(Format.money(product.supportCentsPerUnit)) / unit", systemImage: "eurosign.circle")
                    .font(.caption.weight(.semibold)).foregroundStyle(Theme.good)
                if let savedUnits, savedUnits > 0 {
                    Text("Your units: \(Format.units(savedUnits))").font(.footnote.weight(.semibold))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .card(padding: 14)
    }

    private var current: Int { Int(units) ?? 0 }

    /// − units + in one orange pill, as a shopping cart counts items. Units can also be typed.
    private var stepper: some View {
        HStack(spacing: 0) {
            Button {
                let n = max(0, current - DisplayLayout.unitsPerPack)
                units = n == 0 ? "" : String(n)
            } label: {
                Image(systemName: "minus").font(.body.weight(.bold)).frame(width: stepperButton, height: stepperButton).contentShape(Rectangle())
            }
            .foregroundStyle(current == 0 ? Color(.tertiaryLabel) : Theme.accent)
            .disabled(current == 0)
            .accessibilityLabel("\(DisplayLayout.unitsPerPack) fewer units of \(product.name)")

            TextField("0", text: $units)
                .keyboardType(.numberPad)
                .multilineTextAlignment(.center)
                .font(.headline.weight(.heavy).monospacedDigit())
                .frame(minWidth: 40, maxWidth: 60)
                .focused(focused, equals: product.id)
                .accessibilityLabel("Planned units of \(product.name)")

            Button {
                units = String(current + DisplayLayout.unitsPerPack)
            } label: {
                Image(systemName: "plus").font(.body.weight(.bold)).frame(width: stepperButton, height: stepperButton).contentShape(Rectangle())
            }
            .foregroundStyle(current == 0 ? Theme.onAccent : Theme.accent)
            .background { if current == 0 { Circle().fill(Theme.cta).padding(3) } }
            .accessibilityLabel("\(DisplayLayout.unitsPerPack) more units of \(product.name)")
        }
        .buttonStyle(.plain)
        .background(Theme.surface, in: Capsule())
        .overlay(Capsule().stroke(current == 0 ? Theme.hairline : Theme.cta, lineWidth: 1.5))
        .animation(.spring(duration: 0.25), value: current == 0)
        .sensoryFeedback(.increase, trigger: current)
    }
}
