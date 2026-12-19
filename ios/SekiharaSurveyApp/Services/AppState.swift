import Foundation
import SwiftUI

@MainActor
final class AppState: ObservableObject {
    private static let serverURLDefaultsKey = "sekihara_server_base_url"

    @Published var serverBaseURL: String {
        didSet {
            let cleaned = AppTheme.sanitizeServerURL(serverBaseURL)
            if cleaned != serverBaseURL {
                serverBaseURL = cleaned
                return
            }
            UserDefaults.standard.set(cleaned, forKey: Self.serverURLDefaultsKey)
        }
    }

    @Published var token: String?
    @Published var authStatus: AuthStatus?
    @Published var isCheckingAuth: Bool = true
    @Published var authError: String?

    @Published var selectedTab: AppTab = .surveys
    @Published var pendingSurveySlug: String?
    @Published var showPublicSurveyFromGate: Bool = false

    enum AppTab: Hashable {
        case surveys
        case qrVerify
        case respond
        case settings
    }

    var apiClient: ApiClient {
        ApiClient(baseURL: serverBaseURL, token: token)
    }

    var isAuthenticated: Bool {
        authStatus?.authenticated == true
    }

    init() {
        let saved = UserDefaults.standard.string(forKey: Self.serverURLDefaultsKey)
        self.serverBaseURL = AppTheme.sanitizeServerURL(
            (saved?.isEmpty == false ? saved! : AppTheme.defaultServerURL)
        )
        self.token = KeychainStore.loadToken()
    }

    func refreshAuth() async {
        isCheckingAuth = true
        authError = nil
        do {
            let status = try await apiClient.getAuthStatus()
            authStatus = status
            if !status.authenticated && token != nil && status.authMode != .cfAccess {
                KeychainStore.deleteToken()
                token = nil
            }
        } catch {
            authStatus = nil
            authError = error.localizedDescription
        }
        isCheckingAuth = false
    }

    func login(email: String, password: String) async throws {
        authError = nil
        let res = try await apiClient.login(email: email.trimmingCharacters(in: .whitespacesAndNewlines), password: password)
        token = res.token
        KeychainStore.saveToken(res.token)
        await refreshAuth()
    }

    func setupAdmin(email: String, displayName: String, password: String) async throws {
        authError = nil
        let res = try await apiClient.setupAdmin(
            email: email.trimmingCharacters(in: .whitespacesAndNewlines),
            displayName: displayName,
            password: password
        )
        token = res.token
        KeychainStore.saveToken(res.token)
        await refreshAuth()
    }

    func logout() async {
        try? await apiClient.logout()
        KeychainStore.deleteToken()
        token = nil
        await refreshAuth()
    }

    func updateServerURL(_ newURL: String) async {
        let cleaned = AppTheme.sanitizeServerURL(newURL)
        guard !cleaned.isEmpty else { return }
        serverBaseURL = cleaned
        await refreshAuth()
    }

    func handleIncomingURL(_ url: URL) {
        let slug = AppTheme.extractSurveySlug(from: url.absoluteString)
        if url.path.contains("/s/") && !slug.isEmpty {
            pendingSurveySlug = slug
            if isAuthenticated {
                selectedTab = .respond
            } else {
                showPublicSurveyFromGate = true
            }
        }
    }
}
