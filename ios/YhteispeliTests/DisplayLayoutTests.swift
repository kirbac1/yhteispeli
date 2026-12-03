import XCTest
@testable import Yhteispeli

final class DisplayLayoutTests: XCTestCase {
    private func item(_ i: Int, _ category: String, _ units: Int) -> DisplayLayout.Model.Item {
        .init(id: "p\(i)", category: category, units: units, colorIndex: i)
    }

    func testOnePackPerSixUnitsRoundedAndAtLeastOne() {
        XCTAssertEqual(DisplayLayout.packCount(units: 0), 0)
        XCTAssertEqual(DisplayLayout.packCount(units: 1), 1)
        XCTAssertEqual(DisplayLayout.packCount(units: 6), 1)
        XCTAssertEqual(DisplayLayout.packCount(units: 9), 2) // 1.5 rounds up, like Math.round
        XCTAssertEqual(DisplayLayout.packCount(units: 264), 44)
    }

    func testFixturesMatchTheWebMeasurements() {
        let shelf = DisplayLayout.fixture(.shelf)
        XCTAssertEqual(shelf.surfaces.map(\.y), [10, 50, 90, 130])
        XCTAssertEqual(shelf.height, 201)
        XCTAssertEqual(shelf.sign.colorHex, 0x2a2a2a)
        let endCap = DisplayLayout.fixture(.end_cap)
        XCTAssertEqual(endCap.surfaces.map(\.y), [12, 47, 82, 117])
        XCTAssertEqual(endCap.surfaces.map(\.clearance), [29, 29, 29, 27])
        XCTAssertEqual(endCap.height, 184)
        let stand = DisplayLayout.fixture(.floor_stand)
        XCTAssertEqual(stand.surfaces.map(\.y), [30, 60, 90])
        XCTAssertEqual(stand.surfaces.map(\.x1), [47, 39, 31])
        XCTAssertEqual(stand.sign.colorHex, 0xff6a00)
    }

    func testEachProductGetsItsOwnSurfaceAndPacksStayInItsSlot() {
        let model = DisplayLayout.Model(fixture: .end_cap,
                                        items: [item(0, "drinks", 18), item(1, "drinks", 96), item(2, "bakery", 30)],
                                        sign: nil)
        let result = DisplayLayout.layout(model)
        XCTAssertEqual(result.wanted, 3 + 16 + 5)
        XCTAssertEqual(result.shown, result.wanted)
        let surfaces = result.fixture.surfaces
        for pack in result.packs {
            let s = surfaces[pack.surface]
            let shape = DisplayLayout.shape(for: model.items[pack.itemIndex].category)
            XCTAssertEqual(pack.surface, pack.itemIndex % surfaces.count)
            XCTAssertGreaterThanOrEqual(pack.x - shape.w / 2, s.x0 - 0.0001)
            XCTAssertLessThanOrEqual(pack.x + shape.w / 2, s.x1 + 0.0001)
            XCTAssertGreaterThanOrEqual(pack.y, s.y) // stands on the surface, not in it
            XCTAssertLessThanOrEqual(pack.y + shape.h, s.y + s.clearance + 0.0001)
        }
        XCTAssertEqual(result.tags.count, 3)
    }

    func testPacksFillTheFrontRowThenStackThenGoBehind() {
        // Frozen boxes on the shelf's top level: 7 fit side by side, 4 high, 2 rows deep.
        let items = [item(0, "dairy", 0), item(1, "dairy", 0), item(2, "dairy", 0), item(3, "frozen", 60)]
        let ten = DisplayLayout.layout(.init(fixture: .shelf, items: items, sign: nil))
        XCTAssertEqual(ten.packs.count, 10)
        XCTAssertEqual(Set(ten.packs.map(\.y)).count, 2) // a full row of 7, then 3 on top
        XCTAssertEqual(ten.packs.filter { $0.y == 130 }.count, 7)

        var more = items
        more[3].units = 6 * 40
        let forty = DisplayLayout.layout(.init(fixture: .shelf, items: more, sign: nil))
        XCTAssertEqual(forty.packs.count, 28) // the front is full: 7 × 4
        XCTAssertEqual(forty.shown, 40) // the other 12 stand behind
        XCTAssertEqual(forty.wanted, 40)
    }

    func testAFullDisplayShowsFewerPacksThanWanted() {
        let model = DisplayLayout.Model(fixture: .floor_stand, items: [item(0, "dairy", 6_000)], sign: nil)
        let result = DisplayLayout.layout(model)
        XCTAssertEqual(result.wanted, 1_000)
        XCTAssertLessThan(result.shown, result.wanted)
        // Never more than four layers high.
        XCTAssertLessThanOrEqual(Set(result.packs.map(\.y)).count, 4)
    }

    func testAFifthProductSharesTheFirstShelf() {
        let items = (0..<5).map { item($0, "snacks", 12) }
        let result = DisplayLayout.layout(.init(fixture: .shelf, items: items, sign: nil))
        let first = result.packs.filter { $0.itemIndex == 0 }
        let fifth = result.packs.filter { $0.itemIndex == 4 }
        XCTAssertEqual(first.count, 2)
        XCTAssertEqual(first[0].y, fifth[0].y)
        XCTAssertLessThan(first.map(\.x).max()!, fifth.map(\.x).min()!) // side by side, left to right
    }

    func testNoUnitsDrawsAnEmptyDisplay() {
        let result = DisplayLayout.layout(.init(fixture: .end_cap, items: [item(0, "drinks", 0)], sign: nil))
        XCTAssertTrue(result.packs.isEmpty)
        XCTAssertEqual(result.shown, 0)
        XCTAssertEqual(result.wanted, 0)
    }

    func testUnknownCategoryFallsBackToCartons() {
        XCTAssertEqual(DisplayLayout.shape(for: "pet food"), DisplayLayout.shapes["dairy"])
    }

    func testVoiceOverSummaryInEnglishAndFinnish() throws {
        func bundle(_ lang: String) throws -> Bundle {
            try XCTUnwrap(Bundle.main.path(forResource: lang, ofType: "lproj").flatMap(Bundle.init(path:)), "no \(lang).lproj in the app")
        }
        func summary(_ items: [DisplayLayout.Model.Item], _ lang: String) throws -> String {
            let model = DisplayLayout.Model(fixture: .shelf, items: items, sign: nil)
            return DisplaySceneView.summary(model, DisplayLayout.layout(model), bundle: try bundle(lang))
        }
        let shelf = Display.shelf.label
        let one = [item(0, "dairy", 6)]
        let many = [item(0, "dairy", 60), item(1, "snacks", 60)]
        let none = [item(0, "dairy", 0)]

        XCTAssertEqual(try summary(one, "en"), "\(shelf) with 1 pack of 1 product.")
        XCTAssertEqual(try summary(many, "en"), "\(shelf) with 20 packs of 2 products.")
        XCTAssertEqual(try summary(none, "en"), "\(shelf), empty.")
        XCTAssertEqual(try summary(one, "fi"), "\(shelf): 1 pakkaus, 1 tuote.")
        XCTAssertEqual(try summary(many, "fi"), "\(shelf): 20 pakkausta, 2 tuotetta.")
        XCTAssertEqual(try summary(none, "fi"), "\(shelf), tyhjä.")
    }
}
