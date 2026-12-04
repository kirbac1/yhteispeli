import XCTest
@testable import Yhteispeli

/// Badges, the streak hint, the supplier's to-do list and the new requests behind the bottom menu.
@MainActor
final class IncentiveTests: XCTestCase {
    private func stats(replied: Int = 0, early: Int = 0, missed: Int = 0, streak: Int = 0, best: Int = 0,
                       awaiting: Int = 0, due: Int = 0) -> StoreStats {
        StoreStats(replied: replied, early: early, missed: missed, streak: streak, bestStreak: best,
                   awaiting: awaiting, dueThisWeek: due, supportCents: 0)
    }

    private func summary(_ id: String, _ status: CampaignStatus, replyBy: String = "2026-12-08", accepted: Int = 0,
                         joined: Int? = nil) -> CampaignSummary {
        var s = CampaignSummary(id: id, title: "S: \(id)", status: status, startsOn: "2026-12-15", endsOn: "2026-12-21",
                                replyBy: replyBy, supplier: SupplierRef(id: "s", name: "S"),
                                replies: ReplyCounts(awaiting: 0, accepted: accepted, declined: 0), plannedUnits: 0, supportCents: 0)
        if let joined { s.reach = CampaignReach(regions: [], stores: joined, joined: joined) }
        return s
    }

    func testANewStoreHasNoBadgesAndIsToldHowToStart() {
        let none = stats()
        XCTAssertTrue(StoreBadge.all(none).allSatisfy { !$0.earned })
        XCTAssertEqual(StreakRow.hint(none), String(localized: "Reply to an invitation before its reply-by day to start a streak.", bundle: .app))
    }

    func testBadgesFollowRepliesEarlyRepliesAndTheBestStreak() {
        let badges = StoreBadge.all(stats(replied: 6, early: 3, streak: 1, best: 6))
        let earned = Set(badges.filter(\.earned).map(\.id))
        XCTAssertEqual(earned, ["first", "early", "roll"])
        // A broken streak does not take back a badge: it counts the best run.
        let reliable = try? XCTUnwrap(badges.first { $0.id == "reliable" })
        XCTAssertEqual(reliable?.progress, 6)
        XCTAssertEqual(reliable?.goal, 10)
    }

    func testTheHintPointsAtWhatIsDueFirst() {
        XCTAssertEqual(StreakRow.hint(stats(replied: 2, awaiting: 3, due: 2)),
                       String(localized: "Reply to the \(2) due this week to keep it going.", bundle: .app))
        XCTAssertEqual(StreakRow.hint(stats(replied: 2, awaiting: 3)),
                       String(localized: "\(3) invitations wait for a reply. Each reply in time adds one.", bundle: .app))
        XCTAssertEqual(StreakRow.hint(stats(replied: 2)),
                       String(localized: "All caught up. New invitations show up in All campaigns.", bundle: .app))
    }

    func testSupplierToDoIsDraftsAndClosedCampaignsWithStoresIn() {
        let all = [
            summary("draft", .draft),
            summary("ready", .proposed, replyBy: "2026-12-01", accepted: 4),
            summary("nobody", .proposed, replyBy: "2026-12-01"),
            summary("open", .proposed, replyBy: "2026-12-10", accepted: 2),
            summary("done", .confirmed, replyBy: "2026-11-01", accepted: 9),
        ]
        let todo = SupplierCampaigns.todo(all, today: "2026-12-04")
        XCTAssertEqual(todo.drafts.map(\.id), ["draft"])
        XCTAssertEqual(todo.confirm.map(\.id), ["ready"])
    }

    func testMilestonesCountStoresInAndConfirmedCampaigns() {
        let tiles = SupplierMineView.milestones([
            summary("a", .confirmed, joined: 80),
            summary("b", .proposed, joined: 30),
            summary("c", .cancelled, joined: 500),
            summary("d", .draft),
        ])
        let byId = Dictionary(uniqueKeysWithValues: tiles.map { ($0.id, $0) })
        XCTAssertEqual(byId["sent"]?.progress, 2)
        // A cancelled campaign's stores do not count.
        XCTAssertEqual(byId["stores100"]?.progress, 110)
        XCTAssertEqual(byId["stores100"]?.earned, true)
        XCTAssertEqual(byId["confirmed"]?.earned, true)
        XCTAssertEqual(byId["stores1000"]?.earned, false)
    }

    func testJoinedIsSentAsAState() {
        let items = CampaignQuery(state: .joined, sort: .newest).queryItems
        XCTAssertTrue(items.contains(URLQueryItem(name: "state", value: "joined")))
    }

    func testCreateThenProposeSendWhatTheAPIExpects() async throws {
        let loader = StubLoader { _ in
            (200, #"{"id":"c1","title":"Spring week","status":"draft","startsOn":"2026-12-15","endsOn":"2026-12-21","replyBy":"2026-12-08","supplier":{"id":"s","name":"S"},"replies":{"awaiting":0,"accepted":0,"declined":0},"plannedUnits":0,"supportCents":0,"replyOpen":false,"products":[],"participations":[]}"#)
        }
        let client = APIClient(baseURL: URL(string: "http://127.0.0.1:4000")!, token: "t", organizationId: "o", loader: loader, cache: nil)
        _ = try await client.createCampaign(CreateCampaignBody(
            title: "Spring week", startsOn: "2026-12-15", endsOn: "2026-12-21", replyBy: "2026-12-08",
            products: [.init(productId: "p1", promoPriceCents: 85, supportCentsPerUnit: 15)]))
        _ = try await client.propose("c1", storeIds: ["s1", "s2"])

        XCTAssertEqual(loader.requests.map(\.httpMethod), ["POST", "POST"])
        XCTAssertEqual(loader.requests.map { $0.url?.path }, ["/campaigns", "/campaigns/c1/propose"])
        let created = try JSONSerialization.jsonObject(with: XCTUnwrap(loader.requests[0].httpBody)) as? [String: Any]
        let line = (created?["products"] as? [[String: Any]])?.first
        XCTAssertEqual(line?["supportCentsPerUnit"] as? Int, 15)
        let proposed = try JSONSerialization.jsonObject(with: XCTUnwrap(loader.requests[1].httpBody)) as? [String: [String]]
        XCTAssertEqual(proposed, ["storeIds": ["s1", "s2"]])
    }
}
