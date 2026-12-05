import SwiftUI

/// Suggest items: a supplier picks products from its catalog, sets the campaign price and its support per
/// unit, the dates, then the stores (POST /campaigns, then POST /campaigns/{id}/propose). The API checks
/// prices and dates again; the checks here only save a round trip.
struct SuggestView: View {
    let membership: Membership
    /// Called when the campaign is saved, with the tab that shows it: All campaigns once sent, My campaigns for a draft.
    let done: (HomeTab) -> Void

    enum Step: Int, CaseIterable { case items, details, stores }

    struct Pick: Equatable {
        var promoCents: Int
        var supportCents: Int
    }

    @Environment(AppModel.self) private var model
    @Environment(SupplierCampaigns.self) private var campaigns
    @State private var products: Loadable<[Product]> = .loading
    @State private var picks: [String: Pick] = [:]
    @State private var step = Step.items
    @State private var title = ""
    @State private var replyBy = Self.inDays(7)
    @State private var startsOn = Self.inDays(10)
    @State private var endsOn = Self.inDays(16)
    @State private var saving = false
    @State private var error: APIError?

    var body: some View {
        NavigationStack {
            Group {
                switch step {
                case .items: itemsStep
                case .details: detailsStep
                case .stores:
                    StorePickerScreen(title: title, back: { withAnimation { step = .details } }) { storeIds in
                        let created = try await model.client.createCampaign(request)
                        do {
                            _ = try await model.client.propose(created.id, storeIds: storeIds)
                        } catch let error as APIError {
                            // The draft is saved: it can still be sent from My campaigns.
                            await campaigns.load(model)
                            throw APIError(status: error.status, code: error.code,
                                           message: String(localized: "Saved as a draft, but the stores were not invited: \(error.message) Send it from My campaigns.", bundle: .app))
                        }
                        await campaigns.load(model)
                    } finished: {
                        reset()
                        done(.all)
                    }
                }
            }
            .navigationTitle("Suggest items")
            .toolbar { HomeToolbar() }
            .task { if products.value == nil { await load() } }
        }
    }

    // MARK: Step 1: items, price and support

    private var itemsStep: some View {
        LoadableView(state: products, retry: load) { all in
            CardScreen {
                header(String(localized: "Which items?", bundle: .app),
                       String(localized: "Pick the products to offer and what each one gets.", bundle: .app))
                if all.isEmpty {
                    ContentUnavailableView("No products", systemImage: "shippingbox",
                                           description: Text("Your catalog is empty."))
                }
                ForEach(all) { product in
                    ProductPickCard(product: product, pick: binding(for: product))
                }
            }
            .safeAreaInset(edge: .bottom) {
                bottomBar {
                    Button { withAnimation { step = .details } } label: {
                        Text(picks.isEmpty
                             ? String(localized: "Pick at least one item", bundle: .app)
                             : String(localized: "Next: dates · \(picks.count) selected", bundle: .app))
                    }
                    .buttonStyle(.primary)
                    .disabled(picks.isEmpty)
                }
            }
        }
    }

    private func binding(for product: Product) -> Binding<Pick?> {
        Binding(get: { picks[product.id] }, set: { picks[product.id] = $0 })
    }

    // MARK: Step 2: name and dates

