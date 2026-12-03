import Foundation

/// Where everything on a store display goes, seen from the front like a planogram: centimetres, x from the fixture's
/// middle, y up from the floor. A port of `layout` in apps/web/components/display-scene.tsx with the same measurements,
/// so the phone and the web draw the same display. Pure data: DisplaySceneView draws it and the unit tests check it.
enum DisplayLayout {
    /// One pack on the display stands for this many units, so a busy store still fits.
    static let unitsPerPack = 6
    static let gap = 0.8

    struct Model: Equatable {
        struct Item: Equatable {
            var id: String
            var category: String
            var units: Int
            /// Which pack colour (Theme.packHex), the product's row in the campaign.
            var colorIndex: Int
        }
        var fixture: Display
        var items: [Item]
        var sign: (title: String, detail: String?)?

        static func == (a: Model, b: Model) -> Bool {
            a.fixture == b.fixture && a.items == b.items && a.sign?.title == b.sign?.title && a.sign?.detail == b.sign?.detail
        }
    }

    enum PackKind { case carton, bottle, loaf, bag, tray, fruit }

    struct PackShape: Equatable {
        var kind: PackKind
        var w: Double
        var h: Double
        var d: Double
    }

    /// Pack sizes by category: milk cartons, bottles, loaves, snack bags, frozen boxes and fruit.
    static let shapes: [String: PackShape] = [
        "dairy": PackShape(kind: .carton, w: 7.5, h: 19, d: 7.5),
        "drinks": PackShape(kind: .bottle, w: 7, h: 24, d: 7),
        "bakery": PackShape(kind: .loaf, w: 20, h: 9, d: 10),
        "snacks": PackShape(kind: .bag, w: 13, h: 17, d: 5),
        "frozen": PackShape(kind: .tray, w: 17, h: 4.5, d: 13),
        "produce": PackShape(kind: .fruit, w: 8.5, h: 8.5, d: 8.5),
    ]
    static func shape(for category: String) -> PackShape { shapes[category] ?? shapes["dairy"]! }

    struct Surface: Equatable {
        var y: Double, x0: Double, x1: Double, depth: Double, clearance: Double
    }

    struct Sign: Equatable {
        var x: Double, y: Double, w: Double, h: Double
        var colorHex: UInt32
    }

    struct Fixture: Equatable {
        var kind: Display
        var width: Double
        /// Up to the top of the sign.
        var height: Double
        /// Up to the top of the shelving, below the sign.
        var body: Double
        var surfaces: [Surface]
        var sign: Sign
    }

    struct Pack: Equatable {
        var itemIndex: Int
        var surface: Int
        /// The middle of the pack's bottom edge.
        var x: Double
        var y: Double
    }

    /// A shelf-edge label under a product's slot.
    struct Tag: Equatable {
        var itemIndex: Int
        var x: Double
        var y: Double
    }

    struct Result: Equatable {
        var fixture: Fixture
        /// The packs in front, which the drawing shows; rows behind them count in `shown` only.
        var packs: [Pack]
        var tags: [Tag]
        /// Packs on the display, and packs the units ask for: more wanted than shown means the display is full.
        var shown: Int
        var wanted: Int
    }

    static let tier = 30.0
    static let standTiers: [(w: Double, depth: Double, clearance: Double)] = [(100, 20, 27), (84, 20, 27), (68, 26, 36)]

    static func layout(_ model: Model) -> Result {
        let fixture = fixture(model.fixture)
        let (packs, tags, shown, wanted) = place(model.items, on: fixture.surfaces)
        return Result(fixture: fixture, packs: packs, tags: tags, shown: shown, wanted: wanted)
    }

    static func fixture(_ kind: Display) -> Fixture {
        if kind == .floor_stand {
            // Packs on a lower tier stay below the next tier's top, so every tier shows.
            let surfaces = standTiers.enumerated().map { i, t in
                Surface(y: Double(i + 1) * tier, x0: -t.w / 2 + 3, x1: t.w / 2 - 3, depth: t.depth, clearance: t.clearance)
            }
            return Fixture(kind: kind, width: 100, height: 172, body: 3 * tier, surfaces: surfaces,
                           sign: Sign(x: -42, y: 134, w: 84, h: 34, colorHex: 0xff6a00))
        }
        let endCap = kind == .end_cap
        let width: Double = endCap ? 95 : 150
        let body: Double = endCap ? 150 : 175
        let levels: [Double] = endCap ? [12, 47, 82, 117] : [10, 50, 90, 130]
        let depth: Double = endCap ? 48 : 35
        // Room up to the next shelf, less the price rail that hangs under its front edge.
        let surfaces = levels.enumerated().map { i, y in
            Surface(y: y, x0: -width / 2 + 4, x1: width / 2 - 4, depth: depth,
                    clearance: (i + 1 < levels.count ? levels[i + 1] : body) - y - 6)
        }
        let sign = endCap
            ? Sign(x: -width / 2, y: body, w: width, h: 34, colorHex: 0xff6a00)
            : Sign(x: -52, y: body, w: 104, h: 26, colorHex: 0x2a2a2a)
        return Fixture(kind: kind, width: width, height: sign.y + sign.h, body: body, surfaces: surfaces, sign: sign)
    }

    /// Each product gets a slot on a surface (product i on surface i mod n). Its packs fill the front row, then stack
    /// (at most four high), then fill the rows behind, which the front view does not show.
    static func place(_ items: [Model.Item], on surfaces: [Surface]) -> ([Pack], [Tag], shown: Int, wanted: Int) {
        guard !surfaces.isEmpty else { return ([], [], 0, 0) }
        var packs: [Pack] = []
        var tags: [Tag] = []
        var shown = 0
        var wanted = 0
        for (index, s) in surfaces.enumerated() {
            let here = items.indices.filter { $0 % surfaces.count == index }
            let slot = (s.x1 - s.x0) / Double(max(1, here.count))
            for (k, itemIndex) in here.enumerated() {
                let shape = shape(for: items[itemIndex].category)
                let want = packCount(units: items[itemIndex].units)
                let cols = max(1, Int(((slot - gap) / (shape.w + gap)).rounded(.down)))
                let rows = max(1, Int((s.depth / (shape.d + gap)).rounded(.down)))
                let layers = max(1, min(4, Int((s.clearance / (shape.h + gap)).rounded(.down))))
                let count = min(want, cols * rows * layers)
                let front = min(count, cols * layers)
                wanted += want
                shown += count
                tags.append(Tag(itemIndex: itemIndex, x: s.x0 + (Double(k) + 0.5) * slot, y: s.y))

                let used = min(cols, front)
                let left = s.x0 + Double(k) * slot + (slot - (Double(used) * (shape.w + gap) - gap)) / 2 + shape.w / 2
                for m in 0..<front {
                    packs.append(Pack(itemIndex: itemIndex, surface: index,
                                      x: left + Double(m % cols) * (shape.w + gap),
                                      y: s.y + Double(m / cols) * (shape.h + gap / 2)))
                }
            }
        }
        return (packs, tags, shown, wanted)
    }

    /// One pack per six units, rounded, and at least one pack for any units at all.
    static func packCount(units: Int) -> Int {
        units > 0 ? max(1, Int((Double(units) / Double(unitsPerPack)).rounded())) : 0
    }
}
