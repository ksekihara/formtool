import SwiftUI
import Charts
import UIKit

struct SurveyResultsView: View {
    @EnvironmentObject private var appState: AppState

    let surveyId: String
    let initialTitle: String

    @State private var analytics: SurveyAnalyticsPayload?
    @State private var isLoading = false
    @State private var errorMessage: String?
    @State private var activeSection: ResultSection = .summary
    @State private var responseSearch = ""

    @State private var previewItem: PreviewFileItem?
    @State private var isDownloading = false
    @State private var actionMessage: String?
    @State private var responseToDelete: SurveyResponseRecord?

    enum ResultSection: String, CaseIterable, Identifiable {
        case summary = "集計グラフ"
        case responses = "個別回答"
        case files = "資料・出力"

        var id: String { rawValue }
    }

    var body: some View {
        VStack(spacing: 0) {
            Picker("表示", selection: $activeSection) {
                ForEach(ResultSection.allCases) { sec in
                    Text(sec.rawValue).tag(sec)
                }
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(AppTheme.background)

            if isLoading && analytics == nil {
                ProgressView("集計データを読み込み中...")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let errorMessage, analytics == nil {
                ContentUnavailableView {
                    Label("取得エラー", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(errorMessage)
                } actions: {
                    Button("再読み込み") {
                        Task { await loadAnalytics() }
                    }
                    .buttonStyle(PrimaryButtonStyle(fullWidth: false))
                }
            } else if let analytics {
                switch activeSection {
                case .summary:
                    summaryView(analytics)
                case .responses:
                    responsesListView(analytics)
                case .files:
                    exportsAndFilesView(analytics)
                }
            }
        }
        .background(AppTheme.background)
        .navigationTitle(analytics?.survey.title ?? initialTitle)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    Task { await loadAnalytics() }
                } label: {
                    Image(systemName: "arrow.clockwise")
                }
                .disabled(isLoading)
            }
        }
        .task {
            await loadAnalytics()
        }
        .sheet(item: $previewItem) { item in
            DocumentPreviewSheet(item: item)
        }
        .overlay {
            if isDownloading {
                ZStack {
                    Color.black.opacity(0.25).ignoresSafeArea()
                    VStack(spacing: 12) {
                        ProgressView()
                        Text("ファイルを準備中...")
                            .font(.subheadline.weight(.medium))
                    }
                    .padding(24)
                    .background(.regularMaterial)
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
            }
        }
        .overlay(alignment: .bottom) {
            if let actionMessage {
                Text(actionMessage)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    .background(Color.black.opacity(0.82))
                    .clipShape(Capsule())
                    .padding(.bottom, 16)
            }
        }
        .confirmationDialog(
            "この回答を削除しますか？",
            isPresented: Binding(
                get: { responseToDelete != nil },
                set: { if !$0 { responseToDelete = nil } }
            ),
            titleVisibility: .visible
        ) {
            Button("削除する", role: .destructive) {
                if let r = responseToDelete {
                    Task { await deleteResponse(r) }
                }
            }
            Button("キャンセル", role: .cancel) {}
        }
    }

    // MARK: - Summary Tab

    @ViewBuilder
    private func summaryView(_ data: SurveyAnalyticsPayload) -> some View {
        ScrollView {
            LazyVStack(spacing: 14) {
                HStack(spacing: 10) {
                    kpiCard(title: "総回答数", value: "\(data.totalResponses)件", icon: "tray.full.fill")
                    kpiCard(title: "最終回答", value: AppTheme.formatShortDate(data.lastSubmittedAt), icon: "clock.fill")
                }

                if !data.dailyTrend.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("日別回答推移")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(AppTheme.textPrimary)

                        Chart(data.dailyTrend) { point in
                            BarMark(
                                x: .value("日付", String(point.date.suffix(5))),
                                y: .value("件数", point.count)
                            )
                            .foregroundStyle(AppTheme.primary)
                            .cornerRadius(4)
                        }
                        .frame(height: 160)
                        .chartYAxis {
                            AxisMarks(position: .leading)
                        }
                    }
                    .appCard()
                }

                ForEach(data.questions) { q in
                    QuestionAnalyticsCard(question: q)
                }
            }
            .padding(16)
        }
        .refreshable {
            await loadAnalytics()
        }
    }

    private func kpiCard(title: String, value: String, icon: String) -> some View {
        HStack(spacing: 10) {
            Image(systemName: icon)
                .font(.title3)
                .foregroundStyle(AppTheme.primary)
                .frame(width: 36, height: 36)
                .background(AppTheme.primarySoft)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))

            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.caption)
                    .foregroundStyle(AppTheme.textMuted)
                Text(value)
                    .font(.headline)
                    .foregroundStyle(AppTheme.textPrimary)
            }
            Spacer()
        }
        .appCard(padding: 12)
    }

    // MARK: - Responses List Tab

    @ViewBuilder
    private func responsesListView(_ data: SurveyAnalyticsPayload) -> some View {
        let query = responseSearch.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let filtered = data.responses.filter { rec in
            if query.isEmpty { return true }
            if rec.id.lowercased().contains(query) { return true }
            if let receipt = rec.payment?.receiptNumber.lowercased(), receipt.contains(query) { return true }
            return rec.answers.values.contains { $0.displayText.lowercased().contains(query) }
        }

        VStack(spacing: 0) {
            HStack {
                Image(systemName: "magnifyingglass")
                    .foregroundStyle(AppTheme.textMuted)
                TextField("回答内容・領収書番号で絞り込み", text: $responseSearch)
                    .textInputAutocapitalization(.never)
                if !responseSearch.isEmpty {
                    Button {
                        responseSearch = ""
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .foregroundStyle(AppTheme.textMuted)
                    }
                }
            }
            .padding(10)
            .background(Color.white)
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(AppTheme.border, lineWidth: 1))
            .padding(.horizontal, 16)
            .padding(.vertical, 8)

            if filtered.isEmpty {
                ContentUnavailableView("回答がありません", systemImage: "tray")
            } else {
                List {
                    ForEach(filtered) { record in
                        ResponseDetailCard(
                            survey: data.survey,
                            record: record,
                            onPreviewSignedPdf: { doc in
                                Task {
                                    await openFile(
                                        path: appState.apiClient.adminSignedPdfPath(
                                            surveyId: data.survey.id,
                                            responseId: record.id,
                                            fileId: doc.fileId
                                        ),
                                        fileName: "signed-\(doc.fileName)"
                                    )
                                }
                            },
                            onPreviewAttachment: { file in
                                guard let url = file.fileUrl else { return }
                                Task { await openFile(path: url, fileName: file.name) }
                            },
                            onDelete: {
                                responseToDelete = record
                            }
                        )
                        .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16))
                        .listRowBackground(Color.clear)
                        .listRowSeparator(.hidden)
                    }
                }
                .listStyle(.plain)
                .refreshable {
                    await loadAnalytics()
                }
            }
        }
    }

    // MARK: - Exports & Reference Files Tab

    @ViewBuilder
    private func exportsAndFilesView(_ data: SurveyAnalyticsPayload) -> some View {
        ScrollView {
            VStack(spacing: 14) {
                VStack(alignment: .leading, spacing: 12) {
                    Text("集計データ出力")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(AppTheme.textPrimary)

                    Button {
                        Task {
                            await openFile(
                                path: appState.apiClient.csvExportPath(surveyId: data.survey.id),
                                fileName: "\(data.survey.slug)-responses.csv"
                            )
                        }
                    } label: {
                        HStack {
                            Image(systemName: "doc.plaintext")
                            Text("CSVをダウンロード・共有")
                            Spacer()
                            Image(systemName: "chevron.right")
                                .font(.caption)
                        }
                    }
                    .buttonStyle(SecondaryButtonStyle(fullWidth: true))

                    Button {
                        Task {
                            await openFile(
                                path: appState.apiClient.xlsxExportPath(surveyId: data.survey.id),
                                fileName: "\(data.survey.slug)-report.xlsx"
                            )
                        }
                    } label: {
                        HStack {
                            Image(systemName: "tablecells")
                            Text("Excel (.xlsx) をダウンロード・共有")
                            Spacer()
                            Image(systemName: "chevron.right")
                                .font(.caption)
                        }
                    }
                    .buttonStyle(SecondaryButtonStyle(fullWidth: true))
                }
                .appCard()

                if let refs = data.survey.referenceFiles, !refs.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("添付参照資料（契約書・PDF等）")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(AppTheme.textPrimary)

                        ForEach(refs) { ref in
                            HStack(spacing: 10) {
                                Image(systemName: ref.isPDF ? "doc.richtext.fill" : "doc.fill")
                                    .foregroundStyle(ref.isPDF ? AppTheme.danger : AppTheme.primary)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(ref.fileName)
                                        .font(.subheadline.weight(.medium))
                                        .lineLimit(1)
                                        .truncationMode(.middle)
                                    Text(AppTheme.formatFileSize(ref.fileSize))
                                        .font(.caption)
                                        .foregroundStyle(AppTheme.textMuted)
                                }
                                Spacer()
                                Button("表示") {
                                    Task {
                                        await openFile(
                                            path: appState.apiClient.adminReferenceFilePath(surveyId: data.survey.id, fileId: ref.id),
                                            fileName: ref.fileName
                                        )
                                    }
                                }
                                .buttonStyle(SecondaryButtonStyle())
                            }
                            .padding(.vertical, 4)
                        }
                    }
                    .appCard()
                }
            }
            .padding(16)
        }
    }

    // MARK: - Helpers

    private func loadAnalytics() async {
        isLoading = true
        errorMessage = nil
        do {
            analytics = try await appState.apiClient.getSurveyResponses(id: surveyId)
        } catch {
            errorMessage = error.localizedDescription
        }
        isLoading = false
    }

    private func openFile(path: String, fileName: String) async {
        isDownloading = true
        do {
            let url = try await appState.apiClient.downloadToTempFile(path: path, suggestedFileName: fileName)
            previewItem = PreviewFileItem(url: url, title: fileName)
        } catch {
            showToast(error.localizedDescription)
        }
        isDownloading = false
    }

    private func deleteResponse(_ record: SurveyResponseRecord) async {
        do {
            try await appState.apiClient.deleteSurveyResponse(surveyId: surveyId, responseId: record.id)
            await loadAnalytics()
            showToast("回答を削除しました")
        } catch {
            showToast(error.localizedDescription)
        }
    }

    private func showToast(_ text: String) {
        actionMessage = text
        Task {
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            if actionMessage == text { actionMessage = nil }
        }
    }
}

