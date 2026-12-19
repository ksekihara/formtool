import SwiftUI

@main
struct SekiharaSurveyApp: App {
    @StateObject private var appState = AppState()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(appState)
                .tint(AppTheme.primary)
                .task {
                    await appState.refreshAuth()
                }
                .onOpenURL { url in
                    appState.handleIncomingURL(url)
                }
        }
    }
}

struct RootView: View {
    @EnvironmentObject private var appState: AppState

    var body: some View {
        Group {
            if appState.isCheckingAuth && appState.authStatus == nil {
                VStack(spacing: 16) {
                    Image(systemName: "doc.text.magnifyingglass")
                        .font(.system(size: 44, weight: .semibold))
                        .foregroundStyle(AppTheme.primary)
                    Text(AppTheme.appDisplayName)
                        .font(.title3.bold())
                        .foregroundStyle(AppTheme.textPrimary)
                    ProgressView()
                        .padding(.top, 4)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(AppTheme.background.ignoresSafeArea())
            } else if appState.isAuthenticated {
                MainTabView()
            } else {
                AuthGateView()
            }
        }
    }
}

struct MainTabView: View {
    @EnvironmentObject private var appState: AppState

    var body: some View {
        TabView(selection: $appState.selectedTab) {
            SurveyListView()
                .tabItem {
                    Label("一覧", systemImage: "list.bullet.rectangle.portrait")
                }
                .tag(AppState.AppTab.surveys)

            QrVerifyView()
                .tabItem {
                    Label("QR照合", systemImage: "qrcode.viewfinder")
                }
                .tag(AppState.AppTab.qrVerify)

            RespondentSurveyView()
                .tabItem {
                    Label("回答", systemImage: "square.and.pencil")
                }
                .tag(AppState.AppTab.respond)

            SettingsView()
                .tabItem {
                    Label("設定", systemImage: "gearshape")
                }
                .tag(AppState.AppTab.settings)
        }
    }
}
