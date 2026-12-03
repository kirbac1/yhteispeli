import XCTest
@testable import Yhteispeli

final class FormatTests: XCTestCase {
    // Formats follow the app's language; these cases are about the Finnish ones, whatever the simulator runs in.
    override func setUp() {
        super.setUp()
        Format.language = .fi
    }

    override func tearDown() {
        Format.language = .current
        super.tearDown()
    }

    func testFinnishMoneyAndNumbers() {
        XCTAssertEqual(Format.money(190), "1,90\u{00A0}€")
        XCTAssertEqual(Format.money(372_258), "3\u{00A0}722,58\u{00A0}€")
        XCTAssertEqual(Format.units(12_666), "12\u{00A0}666")
    }

    func testDaysAndPeriods() {
        XCTAssertEqual(Format.day("2026-12-08"), "8.12.2026")
        XCTAssertEqual(Format.period("2026-12-15", "2026-12-21"), "15.12.2026 – 21.12.2026")
    }

    func testEnglishFormatsMatchTheWeb() {
        Format.language = .en
        XCTAssertEqual(Format.money(190), "€1.90")
        XCTAssertEqual(Format.money(372_258), "€3,722.58")
        XCTAssertEqual(Format.units(12_666), "12,666")
        XCTAssertEqual(Format.day("2026-12-08"), "8 Dec 2026")
    }

    func testCategoryTitlesCapitalizeOnlyTheFirstLetter() {
        XCTAssertEqual(Category.title("dairy"), Category.name("dairy").prefix(1).uppercased() + Category.name("dairy").dropFirst())
        XCTAssertFalse(Category.title("produce").dropFirst().contains { $0.isUppercase })
        XCTAssertEqual(Category.name("not-a-category"), "not-a-category")
    }

    func testReplyByCountsHelsinkiDays() {
        XCTAssertEqual(Format.daysLeft(until: "2026-12-08", today: "2026-12-03"), 5)
        XCTAssertEqual(Format.replyBy("2026-12-08", today: "2026-12-08"), "Reply today")
        XCTAssertEqual(Format.replyBy("2026-12-08", today: "2026-12-07"), "Reply by tomorrow")
        XCTAssertEqual(Format.replyBy("2026-12-08", today: "2026-12-09"), "Replies closed 8.12.2026")
    }

    func testHelsinkiTodayIsNotTheUTCDay() {
        // 22.30 UTC on 3 December is already 4 December in Helsinki (UTC+2).
        let late = ISO8601DateFormatter().date(from: "2026-12-03T22:30:00Z")!
        XCTAssertEqual(Format.helsinkiToday(now: late), "2026-12-04")
    }

    func testInstantsWithMilliseconds() {
        XCTAssertNotNil(Format.instant("2026-12-03T14:02:01.144Z"))
        XCTAssertNotNil(Format.instant("2026-12-03T14:02:01Z"))
    }

    func testStoreReplyAndReplyWindowFollowTheAPIRules() {
        func summary(_ status: CampaignStatus, _ replies: ReplyCounts) -> CampaignSummary {
            CampaignSummary(id: "c", title: "Järviseudun Juomat: spring week", status: status, startsOn: "2026-12-15",
                            endsOn: "2026-12-21", replyBy: "2026-12-08", supplier: SupplierRef(id: "s", name: "Järviseudun Juomat"),
                            replies: replies, plannedUnits: 0, supportCents: 0)
        }
        let invited = summary(.proposed, ReplyCounts(awaiting: 1, accepted: 0, declined: 0))
        XCTAssertEqual(invited.storeReply, .invited)
        XCTAssertEqual(summary(.proposed, ReplyCounts(awaiting: 0, accepted: 1, declined: 0)).storeReply, .accepted)
        XCTAssertTrue(invited.replyOpen(today: "2026-12-08"))
        XCTAssertFalse(invited.replyOpen(today: "2026-12-09"))
        XCTAssertFalse(summary(.confirmed, ReplyCounts(awaiting: 0, accepted: 1, declined: 0)).replyOpen(today: "2026-12-01"))
        XCTAssertEqual(invited.shortTitle, "spring week")
    }
}