private struct QuestionAnalyticsCard: View {
    let question: QuestionAnalytics

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top) {
                Text(question.label)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(AppTheme.textPrimary)
                Spacer()
                Text("\(question.answeredCount)件")
                    .font(.caption)
                    .foregroundStyle(AppTheme.textMuted)
            }

            if let choices = question.choiceCounts, !choices.isEmpty {
                Chart(choices) { item in
                    BarMark(
                        x: .value("回答数", item.count),
                        y: .value("選択肢", item.label)
                    )
                    .foregroundStyle(AppTheme.primary)
                    .annotation(position: .trailing) {
                        Text("\(item.count) (\(Int(item.percentage.rounded()))%)")
                            .font(.caption2)
                            .foregroundStyle(AppTheme.textSecondary)
                    }
                }
                .frame(height: max(100, CGFloat(choices.count) * 34))
            } else if let dist = question.ratingDistribution, !dist.isEmpty {
                if let avg = question.ratingAverage {
                    HStack(spacing: 12) {
                        Text(String(format: "平均 %.2f", avg))
                            .font(.headline)
                            .foregroundStyle(AppTheme.primary)
                        if let median = question.ratingMedian {
                            Text(String(format: "中央値 %.1f", median))
                                .font(.caption)
                                .foregroundStyle(AppTheme.textSecondary)
                        }
                    }
                }
                Chart(dist) { item in
                    BarMark(
                        x: .value("評価", "\(item.value)"),
                        y: .value("人数", item.count)
                    )
                    .foregroundStyle(AppTheme.primary)
                }
                .frame(height: 140)
            } else if let texts = question.textAnswers, !texts.isEmpty {
                ForEach(texts.prefix(5)) { item in
                    Text(item.value)
                        .font(.caption)
                        .foregroundStyle(AppTheme.textPrimary)
                        .padding(8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(AppTheme.background)
                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                if texts.count > 5 {
                    Text("他 \(texts.count - 5) 件の回答（個別回答タブで確認できます）")
                        .font(.caption2)
                        .foregroundStyle(AppTheme.textMuted)
                }
            } else if let sigs = question.signatureAnswers, !sigs.isEmpty {
                Text("署名データ \(sigs.count) 件（個別回答タブで閲覧できます）")
                    .font(.caption)
                    .foregroundStyle(AppTheme.textSecondary)
            } else if let files = question.fileAnswers, !files.isEmpty {
                Text("ファイル回答 \(files.count) 件（個別回答タブで閲覧できます）")
                    .font(.caption)
                    .foregroundStyle(AppTheme.textSecondary)
            } else {
                Text("回答なし")
                    .font(.caption)
                    .foregroundStyle(AppTheme.textMuted)
            }
        }
        .appCard(padding: 14)
    }
}

