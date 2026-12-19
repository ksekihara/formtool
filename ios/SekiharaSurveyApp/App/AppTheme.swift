import SwiftUI
import UIKit

enum AppTheme {
    static let appDisplayName = "関原賢樹　集計システム"
    static let defaultServerURL = "https://ais-pre-lh7twbzljjxpjkazipgfzb-121454634921.asia-northeast1.run.app"

    // Brand colors matching the web app (#005aa0, #f2f5f8)
    static let primary = Color(red: 0 / 255, green: 90 / 255, blue: 160 / 255)
    static let primaryDark = Color(red: 0 / 255, green: 72 / 255, blue: 128 / 255)
    static let primarySoft = Color(red: 230 / 255, green: 240 / 255, blue: 250 / 255)
    static let background = Color(red: 242 / 255, green: 245 / 255, blue: 248 / 255)
    static let surface = Color.white
    static let border = Color(red: 226 / 255, green: 232 / 255, blue: 240 / 255)
    static let textPrimary = Color(red: 15 / 255, green: 23 / 255, blue: 42 / 255)
    static let textSecondary = Color(red: 71 / 255, green: 85 / 255, blue: 105 / 255)
    static let textMuted = Color(red: 100 / 255, green: 116 / 255, blue: 139 / 255)

    static let success = Color(red: 5 / 255, green: 150 / 255, blue: 105 / 255)
    static let successSoft = Color(red: 236 / 255, green: 253 / 255, blue: 245 / 255)
    static let warning = Color(red: 217 / 255, green: 119 / 255, blue: 6 / 255)
    static let warningSoft = Color(red: 255 / 255, green: 251 / 255, blue: 235 / 255)
    static let danger = Color(red: 220 / 255, green: 38 / 255, blue: 38 / 255)
    static let dangerSoft = Color(red: 254 / 255, green: 242 / 255, blue: 242 / 255)

    static func formatDateTime(_ isoString: String?) -> String {
        guard let isoString, !isoString.isEmpty else { return "-" }
        guard let date = parseISO8601(isoString) else { return isoString }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "ja_JP")
        formatter.dateFormat = "yyyy/MM/dd HH:mm"
        return formatter.string(from: date)
    }

    static func formatShortDate(_ isoString: String?) -> String {
        guard let isoString, !isoString.isEmpty else { return "-" }
        guard let date = parseISO8601(isoString) else { return isoString }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "ja_JP")
        formatter.dateFormat = "M/d"
        return formatter.string(from: date)
    }

    static func parseISO8601(_ value: String) -> Date? {
        let withFractional = ISO8601DateFormatter()
        withFractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = withFractional.date(from: value) {
            return d
        }
        let standard = ISO8601DateFormatter()
        standard.formatOptions = [.withInternetDateTime]
        if let d = standard.date(from: value) {
            return d
        }
        let fallback = DateFormatter()
        fallback.locale = Locale(identifier: "en_US_POSIX")
        fallback.dateFormat = "yyyy-MM-dd"
        return fallback.date(from: value)
    }

    static func formatFileSize(_ bytes: Int) -> String {
        if bytes < 1024 {
            return "\(bytes) B"
        }
        let kb = Double(bytes) / 1024.0
        if kb < 1024 {
            return String(format: "%.1f KB", kb)
        }
        let mb = kb / 1024.0
        return String(format: "%.1f MB", mb)
    }

    static func formatCurrency(_ amount: Int, currency: SupportedCurrency) -> String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        switch currency {
        case .jpy:
            formatter.locale = Locale(identifier: "ja_JP")
            formatter.currencyCode = "JPY"
            formatter.maximumFractionDigits = 0
            return formatter.string(from: NSNumber(value: amount)) ?? "¥\(amount)"
        case .usd:
            formatter.locale = Locale(identifier: "en_US")
            formatter.currencyCode = "USD"
            formatter.maximumFractionDigits = 2
            return formatter.string(from: NSNumber(value: Double(amount) / 100.0)) ?? "$\(amount)"
        }
    }

    static func extractSurveySlug(from input: String) -> String {
        let trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "" }

        if let url = URL(string: trimmed), let components = URLComponents(url: url, resolvingAgainstBaseURL: false) {
            let parts = components.path.split(separator: "/").map(String.init)
            if let sIndex = parts.firstIndex(of: "s"), sIndex + 1 < parts.count {
                return parts[sIndex + 1]
            }
            if let last = parts.last, !last.isEmpty {
                return last
            }
        }

        if let range = trimmed.range(of: "/s/") {
            let after = String(trimmed[range.upperBound...])
            return after.split(whereSeparator: { $0 == "/" || $0 == "?" || $0 == "#" }).first.map(String.init) ?? trimmed
        }

        return trimmed
    }

    static func sanitizeServerURL(_ raw: String) -> String {
        var trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        while trimmed.hasSuffix("/") {
            trimmed.removeLast()
        }
        if !trimmed.isEmpty && !trimmed.hasPrefix("http://") && !trimmed.hasPrefix("https://") {
            trimmed = "https://" + trimmed
        }
        return trimmed
    }
}

struct CardModifier: ViewModifier {
    var padding: CGFloat = 16

    func body(content: Content) -> some View {
        content
            .padding(padding)
            .background(AppTheme.surface)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .stroke(AppTheme.border, lineWidth: 1)
            )
    }
}

struct PrimaryButtonStyle: ButtonStyle {
    var fullWidth: Bool = true
    var isDestructive: Bool = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.white)
            .padding(.vertical, 12)
            .padding(.horizontal, 18)
            .frame(maxWidth: fullWidth ? .infinity : nil)
            .background(
                (isDestructive ? AppTheme.danger : AppTheme.primary)
                    .opacity(configuration.isPressed ? 0.85 : 1.0)
            )
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }
}

struct SecondaryButtonStyle: ButtonStyle {
    var fullWidth: Bool = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.medium))
            .foregroundStyle(AppTheme.textPrimary)
            .padding(.vertical, 10)
            .padding(.horizontal, 14)
            .frame(maxWidth: fullWidth ? .infinity : nil)
            .background(Color.white.opacity(configuration.isPressed ? 0.7 : 1.0))
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .stroke(AppTheme.border, lineWidth: 1)
            )
    }
}

extension View {
    func appCard(padding: CGFloat = 16) -> some View {
        modifier(CardModifier(padding: padding))
    }
}

extension UIImage {
    static func fromDataURL(_ dataURL: String?) -> UIImage? {
        guard let dataURL, !dataURL.isEmpty else { return nil }
        guard let commaIndex = dataURL.firstIndex(of: ",") else { return nil }
        let base64Part = String(dataURL[dataURL.index(after: commaIndex)...])
        guard let data = Data(base64Encoded: base64Part, options: .ignoreUnknownCharacters) else {
            return nil
        }
        return UIImage(data: data)
    }

    func toPNGDataURL() -> String? {
        guard let pngData = self.pngData() else { return nil }
        return "data:image/png;base64,\(pngData.base64EncodedString())"
    }
}
