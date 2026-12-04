import Foundation

// Codable copies of the shapes in packages/contracts/src/index.ts. Money is in cents and days are
// ISO date strings ("2026-12-08"), exactly as the API sends them.

enum OrgKind: String, Codable, CaseIterable, Identifiable {
    case store, supplier, chain
    var id: String { rawValue }
    var title: String {
        switch self {
        case .store: return String(localized: "Store", bundle: .app, comment: "Organization kind")
        case .supplier: return String(localized: "Supplier", bundle: .app, comment: "Organization kind")
        case .chain: return String(localized: "Chain office", bundle: .app, comment: "Organization kind")
        }
    }
}

enum CampaignStatus: String, Codable, CaseIterable {
    case draft, proposed, confirmed, cancelled
    var label: String {
        switch self {
        case .draft: return String(localized: "Draft", bundle: .app, comment: "Campaign status")
        case .proposed: return String(localized: "Proposed", bundle: .app, comment: "Campaign status")
        case .confirmed: return String(localized: "Confirmed", bundle: .app, comment: "Campaign status")
        case .cancelled: return String(localized: "Cancelled", bundle: .app, comment: "Campaign status")
        }
    }
}

enum ReplyStatus: String, Codable {
    case invited, accepted, declined
    var label: String {
        switch self {
        case .invited: return String(localized: "Awaiting reply", bundle: .app, comment: "A store's reply")
        case .accepted: return String(localized: "Accepted", bundle: .app, comment: "A store's reply")
        case .declined: return String(localized: "Declined", bundle: .app, comment: "A store's reply")
        }
    }
}

enum Display: String, Codable, CaseIterable, Identifiable {
    case shelf, end_cap, floor_stand
    var id: String { rawValue }
    var label: String {
        switch self {
        case .shelf: return String(localized: "Shelf", bundle: .app, comment: "Display type")
        case .end_cap: return String(localized: "End cap", bundle: .app, comment: "Display type")
        case .floor_stand: return String(localized: "Floor stand", bundle: .app, comment: "Display type")
        }
    }
    var symbol: String {
        switch self {
        case .shelf: return "square.split.1x2"
        case .end_cap: return "square.stack.3d.up"
        case .floor_stand: return "cube.box"
        }
    }
}

enum Role: String, Codable {
    case admin, key_account, viewer, retailer, manager, staff, category_manager
    var label: String {
        switch self {
        case .admin: return String(localized: "Admin", bundle: .app, comment: "Role")
        case .key_account: return String(localized: "Key account manager", bundle: .app, comment: "Role")
        case .viewer: return String(localized: "Viewer", bundle: .app, comment: "Role")
        case .retailer: return String(localized: "Retailer (kauppias)", bundle: .app, comment: "Role")
        case .manager: return String(localized: "Store manager", bundle: .app, comment: "Role")
        case .staff: return String(localized: "Staff", bundle: .app, comment: "Role")
        case .category_manager: return String(localized: "Category manager", bundle: .app, comment: "Role")
        }
    }
}

/// Product categories are keys in the data ("dairy"); people see them in their own language.
enum Category {
    static func name(_ key: String) -> String {
        switch key {
        case "dairy": return String(localized: "dairy", bundle: .app, comment: "Product category")
        case "bakery": return String(localized: "bakery", bundle: .app, comment: "Product category")
        case "drinks": return String(localized: "drinks", bundle: .app, comment: "Product category")
        case "snacks": return String(localized: "snacks", bundle: .app, comment: "Product category")
        case "frozen": return String(localized: "frozen", bundle: .app, comment: "Product category")
        case "produce": return String(localized: "produce", bundle: .app, comment: "Product category")
        default: return key
        }
    }

    /// At the start of a line: "Hedelmät ja vihannekset", not "Hedelmät Ja Vihannekset" as .capitalized would give.
    static func title(_ key: String) -> String {
        let n = name(key)
        return n.prefix(1).uppercased() + n.dropFirst()
    }
}

enum Permission: String, Codable {
    case campaignsRead = "campaigns:read"
    case campaignsWrite = "campaigns:write"
    case repliesWrite = "replies:write"
    case productsRead = "products:read"
    case storesRead = "stores:read"
    case overviewRead = "overview:read"
    case membersManage = "members:manage"
}

struct Organization: Codable, Hashable {
    let id: String
    let kind: OrgKind
    let name: String
    let region: String?
}

struct Membership: Codable, Hashable, Identifiable {
    let organization: Organization
    let role: Role
    let categories: [String]?
    /// Kept as strings so a permission added to the API later does not break decoding.
    let permissions: [String]
    var id: String { organization.id }
    func can(_ permission: Permission) -> Bool { permissions.contains(permission.rawValue) }
}

