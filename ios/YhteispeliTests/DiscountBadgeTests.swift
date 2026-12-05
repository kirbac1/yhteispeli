import XCTest
@testable import Yhteispeli

final class DiscountBadgeTests: XCTestCase {
    func testWholePercentRoundedToNearest() {
        XCTAssertEqual(DiscountBadge.percent(list: 249, promo: 175), 30) // 29.7 %
        XCTAssertEqual(DiscountBadge.percent(list: 299, promo: 230), 23) // 23.1 %
        XCTAssertEqual(DiscountBadge.percent(list: 200, promo: 100), 50)
    }

    func testNoStickerWithoutARealDiscount() {
        XCTAssertNil(DiscountBadge.percent(list: 199, promo: 199), "same price")
        XCTAssertNil(DiscountBadge.percent(list: 199, promo: 249), "dearer than the list price")
        XCTAssertNil(DiscountBadge.percent(list: 1_000, promo: 999), "rounds to 0 %")
        XCTAssertNil(DiscountBadge.percent(list: 0, promo: 0), "no list price")
    }
}
