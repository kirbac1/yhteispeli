import Foundation

/// The two languages the app speaks. iOS picks one per app (Settings › Yhteispeli › Language);
/// anything other than Finnish falls back to English.
enum Lang: String {
    case fi, en

    static var current: Lang { Bundle.main.preferredLocalizations.first == "fi" ? .fi : .en }
}

/// Number, money and date formats in the app's language, as on the web (lib/format.ts):
/// "1,90 €" and "8.12.2026" in Finnish, "€1.90" and "8 Dec 2026" in English.
enum Format {
    static let helsinki = TimeZone(identifier: "Europe/Helsinki")!

    /// Follows the app's language; tests set it to check one language whatever the simulator runs in.
    static var language: Lang = .current {
        didSet { formats = Formats(language) }
    }

    private struct Formats {
        let euro = NumberFormatter()
        let number = NumberFormatter()
        let shortDay = DateFormatter()
        let clock = DateFormatter()

        init(_ language: Lang) {
            let fi = language == .fi
            euro.locale = Locale(identifier: fi ? "fi_FI" : "en_IE")
            euro.numberStyle = .currency
            euro.currencyCode = "EUR"
            number.locale = Locale(identifier: fi ? "fi_FI" : "en_GB")
            number.numberStyle = .decimal
            shortDay.locale = Locale(identifier: fi ? "fi_FI" : "en_GB")
            shortDay.timeZone = helsinki
            shortDay.dateFormat = fi ? "d.M.yyyy" : "d MMM yyyy"
            clock.locale = shortDay.locale
            clock.dateFormat = fi ? "d.M. 'klo' H.mm" : "d MMM 'at' HH:mm"
        }
    }

    private static var formats = Formats(language)

    private static let isoDay: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = helsinki
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    static func money(_ cents: Int) -> String {
        // Narrow no-break spaces from the locale render as boxes in some fonts; plain no-break space is safe.
        (formats.euro.string(from: NSNumber(value: Double(cents) / 100)) ?? "\(cents) c")
            .replacingOccurrences(of: "\u{202F}", with: "\u{00A0}")
    }

    static func units(_ n: Int) -> String {
        (formats.number.string(from: NSNumber(value: n)) ?? "\(n)").replacingOccurrences(of: "\u{202F}", with: "\u{00A0}")
    }

    static func day(_ iso: String) -> String {
        guard let d = isoDay.date(from: iso) else { return iso }
        return formats.shortDay.string(from: d)
    }

    static func period(_ from: String, _ to: String) -> String { "\(day(from)) – \(day(to))" }

    static func time(_ date: Date) -> String { formats.clock.string(from: date) }

    /// Today's date in the stores' time zone: reply-by days are Helsinki days, not UTC days.
    static func helsinkiToday(now: Date = Date()) -> String { isoDay.string(from: now) }

    /// Whole days from today until the reply-by day (0 on the day itself, negative after it).
    static func daysLeft(until iso: String, today: String = helsinkiToday()) -> Int? {
        guard let end = isoDay.date(from: iso), let start = isoDay.date(from: today) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = helsinki
        return calendar.dateComponents([.day], from: start, to: end).day
    }

    static func replyBy(_ iso: String, today: String = helsinkiToday()) -> String {
        guard let days = daysLeft(until: iso, today: today) else { return String(localized: "Reply by \(day(iso))") }
        switch days {
        case ..<0: return String(localized: "Replies closed \(day(iso))")
        case 0: return String(localized: "Reply today")
        case 1: return String(localized: "Reply by tomorrow")
        default: return String(localized: "Reply by \(day(iso)) · \(days) days left")
        }
    }

    /// The API sends instants with milliseconds ("2026-12-03T14:02:01.144Z"), which JSONDecoder's .iso8601 refuses.
    static func instant(_ iso: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }
}