struct Me: Codable, Hashable {
    let id: String
    let name: String
    let email: String
    let memberships: [Membership]
}

struct ReplyCounts: Codable, Hashable {
    let awaiting: Int
    let accepted: Int
    let declined: Int
    var total: Int { awaiting + accepted + declined }
}

struct SupplierRef: Codable, Hashable {
    let id: String
    let name: String
}

/// What a campaign offers, so a store can weigh it before opening it.
struct CampaignOffer: Codable, Hashable {
    let productCount: Int
    let categories: [String]
    let maxSupportCentsPerUnit: Int
}

/// How widely a campaign was offered and how many stores have joined: counts only, never which stores.
struct CampaignReach: Codable, Hashable {
    let regions: [String]
    let stores: Int
    let joined: Int
}

struct CampaignSummary: Codable, Hashable, Identifiable {
    let id: String
    let title: String
    let status: CampaignStatus
    let startsOn: String
    let endsOn: String
    let replyBy: String
    let supplier: SupplierRef
    let replies: ReplyCounts
    let plannedUnits: Int
    let supportCents: Int
    /// Optional so a copy cached by an older build still opens offline.
    var offer: CampaignOffer?
    var reach: CampaignReach?

    /// A store's counts cover only its own reply, so exactly one of them is 1.
    var storeReply: ReplyStatus {
        replies.accepted > 0 ? .accepted : replies.declined > 0 ? .declined : .invited
    }

    /// The API's rule (domain.ts replyOpen): proposed, up to and including the reply-by day in Helsinki.
    func replyOpen(today: String = Format.helsinkiToday()) -> Bool {
        status == .proposed && today <= replyBy
    }

    /// The title without the "Supplier: " prefix the seed data puts in front.
    var shortTitle: String {
        let prefix = "\(supplier.name): "
        return title.hasPrefix(prefix) ? String(title.dropFirst(prefix.count)) : title
    }
}

struct CampaignProduct: Codable, Hashable, Identifiable {
    let id: String
    let gtin: String
    let name: String
    let category: String
    let listPriceCents: Int
    let promoPriceCents: Int
    let supportCentsPerUnit: Int
}

struct ReplyLine: Codable, Hashable {
    let productId: String
    let plannedUnits: Int
}

struct Participation: Codable, Hashable, Identifiable {
    let storeId: String
    let storeName: String
    let region: String
    let status: ReplyStatus
    let display: Display?
    let version: Int
    let respondedAt: String?
    let lines: [ReplyLine]
    var id: String { storeId }
    var plannedUnits: Int { lines.reduce(0) { $0 + $1.plannedUnits } }
    func units(of productId: String) -> Int { lines.first { $0.productId == productId }?.plannedUnits ?? 0 }
}

struct CampaignDetail: Codable, Hashable, Identifiable {
    let id: String
    let title: String
    let status: CampaignStatus
    let startsOn: String
    let endsOn: String
    let replyBy: String
    let supplier: SupplierRef
    let replies: ReplyCounts
    let plannedUnits: Int
    let supportCents: Int
    let replyOpen: Bool
    let products: [CampaignProduct]
    var participations: [Participation]

    var shortTitle: String {
        let prefix = "\(supplier.name): "
        return title.hasPrefix(prefix) ? String(title.dropFirst(prefix.count)) : title
    }
}

struct OverviewTotals: Codable, Hashable {
    let campaigns: Int
    let awaiting: Int
    let accepted: Int
    let declined: Int
    let plannedUnits: Int
    let supportCents: Int
    var replies: ReplyCounts { ReplyCounts(awaiting: awaiting, accepted: accepted, declined: declined) }
}

struct Overview: Codable, Hashable {
    /// The first page only; the app pages through GET /campaigns instead.
    let campaigns: [CampaignSummary]
    let totals: OverviewTotals
    /// The regions the chain's stores are in, for the region filter. Missing from an older API.
    var regions: [String]?
}

struct DevUser: Codable, Hashable, Identifiable {
    let userId: String
    let userName: String
    let organizationId: String
    let organization: String
    let role: Role
    let region: String?
    /// One row per membership: a person in two stores appears twice.
    var id: String { "\(userId)/\(organizationId)" }
}

struct DevUsers: Codable, Hashable {
    struct Matches: Codable, Hashable { let supplier: Int; let store: Int; let chain: Int }
    let supplier: [DevUser]
    let store: [DevUser]
    let chain: [DevUser]
    /// How many people match in all; the lists above hold only the first ones.
    var matches: Matches?
    func matches(_ kind: OrgKind) -> Int {
        guard let matches else { return users(kind).count }
        switch kind {
        case .store: return matches.store
        case .supplier: return matches.supplier
        case .chain: return matches.chain
        }
    }
    func users(_ kind: OrgKind) -> [DevUser] {
        switch kind {
        case .store: return store
        case .supplier: return supplier
        case .chain: return chain
        }
    }
}

