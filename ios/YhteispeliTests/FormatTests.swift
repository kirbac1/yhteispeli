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
        XCTAssertEqual(Format.wholeMoney(717_302_592), "7\u{00A0}173\u{00A0}026\u{00A0}€")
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
        XCTAssertEqual(Format.wholeMoney(717_302_592), "€7,173,026")
        XCTAssertEqual(Format.units(12_666), "12,666")
        XCTAssertEqual(Format.day("2026-12-08"), "8 Dec 2026")
    }

    func testCategoryTitlesCapitalizeOnlyTheFirstLetter() {
        XCTAssertEqual(Category.title("dairy"), Category.name("dairy").prefix(1).uppercased() + Category.name("dairy").dropFirst())
        XCTAssertFalse(Category.title("produce").dropFirst().contains { $0.isUppercase })
        XCTAssertEqual(Category.name("not-a-category"), "not-a-category")
    }

    func testReplyByCountsHelsinkiDays() {
        XCTAssertEqual(Format.daysLeft(until: "2026-12-03", today: "2026-12-03"), 0)
        XCTAssertEqual(Format.daysLeft(until: "2026-12-08", today: "2026-12-03"), 5)
        XCTAssertEqual(Format.replyBy("2026-12-08", today: "2026-12-08"), "Vastaa tänään")
        XCTAssertEqual(Format.replyBy("2026-12-08", today: "2026-12-07"), "Vastaa viimeistään huomenna")
        XCTAssertEqual(Format.replyBy("2026-12-08", today: "2026-12-09"), "Vastausaika päättyi 8.12.2026")
        XCTAssertEqual(Format.replyBy("2026-12-08", today: "2026-12-03"), "Vastaa viimeistään 8.12.2026 · 5 päivää jäljellä")
        XCTAssertEqual(Format.replyBy("not-a-day"), "Vastaa viimeistään not-a-day")
    }

    func testSwitchingLanguageChangesTextsAndFormatsWithoutARestart() {
        // FI | EN only sets Format.language; texts built in code look up through Bundle.app.
        XCTAssertEqual(OrgKind.store.title, "Kauppa")
        XCTAssertEqual(Category.name("dairy"), "meijeri")
        Format.language = .en
        XCTAssertEqual(OrgKind.store.title, "Store")
        XCTAssertEqual(Category.name("dairy"), "dairy")
        XCTAssertEqual(Format.replyBy("2026-12-08", today: "2026-12-09"), "Replies closed 8 Dec 2026")
        XCTAssertEqual(Format.replyBy("2026-12-08", today: "2026-12-03"), "Reply by 8 Dec 2026 · 5 days left")
    }

    func testEachLanguageHasItsOwnStringsInTheApp() {
        // Both lproj folders must ship: a missing one falls back to Bundle.main, which is the launch language.
        XCTAssertNotEqual(Lang.fi.bundle, Bundle.main)
        XCTAssertNotEqual(Lang.en.bundle, Bundle.main)
        XCTAssertEqual(String(localized: "Sign out", bundle: Lang.fi.bundle), "Kirjaudu ulos")
        XCTAssertEqual(String(localized: "Sign out", bundle: Lang.en.bundle), "Sign out")
        XCTAssertEqual(Lang.fi.locale.language.languageCode, .finnish)
        XCTAssertEqual(Lang.en.locale.language.languageCode, .english)
    }

    func testTheChoiceIsKeptAsTheAppsOwnLanguage() {
        // Read the app's own domain: the test scheme's language arrives as a launch argument, which outranks it.
        let defaults = UserDefaults.standard
        let saved = { defaults.persistentDomain(forName: Bundle.main.bundleIdentifier!)?["AppleLanguages"] as? [String] }
        let before = saved()
        defer {
            if let before { defaults.set(before, forKey: "AppleLanguages") } else { defaults.removeObject(forKey: "AppleLanguages") }
        }
        Lang.fi.save()
        XCTAssertEqual(saved(), ["fi"])
        Lang.en.save()
        XCTAssertEqual(saved(), ["en"])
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