    private var detailsStep: some View {
        CardScreen {
            header(String(localized: "Name and dates", bundle: .app),
                   String(localized: "Stores reply before the campaign starts.", bundle: .app))
            VStack(alignment: .leading, spacing: 8) {
                Text("Campaign name").font(.subheadline.weight(.semibold))
                TextField("For example: Spring dairy week", text: $title)
                    .textFieldStyle(.roundedBorder)
                    .submitLabel(.done)
            }
            .card()
            VStack(spacing: 4) {
                DatePicker("Stores reply by", selection: $replyBy, in: Date()..., displayedComponents: .date)
                Divider()
                DatePicker("Campaign starts", selection: $startsOn, in: Date()..., displayedComponents: .date)
                Divider()
                DatePicker("Campaign ends", selection: $endsOn, in: startsOn..., displayedComponents: .date)
            }
            .card()
            ForEach(problems, id: \.self) { Banner(kind: .error, message: $0) }
            if let error { Banner(kind: .error, message: error.message) }
            offerSummary
        }
        .safeAreaInset(edge: .bottom) {
            bottomBar {
                HStack(spacing: 10) {
                    Button { withAnimation { step = .items } } label: { Image(systemName: "chevron.left") }
                        .buttonStyle(.outline)
                        .accessibilityLabel("Back")
                    Button { Task { await saveDraft() } } label: { Text("Save draft").lineLimit(1) }
                        .buttonStyle(.outline)
                        .disabled(!ready || saving)
                    Button("Next: stores") { withAnimation { step = .stores } }
                        .buttonStyle(.primary)
                        .disabled(!ready || saving)
                }
            }
        }
    }

    private var ready: Bool { problems.isEmpty && title.trimmingCharacters(in: .whitespaces).count >= 3 }

    /// The same rules as the API (domain.ts checkCampaignDates), plus the name.
    private var problems: [String] {
        var list: [String] = []
        // Not before anything is typed: the disabled button already says a name is missing.
        if !title.isEmpty && title.trimmingCharacters(in: .whitespaces).count < 3 {
            list.append(String(localized: "Give the campaign a name of at least 3 letters.", bundle: .app))
        }
        if iso(replyBy) >= iso(startsOn) {
            list.append(String(localized: "Stores must reply before the campaign starts.", bundle: .app))
        }
        if iso(endsOn) < iso(startsOn) {
            list.append(String(localized: "The end date is before the start date.", bundle: .app))
        }
        return list
    }

    private var offerSummary: some View {
        let best = picks.values.map(\.supportCents).max() ?? 0
        return HStack(spacing: 0) {
            InlineStat(value: "\(picks.count)", label: String(localized: "items", bundle: .app), symbol: "shippingbox.fill", tint: Theme.packColor(1))
            Divider()
            InlineStat(value: Format.money(best), label: String(localized: "best support per unit", bundle: .app), symbol: "eurosign.circle.fill", tint: Theme.good)
            Divider()
            InlineStat(value: Format.day(iso(replyBy)), label: String(localized: "reply by", bundle: .app), symbol: "hourglass", tint: Theme.waiting)
        }
        .card(padding: 12)
    }

    // MARK: Saving

    private var request: CreateCampaignBody {
        CreateCampaignBody(
            title: title.trimmingCharacters(in: .whitespaces),
            startsOn: iso(startsOn), endsOn: iso(endsOn), replyBy: iso(replyBy),
            products: (products.value ?? []).compactMap { p in
                picks[p.id].map { CreateCampaignBody.Line(productId: p.id, promoPriceCents: $0.promoCents, supportCentsPerUnit: $0.supportCents) }
            })
    }

    private func saveDraft() async {
        saving = true
        error = nil
        defer { saving = false }
        do {
            _ = try await model.client.createCampaign(request)
            await campaigns.load(model)
            reset()
            done(.mine)
        } catch let e as APIError {
            if !model.handle(e) { error = e }
        } catch {}
    }

    private func reset() {
        picks = [:]
        title = ""
        replyBy = Self.inDays(7)
        startsOn = Self.inDays(10)
        endsOn = Self.inDays(16)
        error = nil
        step = .items
    }

    private func load() async {
        do {
            let fetched = try await model.client.products()
            products = .loaded(fetched.value, cachedAt: fetched.cachedAt)
        } catch let e as APIError {
            if !model.handle(e), products.value == nil { products = .failed(e) }
        } catch {}
    }

    // MARK: Pieces

