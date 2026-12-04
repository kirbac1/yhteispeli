import XCTest
@testable import Yhteispeli

/// Answers from a script and keeps every request, so tests run without a network.
final class StubLoader: HTTPLoader, @unchecked Sendable {
    var requests: [URLRequest] = []
    var answer: (URLRequest) throws -> (Int, String)
    var headers: [String: String] = [:]

    init(_ answer: @escaping (URLRequest) throws -> (Int, String)) { self.answer = answer }

    func load(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        requests.append(request)
        let (status, body) = try answer(request)
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: headers.merging(["Content-Type": "application/json"]) { a, _ in a })!
        return (Data(body.utf8), response)
    }
}

final class APIClientTests: XCTestCase {
    private let participationJSON = """
    {"storeId":"s1","storeName":"Ruokapiste Nokia 1","region":"Pirkanmaa","status":"accepted","display":"end_cap",
     "version":3,"respondedAt":"2026-12-03T14:02:01.144Z","lines":[{"productId":"p1","plannedUnits":18}]}
    """

    private func client(_ loader: StubLoader, cache: ResponseCache? = nil) -> APIClient {
        APIClient(baseURL: URL(string: "http://127.0.0.1:4000")!, token: "t0k", organizationId: "org-1", loader: loader, cache: cache)
    }

    func testReplySendsTokenOrganizationAndQuotedIfMatch() async throws {
        let loader = StubLoader { _ in (200, self.participationJSON) }
        let saved = try await client(loader).reply(campaignId: "c1", storeId: "s1", version: 2,
                                                   body: .accepted(display: .end_cap, lines: [ReplyLine(productId: "p1", plannedUnits: 18)]))
        let r = try XCTUnwrap(loader.requests.first)
        XCTAssertEqual(r.httpMethod, "PUT")
        XCTAssertEqual(r.url?.absoluteString, "http://127.0.0.1:4000/campaigns/c1/participations/s1")
        XCTAssertEqual(r.value(forHTTPHeaderField: "Authorization"), "Bearer t0k")
        XCTAssertEqual(r.value(forHTTPHeaderField: "X-Organization-Id"), "org-1")
        XCTAssertEqual(r.value(forHTTPHeaderField: "If-Match"), "\"2\"")
        XCTAssertEqual(r.value(forHTTPHeaderField: "Content-Type"), "application/json")
        XCTAssertEqual(r.value(forHTTPHeaderField: "Accept-Language"), Format.language.rawValue)
        let body = try JSONSerialization.jsonObject(with: try XCTUnwrap(r.httpBody)) as? [String: Any]
        XCTAssertEqual(body?["status"] as? String, "accepted")
        XCTAssertEqual(body?["display"] as? String, "end_cap")
        XCTAssertEqual(saved.version, 3)
    }

    func testDeclineSendsOnlyTheStatus() throws {
        let data = try JSONEncoder().encode(ReplyBody.declined)
        XCTAssertEqual(try JSONSerialization.jsonObject(with: data) as? [String: String], ["status": "declined"])
    }

