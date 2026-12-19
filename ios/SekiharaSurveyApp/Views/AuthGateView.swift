import SwiftUI

struct AuthGateView: View {
    @EnvironmentObject private var appState: AppState

    @State private var email: String = ""
    @State private var displayName: String = ""
    @State private var password: String = ""
    @State private var isSubmitting: Bool = false
    @State private var errorMessage: String?

    @State private var showServerConfig: Bool = false
    @State private var draftServerURL: String = ""

    private var isSetupMode: Bool {
        appState.authStatus?.configured == false || appState.authStatus?.authMode == .unclaimed
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 20) {
                    VStack(spacing: 10) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 18, style: .continuous)
                                .fill(AppTheme.primary)
                                .frame(width: 68, height: 68)
                            Image(systemName: "doc.text.magnifyingglass")
                                .font(.system(size: 30, weight: .semibold))
                                .foregroundStyle(.white)
                        }
                        .padding(.top, 18)

                        Text(AppTheme.appDisplayName)
                            .font(.title2.bold())
                            .foregroundStyle(AppTheme.textPrimary)
                            .multilineTextAlignment(.center)

                        Text(isSetupMode ? "初回管理者アカウントを設定してください" : "管理者アカウントでログイン")
                            .font(.subheadline)
                            .foregroundStyle(AppTheme.textSecondary)
                    }

                    VStack(alignment: .leading, spacing: 14) {
                        if isSetupMode {
                            VStack(alignment: .leading, spacing: 6) {
                                Text("表示名（任意）")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(AppTheme.textSecondary)
                                TextField("例: 関原 賢樹", text: $displayName)
                                    .textInputAutocapitalization(.words)
                                    .padding(12)
                                    .background(AppTheme.background)
                                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                            }
                        }

                        VStack(alignment: .leading, spacing: 6) {
                            Text("メールアドレス")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(AppTheme.textSecondary)
                            TextField("name@example.jp", text: $email)
                                .keyboardType(.emailAddress)
                                .textContentType(.username)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .padding(12)
                                .background(AppTheme.background)
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }

                        VStack(alignment: .leading, spacing: 6) {
                            Text("パスワード")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(AppTheme.textSecondary)
                            SecureField(isSetupMode ? "8文字以上で設定" : "パスワードを入力", text: $password)
                                .textContentType(isSetupMode ? .newPassword : .password)
                                .padding(12)
                                .background(AppTheme.background)
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }

                        if let err = errorMessage ?? appState.authError {
                            HStack(alignment: .top, spacing: 8) {
                                Image(systemName: "exclamationmark.triangle.fill")
                                    .foregroundStyle(AppTheme.danger)
                                Text(err)
                                    .font(.caption)
                                    .foregroundStyle(AppTheme.danger)
                            }
                            .padding(10)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(AppTheme.dangerSoft)
                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        }

                        Button {
                            Task { await submit() }
                        } label: {
                            HStack {
                                if isSubmitting {
                                    ProgressView()
                                        .tint(.white)
                                }
                                Text(isSetupMode ? "管理者アカウントを作成" : "ログイン")
                            }
                        }
                        .buttonStyle(PrimaryButtonStyle())
                        .disabled(isSubmitting || email.trimmingCharacters(in: .whitespaces).isEmpty || password.isEmpty)
                    }
                    .appCard(padding: 18)

                    VStack(spacing: 10) {
                        Button {
                            appState.showPublicSurveyFromGate = true
                        } label: {
                            HStack {
                                Image(systemName: "square.and.pencil")
                                Text("ログインせずに回答フォームを開く")
                            }
                        }
                        .buttonStyle(SecondaryButtonStyle(fullWidth: true))

                        Button {
                            draftServerURL = appState.serverBaseURL
                            showServerConfig = true
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "server.rack")
                                Text("接続先サーバー設定")
                            }
                            .font(.caption.weight(.medium))
                            .foregroundStyle(AppTheme.textMuted)
                        }
                        .padding(.top, 4)

                        Text(appState.serverBaseURL)
                            .font(.caption2)
                            .foregroundStyle(AppTheme.textMuted)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 32)
            }
            .background(AppTheme.background.ignoresSafeArea())
            .onAppear {
                if email.isEmpty, let initial = appState.authStatus?.initialEmail, !initial.isEmpty {
                    email = initial
                }
            }
            .sheet(isPresented: $showServerConfig) {
                NavigationStack {
                    Form {
                        Section("バックエンドURL") {
                            TextField("https://...", text: $draftServerURL)
                                .keyboardType(.URL)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                        }
                        Section {
                            Button("デフォルトURLに戻す") {
                                draftServerURL = AppTheme.defaultServerURL
                            }
                        } footer: {
                            Text("Web版と同じサーバーURLを指定してください。")
                        }
                    }
                    .navigationTitle("接続先サーバー")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .topBarLeading) {
                            Button("キャンセル") { showServerConfig = false }
                        }
                        ToolbarItem(placement: .topBarTrailing) {
                            Button("保存") {
                                let target = draftServerURL
                                showServerConfig = false
                                Task { await appState.updateServerURL(target) }
                            }
                            .fontWeight(.semibold)
                        }
                    }
                }
                .presentationDetents([.medium])
            }
            .sheet(isPresented: $appState.showPublicSurveyFromGate) {
                NavigationStack {
                    RespondentSurveyView(isPresentedModally: true)
                }
            }
        }
    }

    private func submit() async {
        isSubmitting = true
        errorMessage = nil
        do {
            if isSetupMode {
                try await appState.setupAdmin(email: email, displayName: displayName, password: password)
            } else {
                try await appState.login(email: email, password: password)
            }
            password = ""
        } catch {
            errorMessage = error.localizedDescription
        }
        isSubmitting = false
    }
}
