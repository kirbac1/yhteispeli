import Foundation

/// An error a person can read. `message` is the API's own text (written for people) or ours for network trouble.
struct APIError: Error, Equatable, Identifiable {
    struct Issue: Codable, Equatable { let path: String; let message: String }

    /// The HTTP status, or nil when the server could not be reached.
    let status: Int?
    let code: String
    let message: String
    var issues: [Issue] = []

    var id: String { "\(status ?? 0)|\(code)|\(message)" }
    var isOffline: Bool { status == nil }

    static func offline(_ detail: String? = nil) -> APIError {
        APIError(status: nil, code: "offline",
                 message: detail ?? String(localized: "Can't reach Yhteispeli. Check your connection and try again.", bundle: .app))
    }
}

/// Seam for tests: URLSession in the app, a stub in unit tests (no network).
protocol HTTPLoader {
    func load(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

struct URLSessionLoader: HTTPLoader {
    static let session: URLSession = {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 15
        config.waitsForConnectivity = false
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: config)
    }()

    func load(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await Self.session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        return (data, http)
    }
}

/// A GET result, and when it came from the offline cache, when that copy was loaded.
struct Fetched<T> {
    var value: T
    var cachedAt: Date?
    var isStale: Bool { cachedAt != nil }
}

struct APIClient {
    /// From the YHTEISPELI_API_URL build setting (Info.plist key YhteispeliAPIURL). Debug builds fall back to the local API.
    static func resolveBaseURL(plistValue: String?, debug: Bool) -> URL? {
        let v = plistValue?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !v.isEmpty, let u = URL(string: v), u.scheme != nil, u.host != nil { return u }
        return debug ? URL(string: "http://127.0.0.1:4000") : nil
    }

    #if DEBUG
    private static let isDebug = true
    #else
    private static let isDebug = false
    #endif

    static let defaultBaseURL = resolveBaseURL(
        plistValue: Bundle.main.object(forInfoDictionaryKey: "YhteispeliAPIURL") as? String, debug: isDebug
    ) ?? URL(string: "http://server.not.configured.invalid")!

    var baseURL: URL = APIClient.defaultBaseURL
    var token: String?
    /// The organization the person acts for (X-Organization-Id). Nil for /me, which lists them.
    var organizationId: String?
    var loader: HTTPLoader = URLSessionLoader()
    var cache: ResponseCache? = nil

    // MARK: Endpoints

    func devUsers(search: String = "") async throws -> DevUsers {
        let q = search.trimmingCharacters(in: .whitespacesAndNewlines)
        return try await send("GET", Self.path("/dev/users", q.isEmpty ? [] : [URLQueryItem(name: "q", value: q)])).value
    }
    func devToken(userId: String) async throws -> String {
        let r: TokenResponse = try await send("POST", "/dev/token", body: DevTokenBody(userId: userId)).value
        return r.token
    }
    func me() async throws -> Fetched<Me> { try await get("/me") }
    func campaigns() async throws -> Fetched<[CampaignSummary]> { try await get("/campaigns") }
    func campaigns(_ query: CampaignQuery) async throws -> Fetched<Page<CampaignSummary>> {
        try await getPage(Self.path("/campaigns", query.queryItems))
    }
    func campaign(_ id: String) async throws -> Fetched<CampaignDetail> { try await get("/campaigns/\(id)") }
    func overview() async throws -> Fetched<Overview> { try await get("/overview") }
    func confirm(_ id: String) async throws -> CampaignDetail { try await send("POST", "/campaigns/\(id)/confirm").value }
    func stats() async throws -> Fetched<StoreStats> { try await get("/stats") }
    func products() async throws -> Fetched<[Product]> { try await get("/products") }
    func stores() async throws -> Fetched<[Store]> { try await get("/stores") }
    func createCampaign(_ body: CreateCampaignBody) async throws -> CampaignDetail { try await send("POST", "/campaigns", body: body).value }
    func propose(_ id: String, storeIds: [String]) async throws -> CampaignDetail {
        try await send("POST", "/campaigns/\(id)/propose", body: ProposeBody(storeIds: storeIds)).value
    }

    /// Sends If-Match with the version the form was loaded with, so a colleague's newer reply is never overwritten
    /// silently (the API answers 412). Returns the saved reply and its new version.
    func reply(campaignId: String, storeId: String, version: Int, body: ReplyBody) async throws -> Participation {
        try await send("PUT", "/campaigns/\(campaignId)/participations/\(storeId)", body: body, ifMatch: version).value
    }

    // MARK: Plumbing

