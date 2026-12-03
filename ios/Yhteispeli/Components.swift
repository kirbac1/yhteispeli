import SwiftUI

/// What a screen shows while it loads: nothing yet, a value (maybe from the offline cache), or an error.
enum Loadable<T> {
    case loading
    case loaded(T, cachedAt: Date?)
    case failed(APIError)

    var value: T? { if case .loaded(let v, _) = self { return v } else { return nil } }
    var cachedAt: Date? { if case .loaded(_, let d) = self { return d } else { return nil } }
}

/// The colour and label of a campaign or reply status.
struct StatusChip: View {
    let label: String
    let color: Color
    var symbol: String? = nil

    init(_ status: CampaignStatus) {
        label = status.label
        switch status {
        case .draft: color = .secondary; symbol = "pencil"
        case .proposed: color = Theme.accent; symbol = "paperplane"
        case .confirmed: color = Theme.good; symbol = "checkmark.seal"
        case .cancelled: color = Theme.bad; symbol = "xmark"
        }
    }

    init(_ reply: ReplyStatus) {
        label = reply.label
        switch reply {
        case .invited: color = Theme.waiting; symbol = "clock"
        case .accepted: color = Theme.good; symbol = "checkmark"
        case .declined: color = Theme.bad; symbol = "xmark"
        }
    }

    var body: some View {
        HStack(spacing: 4) {
            if let symbol { Image(systemName: symbol).imageScale(.small) }
            Text(label)
        }
        .font(.caption.weight(.semibold))
        .foregroundStyle(color)
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .background(color.opacity(0.14), in: Capsule())
        .fixedSize(horizontal: false, vertical: true)
    }
}

/// Accepted / declined / awaiting as one bar, with the numbers spelled out for VoiceOver.
struct ReplyBar: View {
    let replies: ReplyCounts
    var showLegend = true

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            GeometryReader { geo in
                HStack(spacing: 2) {
                    segment(replies.accepted, Theme.good, geo.size.width)
                    segment(replies.declined, Theme.bad, geo.size.width)
                    segment(replies.awaiting, Color(.systemGray4), geo.size.width)
                }
            }
            .frame(height: 8)
            .clipShape(Capsule())
            if showLegend {
                Text("\(Format.units(replies.accepted)) accepted · \(Format.units(replies.declined)) declined · \(Format.units(replies.awaiting)) awaiting")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(replies.accepted) accepted, \(replies.declined) declined, \(replies.awaiting) awaiting reply")
    }

    @ViewBuilder private func segment(_ n: Int, _ color: Color, _ width: CGFloat) -> some View {
        if n > 0, replies.total > 0 {
            color.frame(width: max(3, (width - 4) * CGFloat(n) / CGFloat(replies.total)))
        }
    }
}

/// A number with a label, for summaries.
/// Two or more tiles a row; one a row at accessibility text sizes, where two columns would break
/// labels mid-word and money values across lines.
struct StatGrid<Content: View>: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    @ViewBuilder let content: Content

    var body: some View {
        let columns = typeSize.isAccessibilitySize
            ? [GridItem(.flexible(), alignment: .top)]
            : [GridItem(.adaptive(minimum: 150), spacing: 10, alignment: .top)]
        LazyVGrid(columns: columns, spacing: 10) { content }
    }
}

struct StatTile: View {
    let label: LocalizedStringKey
    let value: String
    var symbol: String
    var tint: Color = Theme.accent

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Label(label, systemImage: symbol)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .labelStyle(TintedIconLabel(tint: tint))
            Text(value)
                .font(.title2.weight(.bold).monospacedDigit())
                .minimumScaleFactor(0.7)
                .lineLimit(2)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

struct TintedIconLabel: LabelStyle {
    let tint: Color
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 6) {
            configuration.icon.foregroundStyle(tint)
            configuration.title
        }
    }
}

/// A notice inside a screen: an error from the API, being offline, or a confirmation.
struct Banner: View {
    enum Kind { case error, offline, success, info }
    let kind: Kind
    let message: String
    var detail: [String] = []
    var actionTitle: String? = nil
    var action: (() -> Void)? = nil

    private var symbol: String {
        switch kind {
        case .error: return "exclamationmark.triangle.fill"
        case .offline: return "wifi.slash"
        case .success: return "checkmark.circle.fill"
        case .info: return "info.circle.fill"
        }
    }

    private var tint: Color {
        switch kind {
        case .error: return Theme.bad
        case .offline: return Theme.waiting
        case .success: return Theme.good
        case .info: return .secondary
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: symbol).foregroundStyle(tint)
                Text(message).fixedSize(horizontal: false, vertical: true)
            }
            ForEach(detail, id: \.self) { line in
                Text("• \(line)").font(.footnote).foregroundStyle(.secondary)
            }
            if let actionTitle, let action {
                Button(actionTitle, action: action)
                    .buttonStyle(.bordered)
                    .tint(tint == .secondary ? Theme.accent : tint)
            }
        }
        .font(.subheadline)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(tint.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .accessibilityElement(children: .contain)
    }
}

/// "Offline: showing what was loaded on 3.12. at 16.05."
struct OfflineBanner: View {
    let cachedAt: Date
    var body: some View {
        Banner(kind: .offline, message: String(localized: "Offline: showing what was loaded \(Format.time(cachedAt)). Pull down to try again.", bundle: .app))
    }
}

/// Loading, error and offline states around a screen's content.
struct LoadableView<T, Content: View>: View {
    let state: Loadable<T>
    let retry: () async -> Void
    @ViewBuilder let content: (T) -> Content

    var body: some View {
        switch state {
        case .loading:
            ProgressView().controlSize(.large).frame(maxWidth: .infinity, maxHeight: .infinity)
        case .failed(let error):
            ContentUnavailableView {
                if error.isOffline {
                    Label("No connection", systemImage: "wifi.slash")
                } else {
                    Label("Could not load", systemImage: "exclamationmark.triangle")
                }
            } description: {
                Text(error.message)
            } actions: {
                Button("Try again") { Task { await retry() } }.buttonStyle(.borderedProminent)
            }
        case .loaded(let value, _):
            content(value)
        }
    }
}

/// FI | EN, as on the web: switches the app's language at once and keeps it for the next launch.
struct LanguageSwitch: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Picker("Language", selection: Binding(get: { model.language }, set: { model.setLanguage($0) })) {
            ForEach(Lang.allCases, id: \.self) { Text(verbatim: $0.rawValue.uppercased()).tag($0) }
        }
        .pickerStyle(.segmented)
        .fixedSize()
    }
}

/// FI | EN at the top right of a screen.
struct LanguageToolbarItem: ToolbarContent {
    var body: some ToolbarContent {
        if #available(iOS 26, *) {
            // The segmented control draws its own capsule; the bar's glass behind it would draw a second one.
            ToolbarItem(placement: .topBarTrailing) { LanguageSwitch() }.sharedBackgroundVisibility(.hidden)
        } else {
            ToolbarItem(placement: .topBarTrailing) { LanguageSwitch() }
        }
    }
}
