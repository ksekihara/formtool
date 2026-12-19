import SwiftUI
import UIKit

struct SurveyListView: View {
    @EnvironmentObject private var appState: AppState

    @State private var surveys: [Survey] = []
    @State private var isLoading = false
    @State private var errorMessage: String?
    @State private var searchText = ""
    @State private var statusFilter: StatusFilter = .all

    @State private var surveyToDelete: Survey?
    @State private var copiedToast: String?

    enum StatusFilter: String, CaseIterable, Identifiable {
        case all = "すべて"
        case published = "公開中"
        case draft = "下書き"
        case closed = "終了"

        var id: String { rawValue }
    }

    private var filteredSurveys: [Survey] {
        surveys.filter { survey in
            switch statusFilter {
            case .all: break
            case .published: if survey.status != .published { return false }
            case .draft: if survey.status != .draft { return false }
            case .closed: if survey.status != .closed { return false }
            }

            let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if !query.isEmpty {
                return survey.title.lowercased().contains(query)
                    || survey.slug.lowercased().contains(query)
                    || survey.description.lowercased().contains(query)
            }
            return true
        }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Picker("ステータス", selection: $statusFilter) {
                    ForEach(StatusFilter.allCases) { filter in
                        Text(filter.rawValue).tag(filter)
                    }
                }
                .pickerStyle(.segmented)
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .background(AppTheme.background)

                Group {
                    if isLoading && surveys.isEmpty {
                        ProgressView("フォームを読み込み中...")
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    } else if let errorMessage, surveys.isEmpty {
                        ContentUnavailableView {
                            Label("読み込みエラー", systemImage: "wifi.exclamationmark")
                        } description: {
                            Text(errorMessage)
                        } actions: {
                            Button("再読み込み") {
                                Task { await loadSurveys() }
                            }
                            .buttonStyle(PrimaryButtonStyle(fullWidth: false))
                        }
                    } else if filteredSurveys.isEmpty {
                        ContentUnavailableView(
                            surveys.isEmpty ? "フォームがありません" : "該当するフォームがありません",
                            systemImage: "doc.text",
                            description: Text(surveys.isEmpty ? "Web管理画面からフォームを作成してください。" : "検索条件やステータスを変更してください。")
                        )
                    } else {
                        List {
                            ForEach(filteredSurveys) { survey in
                                SurveyCardRow(
                                    survey: survey,
                                    onOpenPublic: {
                                        appState.pendingSurveySlug = survey.publishedSlug ?? survey.slug
                                        appState.selectedTab = .respond
                                    },
                                    onCopyURL: {
                                        if let url = appState.apiClient.publicSurveyWebURL(slug: survey.publishedSlug ?? survey.slug) {
                                            UIPasteboard.general.string = url.absoluteString
                                            showToast("公開URLをコピーしました")
                                        }
                                    },
                                    onChangeStatus: { newStatus in
                                        Task { await updateStatus(survey: survey, to: newStatus) }
                                    },
                                    onDelete: {
                                        surveyToDelete = survey
                                    }
                                )
                                .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16))
                                .listRowBackground(Color.clear)
                                .listRowSeparator(.hidden)
                            }
                        }
                        .listStyle(.plain)
                        .refreshable {
                            await loadSurveys()
                        }
                    }
                }
            }
            .background(AppTheme.background)
            .navigationTitle(AppTheme.appDisplayName)
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $searchText, prompt: "タイトル・スラッグで検索")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        Task { await loadSurveys() }
                    } label: {
                        Image(systemName: "arrow.clockwise")
                    }
                    .disabled(isLoading)
                }
            }
            .task {
                await loadSurveys()
            }
            .confirmationDialog(
                "フォームを削除しますか？",
                isPresented: Binding(
                    get: { surveyToDelete != nil },
                    set: { if !$0 { surveyToDelete = nil } }
                ),
                titleVisibility: .visible
            ) {
                Button("削除する", role: .destructive) {
                    if let target = surveyToDelete {
                        Task { await deleteSurvey(target) }
                    }
                }
                Button("キャンセル", role: .cancel) {}
            } message: {
                Text("「\(surveyToDelete?.title ?? "")」と関連する回答データが削除されます。この操作は元に戻せません。")
            }
            .overlay(alignment: .bottom) {
                if let copiedToast {
                    Text(copiedToast)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .background(Color.black.opacity(0.8))
                        .clipShape(Capsule())
                        .padding(.bottom, 16)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
        }
    }

    private func loadSurveys() async {
        isLoading = true
        errorMessage = nil
        do {
            surveys = try await appState.apiClient.listSurveys()
        } catch {
            errorMessage = error.localizedDescription
        }
        isLoading = false
    }

    private func updateStatus(survey: Survey, to newStatus: SurveyStatus) async {
        do {
            _ = try await appState.apiClient.updateSurveyStatus(id: survey.id, status: newStatus)
            await loadSurveys()
            showToast("ステータスを「\(newStatus.displayLabel)」に変更しました")
        } catch {
            showToast(error.localizedDescription)
        }
    }

    private func deleteSurvey(_ survey: Survey) async {
        do {
            try await appState.apiClient.deleteSurvey(id: survey.id)
            surveys.removeAll { $0.id == survey.id }
            showToast("フォームを削除しました")
        } catch {
            showToast(error.localizedDescription)
        }
    }

    private func showToast(_ text: String) {
        withAnimation {
            copiedToast = text
        }
        Task {
            try? await Task.sleep(nanoseconds: 2_200_000_000)
            withAnimation {
                if copiedToast == text {
                    copiedToast = nil
                }
            }
        }
    }
}