struct ResponseDetailCard: View {
    let survey: Survey
    let record: SurveyResponseRecord
    var onPreviewSignedPdf: ((SignedPdfDocumentRecord) -> Void)?
    var onPreviewAttachment: ((UploadedFileItem) -> Void)?
    var onDelete: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(AppTheme.formatDateTime(record.submittedAt))
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(AppTheme.textPrimary)
                    Text("ID: \(record.id)")
                        .font(.caption2.monospaced())
                        .foregroundStyle(AppTheme.textMuted)
                }
                Spacer()
                if let payment = record.payment {
                    Text(payment.status.displayLabel)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(payment.status == .paid ? AppTheme.success : AppTheme.warning)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(payment.status == .paid ? AppTheme.successSoft : AppTheme.warningSoft)
                        .clipShape(Capsule())
                }
                if let onDelete {
                    Button(role: .destructive, action: onDelete) {
                        Image(systemName: "trash")
                            .font(.caption)
                            .foregroundStyle(AppTheme.danger)
                            .padding(6)
                    }
                    .buttonStyle(.plain)
                }
            }

            if let payment = record.payment {
                HStack {
                    Text("領収書: \(payment.receiptNumber)")
                        .font(.caption.monospaced())
                    Spacer()
                    Text(AppTheme.formatCurrency(payment.amount, currency: payment.currency))
                        .font(.caption.weight(.semibold))
                }
                .foregroundStyle(AppTheme.textSecondary)
                .padding(8)
                .background(AppTheme.background)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            }

            ForEach(survey.questions) { q in
                if let ans = record.answers[q.id] {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(q.label)
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(AppTheme.textMuted)

                        switch ans {
                        case .signature(let sig):
                            if let img = UIImage.fromDataURL(sig.imageDataUrl) {
                                Image(uiImage: img)
                                    .resizable()
                                    .scaledToFit()
                                    .frame(maxHeight: 68)
                                    .padding(6)
                                    .background(Color.white)
                                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(AppTheme.border))
                            }
                            Text(ans.displayText)
                                .font(.caption)
                                .foregroundStyle(AppTheme.textSecondary)
                        case .files(let items):
                            ForEach(items, id: \.stableId) { item in
                                HStack {
                                    Image(systemName: "paperclip")
                                        .font(.caption)
                                    Text(item.name)
                                        .font(.caption)
                                        .lineLimit(1)
                                        .truncationMode(.middle)
                                    Spacer()
                                    if item.fileUrl != nil, let onPreviewAttachment {
                                        Button("表示") { onPreviewAttachment(item) }
                                            .font(.caption.weight(.semibold))
                                    }
                                }
                                .padding(6)
                                .background(AppTheme.background)
                                .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                            }
                        default:
                            Text(ans.displayText)
                                .font(.subheadline)
                                .foregroundStyle(AppTheme.textPrimary)
                        }
                    }
                }
            }

            if let signedDocs = record.signedDocuments, !signedDocs.isEmpty {
                Divider()
                VStack(alignment: .leading, spacing: 6) {
                    Text("直接署名済みPDF")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(AppTheme.primary)
                    ForEach(signedDocs) { doc in
                        Button {
                            onPreviewSignedPdf?(doc)
                        } label: {
                            HStack(spacing: 8) {
                                Image(systemName: "signature")
                                Text(doc.fileName)
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                                Spacer()
                                Text("表示")
                                    .fontWeight(.semibold)
                            }
                            .font(.caption)
                            .foregroundStyle(AppTheme.primary)
                            .padding(8)
                            .background(AppTheme.primarySoft)
                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .appCard(padding: 14)
    }
}