    func testMeIsAskedWithoutAnOrganizationAndBodylessCallsHaveNoContentType() async throws {
        let loader = StubLoader { r in
            r.url!.path == "/me"
                ? (200, #"{"id":"u","name":"N","email":"e","memberships":[]}"#)
                : (200, #"{"id":"c1","title":"T","status":"confirmed","startsOn":"2026-12-15","endsOn":"2026-12-21","replyBy":"2026-12-08","supplier":{"id":"s","name":"S"},"replies":{"awaiting":0,"accepted":1,"declined":0},"plannedUnits":1,"supportCents":1,"replyOpen":false,"products":[],"participations":[]}"#)
        }
        _ = try await client(loader).me()
        _ = try await client(loader).confirm("c1")
        XCTAssertNil(loader.requests[0].value(forHTTPHeaderField: "X-Organization-Id"))
        XCTAssertEqual(loader.requests[1].httpMethod, "POST")
        XCTAssertNil(loader.requests[1].value(forHTTPHeaderField: "Content-Type"))
        XCTAssertNil(loader.requests[1].httpBody)
    }

    func testAPIErrorsKeepTheirStatusAndMessageForPeople() async {
        let message = "Someone else at your store changed this reply (you edited version 2, it is now version 3). Reload it, check their changes and save again."
        let loader = StubLoader { _ in (412, #"{"error":"version_mismatch","message":"\#(message)"}"#) }
        do {
            _ = try await client(loader).reply(campaignId: "c1", storeId: "s1", version: 2, body: .declined)
            XCTFail("expected an error")
        } catch let e as APIError {
            XCTAssertEqual(e.status, 412)
            XCTAssertEqual(e.code, "version_mismatch")
            XCTAssertEqual(e.message, message)
        } catch { XCTFail("\(error)") }
    }

    func testValidationIssuesAreKept() {
        let e = APIClient.error(status: 400, data: Data(#"{"error":"invalid_request","message":"Not valid.","issues":[{"path":"lines.0.plannedUnits","message":"Too small"}]}"#.utf8))
        XCTAssertEqual(e.issues, [APIError.Issue(path: "lines.0.plannedUnits", message: "Too small")])
    }

    func testAnAnswerThatIsNotJSONStillReadsLikeAnError() {
        let e = APIClient.error(status: 502, data: Data("<html>Bad gateway</html>".utf8))
        XCTAssertEqual(e.status, 502)
        XCTAssertTrue(e.message.contains("502"))
    }

    func testNoConnectionFallsBackToTheLastLoadedCopy() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let cache = ResponseCache(folder: folder)
        defer { cache.clear() }
        var online = true
        let loader = StubLoader { _ in
            guard online else { throw URLError(.notConnectedToInternet) }
            return (200, "[]")
        }
        let first = try await client(loader, cache: cache).campaigns()
        XCTAssertNil(first.cachedAt)
        online = false
        let second = try await client(loader, cache: cache).campaigns()
        XCTAssertNotNil(second.cachedAt)
        XCTAssertEqual(second.value, [])
    }

    func testNoConnectionAndNoCopyIsAnOfflineError() async {
        let loader = StubLoader { _ in throw URLError(.cannotConnectToHost) }
        do {
            _ = try await client(loader).campaigns()
            XCTFail("expected an error")
        } catch let e as APIError {
            XCTAssertTrue(e.isOffline)
        } catch { XCTFail("\(error)") }
    }

    func testCachedCopiesAreKeptPerOrganization() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let cache = ResponseCache(folder: folder)
        defer { cache.clear() }
        let ok = StubLoader { _ in (200, "[]") }
        _ = try await client(ok, cache: cache).campaigns()
        let offline = StubLoader { _ in throw URLError(.notConnectedToInternet) }
        var other = client(offline, cache: cache)
        other.organizationId = "org-2"
        do {
            _ = try await other.campaigns()
            XCTFail("another organization must not see org-1's copy")
        } catch let e as APIError {
            XCTAssertTrue(e.isOffline)
        }
    }

    private let summaryJSON = """
    {"id":"c1","title":"Metsolan Meijeri: autumn days","status":"proposed","startsOn":"2026-12-15","endsOn":"2026-12-21",
     "replyBy":"2026-12-08","supplier":{"id":"s","name":"Metsolan Meijeri"},"replies":{"awaiting":1,"accepted":0,"declined":0},
     "plannedUnits":0,"supportCents":0,"offer":{"productCount":2,"categories":["dairy"],"maxSupportCentsPerUnit":26},
     "reach":{"regions":["Pirkanmaa","Uusimaa"],"stores":628,"joined":204}}
    """

    func testACampaignPageSendsTheSearchAndReadsTheTotal() async throws {
        let loader = StubLoader { _ in (200, "[\(self.summaryJSON)]") }
        loader.headers = ["X-Total-Count": "246"]
        var query = CampaignQuery(text: " Meijeri & co+ ", category: "dairy", region: "Pohjois-Savo", state: .open, sort: .popular)
        query.offset = 30
        let page = try await client(loader).campaigns(query).value

        let url = try XCTUnwrap(loader.requests.first?.url)
        XCTAssertEqual(url.path, "/campaigns")
        // A bare "+" would reach the server as a space.
        XCTAssertTrue(url.query!.contains("q=Meijeri%20%26%20co%2B"), url.query!)
        let items = Dictionary(uniqueKeysWithValues: URLComponents(url: url, resolvingAgainstBaseURL: false)!.queryItems!.map { ($0.name, $0.value!) })
        XCTAssertEqual(items, ["q": "Meijeri & co+", "category": "dairy", "region": "Pohjois-Savo", "state": "open", "sort": "popular",
                               "limit": "30", "offset": "30"])
        XCTAssertEqual(page.total, 246)
        XCTAssertEqual(page.items.first?.offer?.maxSupportCentsPerUnit, 26)
        XCTAssertEqual(page.items.first?.reach?.joined, 204)
    }

    func testAllCampaignsAndNoSearchLeaveThoseOut() async throws {
        let loader = StubLoader { _ in (200, "[]") }
        _ = try await client(loader).campaigns(CampaignQuery(text: "   "))
        XCTAssertEqual(loader.requests.first?.url?.absoluteString, "http://127.0.0.1:4000/campaigns?sort=replyBy&limit=30&offset=0")
    }

    func testAPageFromTheDeviceOffersNoMore() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let cache = ResponseCache(folder: folder)
        defer { cache.clear() }
        let online = StubLoader { _ in (200, "[\(self.summaryJSON)]") }
        online.headers = ["X-Total-Count": "246"]
        _ = try await client(online, cache: cache).campaigns(CampaignQuery())
        let offline = StubLoader { _ in throw URLError(.notConnectedToInternet) }
        let copy = try await client(offline, cache: cache).campaigns(CampaignQuery())
        XCTAssertNotNil(copy.cachedAt)
        XCTAssertEqual(copy.value.items.count, 1)
        XCTAssertEqual(copy.value.total, 1)
    }

    func testASummaryCachedByAnOlderBuildStillOpens() throws {
        let old = #"{"id":"c1","title":"T","status":"proposed","startsOn":"2026-12-15","endsOn":"2026-12-21","replyBy":"2026-12-08","supplier":{"id":"s","name":"S"},"replies":{"awaiting":1,"accepted":0,"declined":0},"plannedUnits":0,"supportCents":0}"#
        let summary = try JSONDecoder().decode(CampaignSummary.self, from: Data(old.utf8))
        XCTAssertNil(summary.offer)
        XCTAssertNil(summary.reach)
    }

    func testPeopleAreSearchedOnTheServer() async throws {
        let loader = StubLoader { _ in
            (200, #"{"supplier":[],"store":[{"userId":"u","userName":"Mira","organizationId":"o","organization":"Ruokapiste Espoo 1","role":"retailer","region":"Uusimaa"}],"chain":[],"matches":{"supplier":0,"store":11,"chain":0}}"#)
        }
        let users = try await APIClient(baseURL: URL(string: "http://127.0.0.1:4000")!, loader: loader).devUsers(search: "espoo 1")
        XCTAssertEqual(loader.requests.first?.url?.absoluteString, "http://127.0.0.1:4000/dev/users?q=espoo%201")
        XCTAssertEqual(users.matches(.store), 11)
        _ = try await APIClient(baseURL: URL(string: "http://127.0.0.1:4000")!, loader: loader).devUsers()
        XCTAssertEqual(loader.requests.last?.url?.absoluteString, "http://127.0.0.1:4000/dev/users")
        // An older API sends no totals: the list is all there is.
        let old = try JSONDecoder().decode(DevUsers.self, from: Data(#"{"supplier":[],"store":[],"chain":[]}"#.utf8))
        XCTAssertEqual(old.matches(.store), 0)
    }

    func testBaseURLComesFromTheBuildSettingWithALocalFallbackInDebug() {
        XCTAssertEqual(APIClient.resolveBaseURL(plistValue: "https://api.example.test", debug: false)?.absoluteString, "https://api.example.test")
        XCTAssertEqual(APIClient.resolveBaseURL(plistValue: "", debug: true)?.absoluteString, "http://127.0.0.1:4000")
        XCTAssertNil(APIClient.resolveBaseURL(plistValue: "", debug: false))
    }
}
