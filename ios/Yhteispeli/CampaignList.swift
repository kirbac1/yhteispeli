import SwiftUI

// A long campaign list, searched, filtered, sorted and paged by the server. At chain scale a store can have hundreds
// of open invitations and the chain office thousands of campaigns, so the app never loads a whole list.

/// The query, the pages loaded so far, and loading the next one.
@MainActor
@Observable
final class CampaignPager {
    var query: CampaignQuery
    /// What is typed in the search field; it becomes `query.text` once typing pauses.
    var search = ""
    private(set) var state: Loadable<Page<CampaignSummary>> = .loading
    private(set) var moreError: APIError?

    init(_ query: CampaignQuery) { self.query = query }

    /// For a new query: the rows on screen answer the old one, so they make way for a spinner.
    func start(_ model: AppModel) async {
        state = .loading
        await reload(model)
    }

    /// Keeps the rows on screen until the answer comes (pull to refresh, back from a reply).
    func reload(_ model: AppModel) async {
        moreError = nil
        let asked = query
        do {
            let fetched = try await model.client.campaigns(asked)
            // A slower answer to an older query must not replace a newer one.
            guard asked == query else { return }
            state = .loaded(fetched.value, cachedAt: fetched.cachedAt)
        } catch let error as APIError {
            if !model.handle(error), state.value == nil { state = .failed(error) }
        } catch {}
    }

    func loadMore(_ model: AppModel) async {
        guard case .loaded(let page, _) = state, page.items.count < page.total else { return }
        let asked = query
        var next = asked
        next.offset = page.items.count
        do {
            let fetched = try await model.client.campaigns(next)
            // Only onto the list it continues: the query may have changed while this page was on its way.
            guard asked == query, case .loaded(let current, let cachedAt) = state, current.items.count == next.offset else { return }
            // A reply given meanwhile can move a campaign across a page boundary; never show it twice.
            let seen = Set(current.items.map(\.id))
            let added = fetched.value.items.filter { !seen.contains($0.id) }
            state = .loaded(Page(items: current.items + added, total: fetched.value.total), cachedAt: cachedAt)
        } catch let error as APIError {
            if !model.handle(error) { moreError = error }
        } catch {}
    }

    func retryMore() { moreError = nil }
}

/// The search field, and loading page one whenever the query changes.
struct CampaignSearch: ViewModifier {
    @Bindable var pager: CampaignPager
    @Environment(AppModel.self) private var model

    func body(content: Content) -> some View {
        content
            .searchable(text: $pager.search, prompt: Text("Search campaigns or suppliers"))
            // Search once typing pauses, not on every letter.
            .task(id: pager.search) {
                if !pager.search.isEmpty { try? await Task.sleep(for: .milliseconds(300)) }
                if !Task.isCancelled { pager.query.text = pager.search }
            }
            // A new query cancels the load still running for the previous one.
            .task(id: pager.query) { await pager.start(model) }
    }
}

/// Which campaigns (tabs), and category, region and sort menus.
struct CampaignFilters: View {
    @Bindable var pager: CampaignPager
    let states: [CampaignQuery.State]
    /// Offered when given: the chain office. A store sees only campaigns it was invited to.
    var regions: [String] = []

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            UnderlineTabs(selection: $pager.query.state,
                          options: states.map { TabOption(value: Optional($0), label: $0.label) }
                              + [TabOption(value: nil, label: String(localized: "All", bundle: .app))])
            // One row that scrolls sideways when the menus outgrow the screen (three of them, Finnish, large text),
            // so each label stays whole.
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) { menus }
                    .padding(.horizontal, 1)
                    .padding(.vertical, 1)
            }
            .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
            // Runs to the screen edges (past CardScreen's 16 pt), so a chip cut off at the edge says "swipe".
            .contentMargins(.horizontal, 16, for: .scrollContent)
            .padding(.horizontal, -16)
        }
    }

    @ViewBuilder private var menus: some View {
        Menu {
            Picker("Category", selection: $pager.query.category) {
                Text("All categories").tag(String?.none)
                ForEach(CampaignQuery.categories, id: \.self) { Text(Category.title($0)).tag(Optional($0)) }
            }
        } label: {
            ChipLabel(title: pager.query.category.map(Category.title) ?? String(localized: "All categories", bundle: .app),
                      symbol: "line.3.horizontal.decrease")
        }
        if !regions.isEmpty {
            Menu {
                Picker("Region", selection: $pager.query.region) {
                    Text("All regions").tag(String?.none)
                    ForEach(regions, id: \.self) { Text($0).tag(Optional($0)) }
                }
            } label: {
                ChipLabel(title: pager.query.region ?? String(localized: "All regions", bundle: .app), symbol: "map")
            }
        }
        Menu {
            Picker("Sort", selection: $pager.query.sort) {
                ForEach(CampaignQuery.Sort.allCases) { Text($0.label).tag($0) }
            }
        } label: {
            ChipLabel(title: pager.query.sort.shortLabel, symbol: "arrow.up.arrow.down")
        }
    }
}
