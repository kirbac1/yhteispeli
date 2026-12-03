import XCTest
@testable import Yhteispeli

/// Answers from a script and keeps every request, so tests run without a network.
final class StubLoader: HTTPLoader, @unchecked Sendable {
    var requests: [URLRequest] = []
    var answer: (URLRequest) throws -> (Int, String)

    init(_ answer: @escaping (URLRequest) throws -> (Int, String)) { self.answer = answer }

    func load(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        requests.append(request)
        let (status, body) = try answer(request)
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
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

    func testBaseURLComesFromTheBuildSettingWithALocalFallbackInDebug() {
        XCTAssertEqual(APIClient.resolveBaseURL(plistValue: "https://api.example.test", debug: false)?.absoluteString, "https://api.example.test")
        XCTAssertEqual(APIClient.resolveBaseURL(plistValue: "", debug: true)?.absoluteString, "http://127.0.0.1:4000")
        XCTAssertNil(APIClient.resolveBaseURL(plistValue: "", debug: false))
    }
}
