import SwiftUI
import PhotosUI
import Vision
import PDFKit
import UniformTypeIdentifiers
import UIKit

struct QrVerifyView: View {
    @EnvironmentObject private var appState: AppState

    @State private var codeInput = ""
    @State private var isVerifying = false
    @State private var errorMessage: String?
    @State private var result: QrVerificationResult?
    @State private var history: [String] = []

    @State private var showScanner = false
    @State private var selectedPhoto: PhotosPickerItem?
    @State private var showPdfImporter = false
    @State private var previewItem: PreviewFileItem?
    @State private var isOpeningDoc = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    // Input & scan controls
                    VStack(alignment: .leading, spacing: 12) {
                        Text("QRコード照合・真贋確認")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(AppTheme.textPrimary)

                        Text("領収書・署名済みPDF・集計レポートのQRコードを読み取るか、IDを直接入力して照合します。")
                            .font(.caption)
                            .foregroundStyle(AppTheme.textSecondary)

                        HStack(spacing: 8) {
                            TextField("コード / 領収書番号 / IDを入力", text: $codeInput)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .padding(10)
                                .background(AppTheme.background)
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                .submitLabel(.search)
                                .onSubmit {
                                    Task { await verify(codeInput) }
                                }

                            Button {
                                Task { await verify(codeInput) }
                            } label: {
                                Text("照合")
                            }
                            .buttonStyle(PrimaryButtonStyle(fullWidth: false))
                            .disabled(isVerifying || codeInput.trimmingCharacters(in: .whitespaces).isEmpty)
                        }

                        HStack(spacing: 8) {
                            Button {
                                showScanner = true
                            } label: {
                                Label("カメラ", systemImage: "camera.viewfinder")
                                    .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(PrimaryButtonStyle(fullWidth: true))

                            PhotosPicker(selection: $selectedPhoto, matching: .images) {
                                Label("画像", systemImage: "photo")
                                    .font(.subheadline.weight(.medium))
                                    .foregroundStyle(AppTheme.textPrimary)
                                    .padding(.vertical, 12)
                                    .frame(maxWidth: .infinity)
                                    .background(Color.white)
                                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(AppTheme.border, lineWidth: 1))
                            }

                            Button {
                                showPdfImporter = true
                            } label: {
                                Label("PDF", systemImage: "doc.viewfinder")
                                    .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(SecondaryButtonStyle(fullWidth: true))
                        }
                    }
                    .appCard()

                    if isVerifying {
                        HStack(spacing: 10) {
                            ProgressView()
                            Text("サーバーと照合中...")
                                .font(.subheadline)
                                .foregroundStyle(AppTheme.textSecondary)
                        }
                        .frame(maxWidth: .infinity)
                        .appCard()
                    }

                    if let errorMessage {
                        HStack(alignment: .top, spacing: 10) {
                            Image(systemName: "xmark.seal.fill")
                                .foregroundStyle(AppTheme.danger)
                            Text(errorMessage)
                                .font(.subheadline)
                                .foregroundStyle(AppTheme.danger)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(14)
                        .background(AppTheme.dangerSoft)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }

                    if let result {
                        verifiedResultCard(result)
                    }

                    if !history.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("最近の照合履歴")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(AppTheme.textMuted)
                            ForEach(history, id: \.self) { code in
                                Button {
                                    codeInput = code
                                    Task { await verify(code) }
                                } label: {
                                    HStack {
                                        Image(systemName: "clock")
                                            .font(.caption)
                                            .foregroundStyle(AppTheme.textMuted)
                                        Text(code)
                                            .font(.caption.monospaced())
                                            .foregroundStyle(AppTheme.textPrimary)
                                            .lineLimit(1)
                                            .truncationMode(.middle)
                                        Spacer()
                                        Image(systemName: "chevron.right")
                                            .font(.caption2)
                                            .foregroundStyle(AppTheme.textMuted)
                                    }
                                    .padding(.vertical, 6)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .appCard(padding: 14)
                    }
                }
                .padding(16)
            }
            .background(AppTheme.background)
            .navigationTitle("QR照合")
            .navigationBarTitleDisplayMode(.inline)
            .sheet(isPresented: $showScanner) {
                QrScannerSheet { detected in
                    codeInput = detected
                    Task { await verify(detected) }
                }
            }
            .sheet(item: $previewItem) { item in
                DocumentPreviewSheet(item: item)
            }
            .fileImporter(isPresented: $showPdfImporter, allowedContentTypes: [.pdf]) { res in
                if case .success(let url) = res {
                    Task { await scanPdfFile(url) }
                }
            }
            .onChange(of: selectedPhoto) { _, item in
                guard let item else { return }
                Task { await scanPhotoItem(item) }
            }
            .overlay {
                if isOpeningDoc {
                    ZStack {
                        Color.black.opacity(0.25).ignoresSafeArea()
                        ProgressView("書類を取得中...")
                            .padding(22)
                            .background(.regularMaterial)
                            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func verifiedResultCard(_ res: QrVerificationResult) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Image(systemName: "checkmark.seal.fill")
                    .font(.title2)
                    .foregroundStyle(AppTheme.success)
                VStack(alignment: .leading, spacing: 2) {
                    Text("正規データとして照合成功")
                        .font(.subheadline.weight(.bold))
                        .foregroundStyle(AppTheme.success)
                    Text("照合方法: \(res.matchedByLabel) / \(res.matchedCode)")
                        .font(.caption.monospaced())
                        .foregroundStyle(AppTheme.textSecondary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(AppTheme.successSoft)
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))

            switch res {
            case .response(_, _, let survey, let record):
                VStack(alignment: .leading, spacing: 4) {
                    Text(survey.title)
                        .font(.headline)
                        .foregroundStyle(AppTheme.textPrimary)
                    Text("回答記録（\(AppTheme.formatDateTime(record.submittedAt))）")
                        .font(.caption)
                        .foregroundStyle(AppTheme.textMuted)
                }

                ResponseDetailCard(
                    survey: survey,
                    record: record,
                    onPreviewSignedPdf: { doc in
                        Task {
                            await openDocument(
                                path: appState.apiClient.adminSignedPdfPath(
                                    surveyId: survey.id,
                                    responseId: record.id,
                                    fileId: doc.fileId
                                ),
                                fileName: "signed-\(doc.fileName)"
                            )
                        }
                    },
                    onPreviewAttachment: { file in
                        guard let url = file.fileUrl else { return }
                        Task { await openDocument(path: url, fileName: file.name) }
                    }
                )

            case .report(_, _, let analytics):
                VStack(alignment: .leading, spacing: 8) {
                    Text(analytics.survey.title)
                        .font(.headline)
                    Text("集計レポート / 総回答数: \(analytics.totalResponses)件")
                        .font(.subheadline)
                        .foregroundStyle(AppTheme.textSecondary)

                    NavigationLink {
                        SurveyResultsView(surveyId: analytics.survey.id, initialTitle: analytics.survey.title)
                    } label: {
                        HStack {
                            Image(systemName: "chart.bar.xaxis")
                            Text("集計レポートを開く")
                        }
                        .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(PrimaryButtonStyle())
                }

            case .document(_, _, let survey, let doc, let response):
                VStack(alignment: .leading, spacing: 8) {
                    Text(doc.fileName)
                        .font(.headline)
                        .lineLimit(2)
                    Text("フォーム: \(survey.title)")
                        .font(.caption)
                        .foregroundStyle(AppTheme.textSecondary)
                    Text("\(doc.kind == "reference" ? "参照資料" : "提出添付") ・ \(AppTheme.formatFileSize(doc.fileSize))")
                        .font(.caption)
                        .foregroundStyle(AppTheme.textMuted)

                    Button {
                        Task {
                            await openDocument(path: doc.fileUrl, fileName: doc.fileName)
                        }
                    } label: {
                        Label("書類を表示・共有", systemImage: "doc.richtext")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(PrimaryButtonStyle())

                    if let response {
                        ResponseDetailCard(
                            survey: survey,
                            record: response,
                            onPreviewSignedPdf: { signed in
                                Task {
                                    await openDocument(
                                        path: appState.apiClient.adminSignedPdfPath(
                                            surveyId: survey.id,
                                            responseId: response.id,
                                            fileId: signed.fileId
                                        ),
                                        fileName: "signed-\(signed.fileName)"
                                    )
                                }
                            }
                        )
                    }
                }
            }
        }
        .appCard(padding: 14)
    }

    private func verify(_ rawCode: String) async {
        let code = rawCode.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !code.isEmpty else { return }

        isVerifying = true
        errorMessage = nil
        do {
            let res = try await appState.apiClient.verifyQrCode(code)
            result = res
            history.removeAll { $0 == code }
            history.insert(code, at: 0)
            if history.count > 10 { history = Array(history.prefix(10)) }
        } catch {
            result = nil
            errorMessage = error.localizedDescription
        }
        isVerifying = false
    }

    private func openDocument(path: String, fileName: String) async {
        isOpeningDoc = true
        do {
            let url = try await appState.apiClient.downloadToTempFile(path: path, suggestedFileName: fileName)
            previewItem = PreviewFileItem(url: url, title: fileName)
        } catch {
            errorMessage = error.localizedDescription
        }
        isOpeningDoc = false
    }

    private func scanPhotoItem(_ item: PhotosPickerItem) async {
        guard let data = try? await item.loadTransferable(type: Data.self),
              let image = UIImage(data: data),
              let cgImage = image.cgImage else {
            errorMessage = "画像の読み込みに失敗しました。"
            return
        }
        if let code = detectQr(in: cgImage) {
            codeInput = code
            await verify(code)
        } else {
            errorMessage = "画像内にQRコードが見つかりませんでした。"
        }
    }

    private func scanPdfFile(_ url: URL) async {
        let secured = url.startAccessingSecurityScopedResource()
        defer { if secured { url.stopAccessingSecurityScopedResource() } }

        guard let doc = PDFDocument(url: url) else {
            errorMessage = "PDFファイルを開けませんでした。"
            return
        }
        for pageIndex in 0..<doc.pageCount {
            guard let page = doc.page(at: pageIndex) else { continue }
            let thumb = page.thumbnail(of: CGSize(width: 1400, height: 1980), for: .mediaBox)
            if let cgImage = thumb.cgImage, let code = detectQr(in: cgImage) {
                codeInput = code
                await verify(code)
                return
            }
        }
        errorMessage = "PDF内にQRコードが見つかりませんでした。"
    }

    private func detectQr(in cgImage: CGImage) -> String? {
        let request = VNDetectBarcodesRequest()
        request.symbologies = [.qr]
        let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        try? handler.perform([request])
        return request.results?.first?.payloadStringValue
    }
}
