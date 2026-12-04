import Foundation
import Observation
import Security

/// Who is signed in and which organization they act for. Everything else loads per screen.
@MainActor
@Observable
final class AppModel {
    enum Phase: Equatable { case starting, signedOut, signedIn }

    private(set) var phase: Phase = .starting
    private(set) var me: Me?
    private(set) var activeOrganizationId: String?
    /// Shown on the sign-in screen, for example after the token expired.
    var notice: String?
    /// True when /me came from the offline cache.
    private(set) var offlineSince: Date?

    private var token: String?
    private let keychain = TokenStore()
    private let defaults = UserDefaults.standard
    private static let orgKey = "activeOrganizationId"
    var loader: HTTPLoader = URLSessionLoader()

    /// The app's language. FI | EN changes it at once and for the next launch.
    private(set) var language: Lang = Format.language

    func setLanguage(_ lang: Lang) {
        guard lang != language else { return }
        lang.save()
        Format.language = lang
        language = lang
    }

    var active: Membership? { me?.memberships.first { $0.organization.id == activeOrganizationId } }

    /// A client for the person and organization as they are now.
    var client: APIClient {
        APIClient(token: token, organizationId: activeOrganizationId, loader: loader, cache: .shared)
    }

    /// On launch: carry on with a saved sign-in, or show the sign-in screen.
    func restore() async {
        guard let saved = keychain.read() else { phase = .signedOut; return }
        token = saved
        activeOrganizationId = defaults.string(forKey: Self.orgKey)
        do {
            try await loadMe(preferred: activeOrganizationId)
        } catch let error as APIError {
            if error.status == 401 {
                signOut(notice: String(localized: "Your sign-in has expired. Pick a person again.", bundle: .app))
            } else {
                signOut(notice: error.message)
            }
        } catch {
            signOut()
        }
    }

    func signIn(as user: DevUser) async throws {
        let base = APIClient(loader: loader)
        let newToken = try await base.devToken(userId: user.userId)
        // Switching user while signed in: if the new person fails, the current one carries on.
        let previous = token
        token = newToken
        do {
            try await loadMe(preferred: user.organizationId)
        } catch {
            token = previous
            throw error
        }
        ResponseCache.shared.clear()
        keychain.save(newToken)
        notice = nil
    }

    private func loadMe(preferred: String?) async throws {
        let fetched = try await APIClient(token: token, loader: loader, cache: .shared).me()
        let me = fetched.value
        guard !me.memberships.isEmpty else {
            throw APIError(status: 403, code: "forbidden",
                           message: String(localized: "You do not belong to any organization yet. Ask an admin of your organization to add you.", bundle: .app))
        }
        self.me = me
        offlineSince = fetched.cachedAt
        let id = me.memberships.contains { $0.organization.id == preferred } ? preferred : me.memberships.first?.organization.id
        activeOrganizationId = id
        defaults.set(id, forKey: Self.orgKey)
        phase = .signedIn
    }

    func switchTo(_ organizationId: String) {
        guard me?.memberships.contains(where: { $0.organization.id == organizationId }) == true else { return }
        activeOrganizationId = organizationId
        defaults.set(organizationId, forKey: Self.orgKey)
    }

    func signOut(notice: String? = nil) {
        keychain.delete()
        ResponseCache.shared.clear()
        defaults.removeObject(forKey: Self.orgKey)
        token = nil
        me = nil
        activeOrganizationId = nil
        offlineSince = nil
        self.notice = notice
        phase = .signedOut
    }

    /// Every screen passes its errors here first: an expired sign-in ends the session wherever it shows up.
    /// Returns true when the error was handled (the screen then shows nothing).
    func handle(_ error: APIError) -> Bool {
        guard error.status == 401 else { return false }
        signOut(notice: String(localized: "Your sign-in has expired. Pick a person again.", bundle: .app))
        return true
    }
}

/// The sign-in token in the Keychain, readable only while the phone is unlocked.
struct TokenStore {
    private let base: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "dev.yhteispeli.app",
        kSecAttrAccount as String: "token",
    ]

    func save(_ token: String) {
        delete()
        var item = base
        item[kSecValueData as String] = Data(token.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }

    func read() -> String? {
        var query = base
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    func delete() { SecItemDelete(base as CFDictionary) }
}