struct TokenResponse: Codable { let token: String }

/// GET /stats: a store's reply record. Rewards replying in time, never how many units.
struct StoreStats: Codable, Hashable {
    let replied: Int
    let early: Int
    let missed: Int
    let streak: Int
    let bestStreak: Int
    let awaiting: Int
    let dueThisWeek: Int
    let supportCents: Int
}

/// GET /products: the supplier's own catalog.
struct Product: Codable, Hashable, Identifiable {
    let id: String
    let gtin: String
    let name: String
    let category: String
    let listPriceCents: Int
}

/// GET /stores: every store, to choose whom to invite.
struct Store: Codable, Hashable, Identifiable {
    let id: String
    let name: String
    let region: String
}

/// One page of a long list, and how many there are in all.
struct Page<T> {
    var items: [T]
    var total: Int
}

/// A search of the campaign list, done by the server: a store can have hundreds of invitations at chain scale.
struct CampaignQuery: Equatable {
    enum State: String, CaseIterable, Identifiable {
        case awaiting, replied, open, closed, joined
        var id: String { rawValue }
        var label: String {
            switch self {
            case .awaiting: return String(localized: "Awaiting", bundle: .app, comment: "Invitation list: replies still to give")
            case .open: return String(localized: "Open", bundle: .app, comment: "Campaign list: replies still open")
            case .replied: return String(localized: "Replied", bundle: .app)
            case .closed: return String(localized: "Closed", bundle: .app)
            case .joined: return String(localized: "Joined", bundle: .app, comment: "Campaign list: the store took part")
            }
        }
    }

    enum Sort: String, CaseIterable, Identifiable {
        case replyBy, popular, newest
        var id: String { rawValue }
        var label: String {
            switch self {
            case .replyBy: return String(localized: "Reply by, soonest first", bundle: .app)
            case .popular: return String(localized: "Most popular", bundle: .app)
            case .newest: return String(localized: "Newest", bundle: .app)
            }
        }
        /// For the button, where the full label does not fit beside the category.
        var shortLabel: String {
            switch self {
            case .replyBy: return String(localized: "Reply by", bundle: .app, comment: "Sort button: soonest reply-by day first")
            case .popular, .newest: return label
            }
        }
    }

    static let categories = ["dairy", "bakery", "drinks", "snacks", "frozen", "produce"]

    var text = ""
    var category: String?
    var region: String?
    var state: State?
    var sort: Sort = .replyBy
    var limit = 30
    var offset = 0

    var queryItems: [URLQueryItem] {
        var items = [URLQueryItem(name: "sort", value: sort.rawValue),
                     URLQueryItem(name: "limit", value: String(limit)),
                     URLQueryItem(name: "offset", value: String(offset))]
        if let state { items.append(URLQueryItem(name: "state", value: state.rawValue)) }
        let q = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if !q.isEmpty { items.append(URLQueryItem(name: "q", value: q)) }
        if let category { items.append(URLQueryItem(name: "category", value: category)) }
        if let region { items.append(URLQueryItem(name: "region", value: region)) }
        return items
    }
}

// Requests

struct DevTokenBody: Encodable { let userId: String }

/// PUT /campaigns/{id}/participations/{storeId}: take part with a display and units, or decline.
enum ReplyBody: Encodable, Equatable {
    case accepted(display: Display, lines: [ReplyLine])
    case declined

    private enum Keys: String, CodingKey { case status, display, lines }
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        switch self {
        case .accepted(let display, let lines):
            try c.encode(ReplyStatus.accepted, forKey: .status)
            try c.encode(display, forKey: .display)
            try c.encode(lines, forKey: .lines)
        case .declined:
            try c.encode(ReplyStatus.declined, forKey: .status)
        }
    }
}

struct EmptyBody: Encodable {}

/// POST /campaigns: a draft with the supplier's products. The API checks the dates and prices again.
struct CreateCampaignBody: Encodable, Equatable {
    struct Line: Encodable, Equatable {
        let productId: String
        let promoPriceCents: Int
        let supportCentsPerUnit: Int
    }
    let title: String
    let startsOn: String
    let endsOn: String
    let replyBy: String
    let products: [Line]
}

/// POST /campaigns/{id}/propose: the stores to invite.
struct ProposeBody: Encodable, Equatable { let storeIds: [String] }
