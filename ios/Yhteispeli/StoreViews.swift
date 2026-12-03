import SwiftUI

// MARK: Invitations

/// A store's home: the invitations that still need a reply first, then the ones already replied to, then closed ones.
struct InvitationsView: View {
    let membership: Membership
    @Environment(AppModel.self) private var model
    @State private var state: Loadable<[CampaignSummary]> = .loading

    var body: some View {
        NavigationStack {
            LoadableView(state: state, retry: load) { campaigns in
                list(campaigns)
            }
            .navigationTitle("Invitations")
            .toolbar { HomeToolbar() }
            .navigationDestination(for: CampaignSummary.self) { c in
                InvitationDetailView(campaignId: c.id, title: c.shortTitle, membership: membership, onChange: load)
            }
            .task { await load() }
        }
    }

    private func list(_ campaigns: [CampaignSummary]) -> some View {
        let today = Format.helsinkiToday()
        let awaiting = campaigns.filter { $0.replyOpen(today: today) && $0.storeReply == .invited }
        let replied = campaigns.filter { $0.replyOpen(today: today) && $0.storeReply != .invited }
        let closed = campaigns.filter { !$0.replyOpen(today: today) }
        return List {
            Section {
                OrganizationCaption(membership: membership)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 0, leading: 4, bottom: 0, trailing: 4))
                if let cachedAt = state.cachedAt {
                    OfflineBanner(cachedAt: cachedAt)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets())
                }
            }
            if !awaiting.isEmpty {
                Section(membership.can(.repliesWrite)
                        ? String(localized: "Awaiting your reply (\(awaiting.count))", bundle: .app)
                        : String(localized: "Awaiting the store’s reply (\(awaiting.count))", bundle: .app)) {
                    ForEach(awaiting) { InvitationRow(campaign: $0, today: today) }
                }
            }
            if !replied.isEmpty {
                Section {
                    ForEach(replied) { InvitationRow(campaign: $0, today: today) }
                } header: {
                    Text("Replied")
                } footer: {
                    Text("You can change a reply until its reply-by day.")
                }
            }
            if !closed.isEmpty {
                Section("Closed") {
                    ForEach(closed) { InvitationRow(campaign: $0, today: today) }
                }
            }
        }
        .listSectionSpacing(.compact)
        .overlay {
            if campaigns.isEmpty {
                ContentUnavailableView("No invitations yet", systemImage: "envelope.open",
                                       description: Text("When a supplier invites \(membership.organization.name) to a campaign, it shows up here."))
            }
        }
        .refreshable { await load() }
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

private struct InvitationRow: View {
    let campaign: CampaignSummary
    let today: String
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        NavigationLink(value: campaign) {
            VStack(alignment: .leading, spacing: 6) {
                let layout = typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                    : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
                layout {
                    Text(campaign.shortTitle).font(.headline)
                    if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
                    if campaign.status == .proposed {
                        StatusChip(campaign.storeReply)
                    } else {
                        StatusChip(campaign.status)
                    }
                }
                Text(campaign.supplier.name).font(.subheadline).foregroundStyle(.secondary)
                Label(Format.period(campaign.startsOn, campaign.endsOn), systemImage: "calendar")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                if campaign.replyOpen(today: today) {
                    let days = Format.daysLeft(until: campaign.replyBy, today: today) ?? 99
                    Label(Format.replyBy(campaign.replyBy, today: today), systemImage: "clock")
                        .font(.subheadline.weight(days <= 2 ? .semibold : .regular))
                        .foregroundStyle(days <= 2 && campaign.storeReply == .invited ? Theme.accent : .secondary)
                } else if campaign.status == .proposed || campaign.status == .confirmed {
                    Text("Your reply: \(campaign.storeReply.label.lowercased())")
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                if campaign.storeReply == .accepted, campaign.plannedUnits > 0 {
                    Text("\(Format.units(campaign.plannedUnits)) units · support \(Format.money(campaign.supportCents))")
                        .font(.subheadline).foregroundStyle(.secondary)
                }
            }
            .padding(.vertical, 4)
        }
    }
}

// MARK: Invitation and reply

struct InvitationDetailView: View {
    let campaignId: String
    let title: String
    let membership: Membership
    /// Tells the list to reload after a reply, so its sections and counts stay right.
    let onChange: () async -> Void

    @Environment(AppModel.self) private var model
    @State private var state: Loadable<CampaignDetail> = .loading
    @State private var notice: String?

