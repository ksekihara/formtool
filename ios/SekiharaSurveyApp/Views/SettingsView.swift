import SwiftUI
import PhotosUI
import UIKit

struct SettingsView: View {
    @EnvironmentObject private var appState: AppState

    @State private var draftServerURL = ""
    @State private var displayName = ""
    @State private var isSavingProfile = false

    @State private var sealSettings: DocumentSealSettingsView?
    @State private var issuerName = ""
    @State private var issuerAddress = ""
    @State private var issuerPhone = ""
    @State private var issuerRegNumber = ""
    @State private var sealPosition: SealPosition = .bottomRight
    @State private var sealImageDataUrl: String?
    @State private var signatureImageDataUrl: String?
    @State private var pickedSealItem: PhotosPickerItem?
    @State private var showSigPad = false
    @State private var isSavingSeal = false

    @State private var toastMessage: String?

    var body: some View {
        NavigationStack {
            Form {
                Section("アカウント") {
                    if let email = appState.authStatus?.userEmail {
                        LabeledContent("メール", value: email)
                    }
                    if let role = appState.authStatus?.userRole {
                        LabeledContent("権限", value: role.displayLabel)
                    }
                    HStack {
                        TextField("表示名", text: $displayName)
                        Button("保存") {
                            Task { await saveProfile() }
                        }
                        .disabled(isSavingProfile || displayName.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                }

                Section("電子印鑑・署名・発行者情報") {
                    TextField("発行者名（会社名・氏名）", text: $issuerName)
                    TextField("住所", text: $issuerAddress)
                    TextField("電話番号", text: $issuerPhone)
                    TextField("登録番号", text: $issuerRegNumber)

                    Picker("印鑑の既定位置", selection: $sealPosition) {
                        ForEach(SealPosition.allCases) { pos in
                            Text(pos.displayLabel).tag(pos)
                        }
                    }

                    VStack(alignment: .leading, spacing: 8) {
                        Text("電子印鑑画像")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(AppTheme.textSecondary)
                        HStack(spacing: 12) {
                            if let img = UIImage.fromDataURL(sealImageDataUrl) {
                                Image(uiImage: img)
                                    .resizable()
                                    .scaledToFit()
                                    .frame(width: 56, height: 56)
                                    .padding(4)
                                    .background(Color.white)
                                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(AppTheme.border))
                            } else {
                                Text("未登録")
                                    .font(.caption)
                                    .foregroundStyle(AppTheme.textMuted)
                            }
                            PhotosPicker(selection: $pickedSealItem, matching: .images) {
                                Text("印鑑画像を選択")
                                    .font(.caption.weight(.semibold))
                            }
                            if sealImageDataUrl != nil {
                                Button("削除", role: .destructive) {
                                    sealImageDataUrl = nil
                                }
                                .font(.caption)
                            }
                        }
                    }
                    .padding(.vertical, 4)

                    VStack(alignment: .leading, spacing: 8) {
                        Text("発行者サイン")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(AppTheme.textSecondary)
                        HStack(spacing: 12) {
                            if let img = UIImage.fromDataURL(signatureImageDataUrl) {
                                Image(uiImage: img)
                                    .resizable()
                                    .scaledToFit()
                                    .frame(height: 44)
                                    .padding(4)
                                    .background(Color.white)
                                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(AppTheme.border))
                            } else {
                                Text("未登録")
                                    .font(.caption)
                                    .foregroundStyle(AppTheme.textMuted)
                            }
                            Button("サインを作成") {
                                showSigPad = true
                            }
                            .font(.caption.weight(.semibold))
                            if signatureImageDataUrl != nil {
                                Button("削除", role: .destructive) {
                                    signatureImageDataUrl = nil
                                }
                                .font(.caption)
                            }
                        }
                    }
                    .padding(.vertical, 4)

                    Button {
                        Task { await saveSeal() }
                    } label: {
                        HStack {
                            if isSavingSeal { ProgressView() }
                            Text("電子印鑑・発行者情報を保存")
                        }
                    }
                    .disabled(isSavingSeal)
                }

                Section("接続先サーバー") {
                    TextField("https://...", text: $draftServerURL)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button("URLを適用して再接続") {
                        Task {
                            await appState.updateServerURL(draftServerURL)
                            await loadSeal()
                            showToast("サーバー接続を更新しました")
                        }
                    }
                    Button("デフォルトURLに戻す") {
                        draftServerURL = AppTheme.defaultServerURL
                    }
                }

                Section {
                    Button("ログアウト", role: .destructive) {
                        Task { await appState.logout() }
                    }
                }
            }
            .navigationTitle("設定")
            .navigationBarTitleDisplayMode(.inline)
            .onAppear {
                draftServerURL = appState.serverBaseURL
                displayName = appState.authStatus?.displayName ?? ""
            }
            .task {
                await loadSeal()
            }
            .onChange(of: pickedSealItem) { _, item in
                guard let item else { return }
                Task {
                    if let data = try? await item.loadTransferable(type: Data.self),
                       let img = UIImage(data: data),
                       let dataUrl = img.toPNGDataURL() {
                        sealImageDataUrl = dataUrl
                    }
                }
            }
            .sheet(isPresented: $showSigPad) {
                SignaturePadSheet(title: "発行者サイン登録", allowedMode: .both) { res in
                    signatureImageDataUrl = res.imageDataUrl
                }
            }
            .overlay(alignment: .bottom) {
                if let toastMessage {
                    Text(toastMessage)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .background(Color.black.opacity(0.82))
                        .clipShape(Capsule())
                        .padding(.bottom, 16)
                }
            }
        }
    }