    private func header(_ title: String, _ detail: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            StepDots(current: step.rawValue, count: Step.allCases.count)
            Text(title).font(.title2.weight(.bold))
            Text(detail).font(.subheadline).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 4)
    }

    private func bottomBar<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        content()
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(.bar)
    }

    private func iso(_ date: Date) -> String { Format.helsinkiToday(now: date) }
    private static func inDays(_ n: Int) -> Date { Calendar.current.date(byAdding: .day, value: n, to: Date()) ?? Date() }
}

/// One product: tap to add it, then set the campaign price and the support per unit, in 5 cent steps.
private struct ProductPickCard: View {
    let product: Product
    @Binding var pick: SuggestView.Pick?
    @ScaledMetric(relativeTo: .body) private var addSize: CGFloat = 40

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Button {
                withAnimation(.spring(duration: 0.3)) {
                    pick = pick == nil ? Self.defaults(product) : nil
                }
            } label: {
                HStack(spacing: 12) {
                    CategoryBadge(category: product.category, size: 44)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(product.name).font(.headline).foregroundStyle(.primary)
                        Text(String(localized: "\(Category.title(product.category)) · list price \(Format.money(product.listPriceCents))", bundle: .app))
                            .font(.subheadline).foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    // An orange add button, as on a grocery app's product tile; once added, an outlined tick.
                    Image(systemName: pick == nil ? "plus" : "checkmark")
                        .font(.body.weight(.heavy))
                        .foregroundStyle(pick == nil ? Theme.onAccent : Theme.accent)
                        .frame(width: addSize, height: addSize)
                        .background(pick == nil ? Theme.cta : Theme.surface, in: Circle())
                        .overlay(Circle().stroke(pick == nil ? Color.clear : Theme.cta, lineWidth: 1.5))
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(pick == nil ? [] : .isSelected)
            .sensoryFeedback(.selection, trigger: pick == nil)

            if let current = pick {
                Divider()
                Stepper(value: Binding(get: { current.promoCents }, set: { pick?.promoCents = $0; clamp() }),
                        in: 5...max(5, product.listPriceCents), step: 5) {
                    row(String(localized: "Campaign price", bundle: .app), Format.money(current.promoCents))
                }
                Stepper(value: Binding(get: { current.supportCents }, set: { pick?.supportCents = $0; clamp() }),
                        in: 0...max(0, current.promoCents), step: 5) {
                    row(String(localized: "Your support per unit", bundle: .app), Format.money(current.supportCents))
                }
            }
        }
        .card(padding: 14, tint: pick == nil ? nil : Theme.accent)
    }

    private func row(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.subheadline).foregroundStyle(.secondary)
            Text(verbatim: value).font(.headline.monospacedDigit()).contentTransition(.numericText())
        }
    }

    /// Support can never be above the price: the API refuses it, so keep it in line as the price goes down.
    private func clamp() {
        guard let p = pick, p.supportCents > p.promoCents else { return }
        pick?.supportCents = p.promoCents
    }

    /// 15 % off the list price, and 15 % of it as support, rounded to 5 cents.
    static func defaults(_ product: Product) -> SuggestView.Pick {
        let round5 = { (cents: Double) in max(5, Int((cents / 5).rounded()) * 5) }
        let promo = min(product.listPriceCents, round5(Double(product.listPriceCents) * 0.85))
        return SuggestView.Pick(promoCents: promo, supportCents: min(promo, round5(Double(product.listPriceCents) * 0.15)))
    }
}

/// Whom to invite: every store, or the regions picked here. Used for a new campaign and for a draft.
struct StorePickerScreen: View {
    let title: String
    /// Step dots for the new-campaign flow; a draft sent from My campaigns has no steps.
    var showsSteps = true
    var back: (() -> Void)? = nil
    let send: ([String]) async throws -> Void
    let finished: () -> Void

    @Environment(AppModel.self) private var model
    @State private var stores: Loadable<[Store]> = .loading
    @State private var regions: Set<String> = []
    @State private var sending = false
    @State private var error: APIError?
    @State private var sent: Int?