private struct SurveyCardRow: View {
    let survey: Survey
    let onOpenPublic: () -> Void
    let onCopyURL: () -> Void
    let onChangeStatus: (SurveyStatus) -> Void
    let onDelete: () -> Void

    private var statusColor: Color {
        switch survey.status {
        case .published: return AppTheme.success
        case .draft: return AppTheme.textMuted
        case .closed: return AppTheme.danger
        }
    }

    private var statusBackground: Color {
        switch survey.status {
        case .published: return AppTheme.successSoft
        case .draft: return AppTheme.background
        case .closed: return AppTheme.dangerSoft
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 10) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(survey.title)
                        .font(.headline)
                        .foregroundStyle(AppTheme.textPrimary)
                        .lineLimit(2)

                    Text("/s/\(survey.slug)")
                        .font(.caption.monospaced())
                        .foregroundStyle(AppTheme.textMuted)
                }
                Spacer(minLength: 4)

                Text(survey.status.displayLabel)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(statusColor)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(statusBackground)
                    .clipShape(Capsule())
            }

            if !survey.description.isEmpty {
                Text(survey.description)
                    .font(.caption)
                    .foregroundStyle(AppTheme.textSecondary)
                    .lineLimit(2)
            }

            HStack(spacing: 14) {
                Label("\(survey.responseCount ?? 0)件", systemImage: "tray.full")
                Label("\(survey.questions.count)問", systemImage: "questionmark.circle")
                if let refs = survey.referenceFiles, !refs.isEmpty {
                    Label("資料\(refs.count)", systemImage: "paperclip")
                }
                Spacer()
                Text(AppTheme.formatShortDate(survey.updatedAt))
            }
            .font(.caption)
            .foregroundStyle(AppTheme.textMuted)

            Divider()

            HStack(spacing: 10) {
                NavigationLink {
                    SurveyResultsView(surveyId: survey.id, initialTitle: survey.title)
                } label: {
                    Label("集計・回答", systemImage: "chart.bar.xaxis")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(AppTheme.primary)
                        .padding(.vertical, 6)
                        .padding(.horizontal, 10)
                        .background(AppTheme.primarySoft)
                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                .buttonStyle(.plain)

                Button(action: onOpenPublic) {
                    Label("回答画面", systemImage: "square.and.pencil")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(AppTheme.textSecondary)
                        .padding(.vertical, 6)
                        .padding(.horizontal, 10)
                        .background(AppTheme.background)
                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                .buttonStyle(.plain)

                Spacer()

                Menu {
                    Button(action: onCopyURL) {
                        Label("公開URLをコピー", systemImage: "doc.on.doc")
                    }
                    Divider()
                    ForEach(SurveyStatus.allCases) { st in
                        Button {
                            onChangeStatus(st)
                        } label: {
                            HStack {
                                Text("「\(st.displayLabel)」に変更")
                                if survey.status == st {
                                    Image(systemName: "checkmark")
                                }
                            }
                        }
                    }
                    if survey.myPermissions?.canDelete ?? true {
                        Divider()
                        Button(role: .destructive, action: onDelete) {
                            Label("削除", systemImage: "trash")
                        }
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                        .font(.title3)
                        .foregroundStyle(AppTheme.textSecondary)
                        .padding(4)
                }
            }
        }
        .appCard(padding: 14)
    }
}