    var body: some View {
        LoadableView(state: state, retry: load) { campaign in
            ReplyForm(campaign: campaign, membership: membership, cachedAt: state.cachedAt, notice: $notice,
                      reload: { notice = nil; await load() },
                      saved: { saved in
                          notice = String(localized: "Saved. Your reply is \(saved.status.label.lowercased()).", bundle: .app)
                          await load()
                          await onChange()
                      })
                // A new version (saved here, or by a colleague and reloaded) starts the form again from what is saved.
                .id(campaign.participations.first?.version ?? 0)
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

private struct ReplyForm: View {
    let campaign: CampaignDetail
    let membership: Membership
    let cachedAt: Date?
    @Binding var notice: String?
    let reload: () async -> Void
    let saved: (Participation) async -> Void

    @Environment(AppModel.self) private var model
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
    private var support: Int { campaign.products.reduce(0) { $0 + unitsOf($1.id) * $1.supportCentsPerUnit } }
    private var showDisplay: Bool { open ? decision == .accepted : mine?.status == .accepted }
    private var shownFixture: Display { open ? display : (mine?.display ?? display) }

    var body: some View {
        List {
            header
            if let cachedAt {
                Section { OfflineBanner(cachedAt: cachedAt) }
                    .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
            }
            // After a save the form starts again at the top, so the confirmation shows here, where the eye is.
            if let notice {
                Section { Banner(kind: .success, message: notice) }
                    .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
            }
            // The decision first, then the display right above the units, so + and − show their effect in view.
            if open { decisionSection }
            preview
            products
            if open { saveSection } else { readOnly }
        }
        .listSectionSpacing(.compact)
        .scrollDismissesKeyboard(.interactively)
        .refreshable { await reload() }
        .sensoryFeedback(.success, trigger: savedCount)
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") { focused = nil }
            }
        }
    }

    // MARK: Sections

    private var header: some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                Text(campaign.shortTitle).font(.title2.weight(.bold))
                Text(campaign.supplier.name).font(.subheadline).foregroundStyle(.secondary)
                Label(Format.period(campaign.startsOn, campaign.endsOn), systemImage: "calendar")
                    .font(.subheadline).foregroundStyle(.secondary)
                if campaign.replyOpen {
                    Label(Format.replyBy(campaign.replyBy), systemImage: "clock")
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                HStack(spacing: 6) {
                    if campaign.status != .proposed { StatusChip(campaign.status) }
                    if let mine { StatusChip(mine.status) }
                }
            }
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets(top: 4, leading: 4, bottom: 4, trailing: 4))
        }
    }

    private var preview: some View {
        Section {
            DisplaySceneView(model: sceneModel, height: 260)
                .listRowInsets(EdgeInsets(top: 8, leading: 8, bottom: 8, trailing: 8))
        } header: {
            Text("Your display")
        } footer: {
            Text(showDisplay
                 ? String(localized: "\(shownFixture.label) · one pack ≈ \(DisplayLayout.unitsPerPack) units", bundle: .app)
                 : open ? String(localized: "Choose “Take part” to plan your display.", bundle: .app)
                 : mine?.status == .invited ? String(localized: "Your store has not replied yet.", bundle: .app)
                 : String(localized: "Your store is not taking part.", bundle: .app))
        }
    }

    private var sceneModel: DisplayLayout.Model {
        DisplayLayout.Model(
            fixture: shownFixture,
            items: campaign.products.enumerated().map { i, p in
                .init(id: p.id, category: p.category,
                      units: showDisplay ? (open ? unitsOf(p.id) : (mine?.units(of: p.id) ?? 0)) : 0,
                      colorIndex: i)
            },
            sign: (campaign.shortTitle, campaign.products.first.map { Format.money($0.promoPriceCents) }))
    }

    private var decisionSection: some View {
        Section("Your reply") {
            Picker("Decision", selection: $decision) {
                Text("Take part").tag(ReplyStatus?.some(.accepted))
                Text("Not this time").tag(ReplyStatus?.some(.declined))
            }
            .pickerStyle(.segmented)
            .accessibilityLabel("Take part or not")
            if decision == .accepted {
                Picker("Display", selection: $display) {
                    ForEach(Display.allCases) { d in
                        Label(d.label, systemImage: d.symbol).tag(d)
                    }
                }
                .pickerStyle(.menu)
            }
        }
    }

    private var products: some View {
        Section {
            ForEach(Array(campaign.products.enumerated()), id: \.element.id) { i, p in
                ProductRow(product: p, colorIndex: i,
                           units: unitsText(for: p.id),
                           editable: open && decision == .accepted,
                           savedUnits: !open && mine?.status == .accepted ? mine?.units(of: p.id) : nil,
                           focused: $focused)
            }
        } header: {
            Text("Products")
        } footer: {
            if open && decision == .accepted {
                Text("− and + change one pack (\(DisplayLayout.unitsPerPack) units); type any number.")
            }
        }
    }

    private func unitsText(for id: String) -> Binding<String> {
        Binding(get: { planned[id] ?? "" }, set: { planned[id] = $0.filter(\.isNumber) })
    }

    private var saveSection: some View {
        Section {
            if decision == .accepted {
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(Format.units(lines.reduce(0) { $0 + $1.plannedUnits })) units planned")
                        .font(.headline.monospacedDigit())
                    Text("Supplier support for your store: \(Format.money(support))")
                        .font(.subheadline.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
                .accessibilityElement(children: .combine)
            }
            if let error {
                errorBanner(error)
            }
            Button {
                Task { await save() }
            } label: {
                if busy { ProgressView().tint(Theme.onAccent) } else { Text("Save reply") }
            }
            .buttonStyle(.primary)
            .disabled(busy || decision == nil || (decision == .accepted && lines.isEmpty))
            .listRowInsets(EdgeInsets(top: 8, leading: 12, bottom: 8, trailing: 12))
            Text(decision == .accepted && lines.isEmpty
                 ? String(localized: "Add units for at least one product.", bundle: .app)
                 : String(localized: "You can change your reply until \(Format.day(campaign.replyBy)).", bundle: .app))
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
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

    private var readOnly: some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    Text("Your store’s reply:")
                    if let mine { StatusChip(mine.status) }
                }
                if let d = mine?.display, mine?.status == .accepted {
                    Text("\(d.label) · \(Format.units(mine?.plannedUnits ?? 0)) units")
                        .foregroundStyle(.secondary)
                }
                Text(why).font(.subheadline).foregroundStyle(.secondary)
            }
            .padding(.vertical, 4)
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

private struct ProductRow: View {
    let product: CampaignProduct
    let colorIndex: Int
    @Binding var units: String
    let editable: Bool
    let savedUnits: Int?
    var focused: FocusState<String?>.Binding
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize || !editable
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 12))
        layout {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Circle().fill(Theme.packColor(colorIndex)).frame(width: 12, height: 12)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text(product.name).font(.body.weight(.medium))
                    HStack(spacing: 6) {
                        Text(Format.money(product.promoPriceCents)).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.accent)
                        Text(Format.money(product.listPriceCents)).font(.subheadline).strikethrough().foregroundStyle(.secondary)
                            .accessibilityLabel("list price \(Format.money(product.listPriceCents))")
                    }
                    Text("Support \(Format.money(product.supportCentsPerUnit)) / unit")
                        .font(.footnote).foregroundStyle(.secondary)
                    if let savedUnits, savedUnits > 0 {
                        Text("Your units: \(Format.units(savedUnits))").font(.footnote.weight(.semibold))
                    }
                }
            }
            if editable {
                if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
                stepper
            }
        }
        .padding(.vertical, 2)
    }

    private var current: Int { Int(units) ?? 0 }

    private var stepper: some View {
        HStack(spacing: 6) {
            Button {
                let n = max(0, current - DisplayLayout.unitsPerPack)
                units = n == 0 ? "" : String(n)
            } label: {
                Image(systemName: "minus").frame(width: 28, height: 28)
            }
            .buttonStyle(.bordered)
            .disabled(current == 0)
            .accessibilityLabel("\(DisplayLayout.unitsPerPack) fewer units of \(product.name)")

            TextField("0", text: $units)
                .keyboardType(.numberPad)
                .multilineTextAlignment(.center)
                .font(.body.monospacedDigit())
                .frame(minWidth: 52, maxWidth: 80)
                .padding(.vertical, 6)
                .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 8))
                .focused(focused, equals: product.id)
                .accessibilityLabel("Planned units of \(product.name)")

            Button {
                units = String(current + DisplayLayout.unitsPerPack)
            } label: {
                Image(systemName: "plus").frame(width: 28, height: 28)
            }
            .buttonStyle(.bordered)
            .accessibilityLabel("\(DisplayLayout.unitsPerPack) more units of \(product.name)")
        }
        .buttonBorderShape(.circle)
    }
}