    var body: some View {
        LoadableView(state: stores, retry: load) { all in
            let byRegion = Dictionary(grouping: all, by: \.region)
            let names = byRegion.keys.sorted()
            let chosen = all.filter { regions.contains($0.region) }
            CardScreen {
                VStack(alignment: .leading, spacing: 8) {
                    if showsSteps { StepDots(current: 2, count: 3) }
                    Text("Which stores?").font(.title2.weight(.bold))
                    Text(String(localized: "Invite stores to “\(title)”. They reply with their units before the reply-by day.", bundle: .app))
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                .padding(.horizontal, 4)
                HStack(spacing: 16) {
                    ProgressRing(value: all.isEmpty ? 0 : Double(chosen.count) / Double(all.count), tint: Theme.good, size: 64, line: 8) {
                        Image(systemName: "storefront.fill").foregroundStyle(Theme.good)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(String(localized: "\(Format.units(chosen.count)) stores", bundle: .app))
                            .font(.title3.weight(.bold)).contentTransition(.numericText())
                        Text(String(localized: "in \(regions.count) of \(names.count) regions", bundle: .app))
                            .font(.subheadline).foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 0)
                }
                .card(tint: Theme.good)
                VStack(spacing: 0) {
                    Toggle(isOn: Binding(get: { regions.count == names.count },
                                         set: { regions = $0 ? Set(names) : [] })) {
                        Text("All regions").font(.headline)
                    }
                    .padding(.vertical, 8)
                    ForEach(names, id: \.self) { name in
                        Divider()
                        Toggle(isOn: Binding(get: { regions.contains(name) },
                                             set: { if $0 { regions.insert(name) } else { regions.remove(name) } })) {
                            HStack {
                                Text(name)
                                Spacer()
                                Text(verbatim: Format.units(byRegion[name]?.count ?? 0)).foregroundStyle(.secondary).monospacedDigit()
                            }
                        }
                        .padding(.vertical, 6)
                    }
                }
                .tint(Theme.good)
                .card(padding: 14)
                if let error { Banner(kind: .error, message: error.message) }
            }
            .safeAreaInset(edge: .bottom) {
                HStack(spacing: 10) {
                    if let back {
                        Button(action: back) { Image(systemName: "chevron.left") }
                            .buttonStyle(.outline)
                            .accessibilityLabel("Back")
                    }
                    Button {
                        Task { await submit(chosen.map(\.id)) }
                    } label: {
                        if sending { ProgressView() } else {
                            Label(String(localized: "Send to \(Format.units(chosen.count)) stores", bundle: .app), systemImage: "paperplane.fill")
                        }
                    }
                    .buttonStyle(.primary)
                    .disabled(chosen.isEmpty || sending)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .background(.bar)
            }
        }
        .overlay {
            if let sent {
                Celebration(title: String(localized: "Sent to \(Format.units(sent)) stores!", bundle: .app),
                            detail: String(localized: "You'll see who's in as replies come.", bundle: .app),
                            symbol: "paperplane.fill", tint: Theme.good)
                    .transition(.opacity)
                    .task {
                        try? await Task.sleep(for: .seconds(2.2))
                        finished()
                    }
            }
        }
        .task { if stores.value == nil { await load() } }
    }

    private func submit(_ storeIds: [String]) async {
        sending = true
        error = nil
        defer { sending = false }
        do {
            try await send(storeIds)
            withAnimation { sent = storeIds.count }
        } catch let e as APIError {
            if !model.handle(e) { error = e }
        } catch {}
    }

    private func load() async {
        do {
            let fetched = try await model.client.stores()
            stores = .loaded(fetched.value, cachedAt: fetched.cachedAt)
            if regions.isEmpty { regions = Set(fetched.value.map(\.region)) }
        } catch let e as APIError {
            if !model.handle(e), stores.value == nil { stores = .failed(e) }
        } catch {}
    }
}