    private func loadSeal() async {
        guard appState.isAuthenticated else { return }
        do {
            let s = try await appState.apiClient.getSealSettings()
            sealSettings = s
            issuerName = s.issuer.name
            issuerAddress = s.issuer.address
            issuerPhone = s.issuer.phone ?? ""
            issuerRegNumber = s.issuer.registrationNumber ?? ""
            sealPosition = s.sealPosition
            sealImageDataUrl = s.sealImageDataUrl
            signatureImageDataUrl = s.signatureImageDataUrl
        } catch {
            // Keep screen interactive even if seal endpoint isn't configured yet
        }
    }

    private func saveProfile() async {
        isSavingProfile = true
        do {
            _ = try await appState.apiClient.updateProfile(displayName: displayName.trimmingCharacters(in: .whitespaces))
            await appState.refreshAuth()
            showToast("プロフィールを保存しました")
        } catch {
            showToast(error.localizedDescription)
        }
        isSavingProfile = false
    }

    private func saveSeal() async {
        isSavingSeal = true
        do {
            let payload = DocumentSealUpdatePayload(
                sealImageDataUrl: sealImageDataUrl,
                clearSealImage: sealImageDataUrl == nil && sealSettings?.sealImageDataUrl != nil,
                signatureImageDataUrl: signatureImageDataUrl,
                clearSignatureImage: signatureImageDataUrl == nil && sealSettings?.signatureImageDataUrl != nil,
                sealPosition: sealPosition,
                issuer: ReceiptIssuerInfo(
                    name: issuerName,
                    address: issuerAddress,
                    phone: issuerPhone.isEmpty ? nil : issuerPhone,
                    registrationNumber: issuerRegNumber.isEmpty ? nil : issuerRegNumber,
                    sealImageDataUrl: sealImageDataUrl,
                    signatureImageDataUrl: signatureImageDataUrl,
                    sealPosition: sealPosition
                )
            )
            let updated = try await appState.apiClient.saveSealSettings(payload)
            sealSettings = updated
            showToast("電子印鑑・発行者情報を保存しました")
        } catch {
            showToast(error.localizedDescription)
        }
        isSavingSeal = false
    }

    private func showToast(_ text: String) {
        toastMessage = text
        Task {
            try? await Task.sleep(nanoseconds: 2_300_000_000)
            if toastMessage == text { toastMessage = nil }
        }
    }
}