    /// A path with its query, encoded once here. "+" is escaped too: the server reads a bare one as a space.
    static func path(_ path: String, _ items: [URLQueryItem]) -> String {
        guard !items.isEmpty else { return path }
        var c = URLComponents()
        c.queryItems = items
        return path + "?" + (c.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B")
    }

    /// A GET that falls back to the last copy saved on this device when the server cannot be reached.
    func get<T: Decodable>(_ path: String) async throws -> Fetched<T> {
        try await cached(path) { data, _ in try decode(T.self, data) }
    }

    /// One page of a list; the total comes in the X-Total-Count header.
    func getPage<T: Decodable>(_ path: String) async throws -> Fetched<Page<T>> {
        try await cached(path) { data, response in
            let items = try decode([T].self, data)
            // A copy from the device has no header: show what it holds and offer no more pages.
            let total = response.flatMap { Int($0.value(forHTTPHeaderField: "X-Total-Count") ?? "") } ?? items.count
            return Page(items: items, total: max(total, items.count))
        }
    }

    private func cached<T>(_ path: String, _ read: (Data, HTTPURLResponse?) throws -> T) async throws -> Fetched<T> {
        let key = "\(organizationId ?? "-")\(path)"
        do {
            let (data, response) = try await raw("GET", path, body: Optional<EmptyBody>.none, ifMatch: nil)
            let value = try read(data, response)
            cache?.save(data, for: key)
            return Fetched(value: value, cachedAt: nil)
        } catch let error as APIError where error.isOffline {
            if let (data, savedAt) = cache?.load(key), let value = try? read(data, nil) {
                return Fetched(value: value, cachedAt: savedAt)
            }
            throw error
        }
    }

    func send<T: Decodable>(_ method: String, _ path: String, ifMatch: Int? = nil) async throws -> (value: T, response: HTTPURLResponse) {
        try await send(method, path, body: Optional<EmptyBody>.none, ifMatch: ifMatch)
    }

    func send<T: Decodable, B: Encodable>(_ method: String, _ path: String, body: B?, ifMatch: Int? = nil) async throws -> (value: T, response: HTTPURLResponse) {
        let (data, response) = try await raw(method, path, body: body, ifMatch: ifMatch)
        return (try decode(T.self, data), response)
    }

    func makeRequest<B: Encodable>(_ method: String, _ path: String, body: B?, ifMatch: Int?) throws -> URLRequest {
        // appendingPathComponent would escape the "?", so the query is added after it.
        let parts = path.split(separator: "?", maxSplits: 1)
        var url = baseURL.appendingPathComponent(String(parts[0].dropFirst()))
        if parts.count == 2, var c = URLComponents(url: url, resolvingAgainstBaseURL: false) {
            c.percentEncodedQuery = String(parts[1])
            url = c.url ?? url
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        // The API writes its messages (errors, conflicts) in this language.
        request.setValue(Format.language.rawValue, forHTTPHeaderField: "Accept-Language")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let organizationId, path != "/me" { request.setValue(organizationId, forHTTPHeaderField: "X-Organization-Id") }
        if let ifMatch { request.setValue("\"\(ifMatch)\"", forHTTPHeaderField: "If-Match") }
        // Fastify refuses an empty body sent as JSON, so the content type goes only with a body.
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }
        return request
    }

    private func raw<B: Encodable>(_ method: String, _ path: String, body: B?, ifMatch: Int?) async throws -> (Data, HTTPURLResponse) {
        let request = try makeRequest(method, path, body: body, ifMatch: ifMatch)
        let data: Data
        let response: HTTPURLResponse
        do {
            (data, response) = try await loader.load(request)
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as URLError where error.code == .cancelled {
            throw CancellationError()
        } catch {
            throw APIError.offline()
        }
        guard (200..<300).contains(response.statusCode) else {
            throw Self.error(status: response.statusCode, data: data)
        }
        return (data, response)
    }

    static func error(status: Int, data: Data) -> APIError {
        struct Body: Decodable { let error: String; let message: String; let issues: [APIError.Issue]? }
        if let body = try? JSONDecoder().decode(Body.self, from: data) {
            return APIError(status: status, code: body.error, message: body.message, issues: body.issues ?? [])
        }
        return APIError(status: status, code: "unavailable",
                        message: String(localized: "The server answered \(status). Is the API running (npm run dev)?", bundle: .app))
    }

    private func decode<T: Decodable>(_ type: T.Type, _ data: Data) throws -> T {
        do {
            return try JSONDecoder().decode(type, from: data)
        } catch {
            throw APIError(status: 200, code: "unexpected_response",
                           message: String(localized: "The server's answer was not what this version of the app expects. Update the app.", bundle: .app))
        }
    }
}

/// The last successful GET answers, in the Caches folder, so lists and invitations still open without a connection.
/// Keyed per acting organization and path; cleared at sign-out because the data belongs to that person.
struct ResponseCache {
    let folder: URL

    static let shared: ResponseCache = {
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        return ResponseCache(folder: base.appendingPathComponent("api", isDirectory: true))
    }()

    private func file(_ key: String) -> URL {
        let name = Data(key.utf8).base64EncodedString()
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "+", with: "-")
        return folder.appendingPathComponent(name)
    }

    func save(_ data: Data, for key: String) {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try? data.write(to: file(key), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    func load(_ key: String) -> (Data, Date)? {
        let url = file(key)
        guard let data = try? Data(contentsOf: url) else { return nil }
        let date = (try? FileManager.default.attributesOfItem(atPath: url.path)[.modificationDate] as? Date) ?? Date()
        return (data, date)
    }

    func clear() { try? FileManager.default.removeItem(at: folder) }
}
