import SwiftUI
import PhotosUI
import UniformTypeIdentifiers
import UIKit

struct RespondentSurveyView: View {
    @EnvironmentObject private var appState: AppState
    @Environment(\.dismiss) private var dismiss

    var isPresentedModally: Bool = false

    @State private var slugInput = ""
    @State private var loadedSlug = ""
    @State private var availability: PublicSurveyAvailability?
    @State private var isLoading = false
    @State private var loadError: String?

    @State private var sectionHistory: [Int] = [0]
    @State private var answers: [String: AnswerValue] = [:]
    @State private var signedDocuments: [String: SignedPdfDocumentRecord] = [:]
    @State private var copyEmail = ""
    @State private var payerName = ""
    @State private var payerEmail = ""

    @State private var isSubmitting = false
    @State private var submitError: String?
    @State private var fieldErrors: [String: String] = [:]
    @State private var submitResult: SubmitSurveyResponse?

    @State private var activeSignatureQuestion: Question?
    @State private var activeDirectSignFile: SurveyReferenceFile?
    @State private var activeUploadQuestionId: String?
    @State private var showFileImporter = false
    @State private var uploadProgressByQuestion: [String: Double] = [:]
    @State private var previewItem: PreviewFileItem?
    @State private var isDownloadingDoc = false

    private var sections: [SurveySection] {
        guard let survey = availability?.survey else { return [] }
        if !survey.sections.isEmpty {
            return survey.sections
        }
        return [SurveySection(id: "__default__", title: survey.title, description: nil, nextSectionId: nil)]
    }

    private var currentSectionIndex: Int {
        sectionHistory.last ?? 0
    }

    private var currentSection: SurveySection? {
        guard currentSectionIndex >= 0 && currentSectionIndex < sections.count else { return nil }
        return sections[currentSectionIndex]
    }

    private func questionsInSection(_ section: SurveySection) -> [Question] {
        guard let survey = availability?.survey else { return [] }
        if survey.sections.isEmpty {
            return survey.questions
        }
        let firstId = survey.sections.first?.id
        return survey.questions.filter { q in
            if let sid = q.sectionId, !sid.isEmpty {
                return sid == section.id
            }
            return section.id == firstId
        }
    }

    private var isLastSection: Bool {
        currentSectionIndex >= sections.count - 1
    }

    var body: some View {
        Group {
            if isPresentedModally {
                contentBody
                    .toolbar {
                        ToolbarItem(placement: .topBarLeading) {
                            Button("閉じる") { dismiss() }
                        }
                    }
            } else {
                NavigationStack {
                    contentBody
                }
            }
        }
    }

    private var contentBody: some View {
        ScrollView {
            VStack(spacing: 16) {
                if let submitResult {
                    completionCard(submitResult)
                } else if let availability {
                    if !availability.available {
                        unavailableCard(availability)
                    } else {
                        surveyFormBody(availability.survey)
                    }
                } else {
                    slugPickerCard
                }
            }
            .padding(16)
        }
        .background(AppTheme.background)
        .navigationTitle(availability?.survey.title ?? "回答フォーム")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if availability != nil && submitResult == nil {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("別のフォーム") {
                        resetToPicker()
                    }
                    .font(.caption.weight(.semibold))
                }
            }
        }
        .onAppear {
            if let pending = appState.pendingSurveySlug, !pending.isEmpty {
                appState.pendingSurveySlug = nil
                slugInput = pending
                Task { await loadSurvey(raw: pending) }
            }
        }
        .onChange(of: appState.pendingSurveySlug) { _, pending in
            guard let pending, !pending.isEmpty else { return }
            appState.pendingSurveySlug = nil
            slugInput = pending
            Task { await loadSurvey(raw: pending) }
        }
        .sheet(item: $activeSignatureQuestion) { q in
            SignaturePadSheet(title: q.label, allowedMode: q.signatureMode ?? .both) { res in
                let iso = ISO8601DateFormatter().string(from: Date())
                answers[q.id] = .signature(SignatureAnswerValue(
                    mode: res.mode,
                    imageDataUrl: res.imageDataUrl,
                    typedText: res.typedText,
                    fontStyle: res.fontStyle,
                    signedAt: iso
                ))
                fieldErrors.removeValue(forKey: q.id)
            }
        }
        .sheet(item: $activeDirectSignFile) { file in
            PdfDirectSignSheet(
                slug: loadedSlug,
                refFile: file,
                existingRecord: signedDocuments[file.id]
            ) { record in
                signedDocuments[file.id] = record
            }
        }
        .sheet(item: $previewItem) { item in
            DocumentPreviewSheet(item: item)
        }
        .fileImporter(
            isPresented: $showFileImporter,
            allowedContentTypes: [.data],
            allowsMultipleSelection: true
        ) { result in
            guard let qId = activeUploadQuestionId, case .success(let urls) = result else { return }
            Task { await handleFileUpload(questionId: qId, urls: urls) }
        }
        .overlay {
            if isDownloadingDoc {
                ZStack {
                    Color.black.opacity(0.25).ignoresSafeArea()
                    ProgressView("書類を準備中...")
                        .padding(22)
                        .background(.regularMaterial)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
            }
        }
    }

    // MARK: - Picker

    private var slugPickerCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("回答フォームを開く")
                .font(.headline)
                .foregroundStyle(AppTheme.textPrimary)

            Text("フォームの公開URLまたはスラッグ（/s/以降）を入力してください。")
                .font(.caption)
                .foregroundStyle(AppTheme.textSecondary)

            TextField("例: https://.../s/my-form または my-form", text: $slugInput)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.URL)
                .padding(12)
                .background(AppTheme.background)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .submitLabel(.go)
                .onSubmit {
                    Task { await loadSurvey(raw: slugInput) }
                }

            if let loadError {
                Text(loadError)
                    .font(.caption)
                    .foregroundStyle(AppTheme.danger)
            }

            Button {
                Task { await loadSurvey(raw: slugInput) }
            } label: {
                HStack {
                    if isLoading { ProgressView().tint(.white) }
                    Text("フォームを読み込む")
                }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(isLoading || slugInput.trimmingCharacters(in: .whitespaces).isEmpty)
        }
        .appCard(padding: 18)
    }

    private func unavailableCard(_ av: PublicSurveyAvailability) -> some View {
        VStack(spacing: 12) {
            Image(systemName: "lock.doc")
                .font(.largeTitle)
                .foregroundStyle(AppTheme.textMuted)
            Text(av.survey.title)
                .font(.headline)
            Text(av.reason == "draft" ? "このフォームは下書き中です。" :
                 av.reason == "expired" ? "このフォームは回答期限を過ぎています。" :
                 "このフォームは現在受付を終了しています。")
                .font(.subheadline)
                .foregroundStyle(AppTheme.textSecondary)
                .multilineTextAlignment(.center)
            Button("別のフォームを開く") {
                resetToPicker()
            }
            .buttonStyle(SecondaryButtonStyle(fullWidth: true))
        }
        .appCard(padding: 20)
    }

    // MARK: - Form Body

    @ViewBuilder
    private func surveyFormBody(_ survey: PublicSurveyInfo) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            // Header
            VStack(alignment: .leading, spacing: 6) {
                Text(survey.title)
                    .font(.title3.bold())
                    .foregroundStyle(AppTheme.textPrimary)
                if !survey.description.isEmpty {
                    Text(survey.description)
                        .font(.subheadline)
                        .foregroundStyle(AppTheme.textSecondary)
                }
                if sections.count > 1, let sec = currentSection {
                    HStack {
                        Text("セクション \(currentSectionIndex + 1) / \(sections.count)")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(AppTheme.primary)
                        if !sec.title.isEmpty && sec.title != survey.title {
                            Text("・\(sec.title)")
                                .font(.caption)
                                .foregroundStyle(AppTheme.textSecondary)
                        }
                    }
                    .padding(.top, 4)
                }
            }
            .appCard()

            // Reference documents & direct PDF sign
            if let refs = survey.referenceFiles, !refs.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    Label("添付資料・契約書", systemImage: "paperclip")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(AppTheme.textPrimary)

                    ForEach(refs) { ref in
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(spacing: 8) {
                                Image(systemName: ref.isPDF ? "doc.richtext.fill" : "doc.fill")
                                    .foregroundStyle(ref.isPDF ? AppTheme.danger : AppTheme.primary)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(ref.fileName)
                                        .font(.caption.weight(.semibold))
                                        .lineLimit(2)
                                    Text(AppTheme.formatFileSize(ref.fileSize))
                                        .font(.caption2)
                                        .foregroundStyle(AppTheme.textMuted)
                                }
                                Spacer()
                            }

                            HStack(spacing: 8) {
                                Button("閲覧") {
                                    Task {
                                        await openPublicFile(
                                            path: appState.apiClient.publicReferenceFilePath(slug: loadedSlug, fileId: ref.id),
                                            fileName: ref.fileName
                                        )
                                    }
                                }
                                .buttonStyle(SecondaryButtonStyle())

                                if ref.supportsDirectSign {
                                    let signed = signedDocuments[ref.id]
                                    Button {
                                        activeDirectSignFile = ref
                                    } label: {
                                        Label(
                                            signed != nil ? "署名済み (\(signed!.signatures.count)箇所)" : "PDFに直接署名",
                                            systemImage: signed != nil ? "checkmark.circle.fill" : "signature"
                                        )
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(.white)
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 9)
                                        .background(signed != nil ? AppTheme.success : AppTheme.primary)
                                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                        .padding(10)
                        .background(AppTheme.background)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                }
                .appCard()
            }

            // Questions in active section
            if let sec = currentSection {
                ForEach(questionsInSection(sec)) { q in
                    questionCard(q)
                }
            }

            // Respondent copy email option (only on last section)
            if isLastSection && survey.allowRespondentCopy == true {
                VStack(alignment: .leading, spacing: 6) {
                    Text("回答控えメールの送信先（任意）")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(AppTheme.textSecondary)
                    TextField("未入力の場合は質問欄のメールアドレスを使用", text: $copyEmail)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .padding(10)
                        .background(AppTheme.background)
                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                .appCard()
            }

            if let submitError {
                Text(submitError)
                    .font(.caption)
                    .foregroundStyle(AppTheme.danger)
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(AppTheme.dangerSoft)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            }

            // Navigation buttons
            HStack(spacing: 10) {
                if sectionHistory.count > 1 {
                    Button("戻る") {
                        sectionHistory.removeLast()
                    }
                    .buttonStyle(SecondaryButtonStyle(fullWidth: true))
                }

                Button {
                    Task { await handleNextOrSubmit() }
                } label: {
                    HStack {
                        if isSubmitting { ProgressView().tint(.white) }
                        Text(isLastSection ? "送信する" : "次へ")
                    }
                }
                .buttonStyle(PrimaryButtonStyle(fullWidth: true))
                .disabled(isSubmitting)
            }
            .padding(.bottom, 12)
        }
    }

    @ViewBuilder
    private func questionCard(_ q: Question) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 4) {
                Text(q.label)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(AppTheme.textPrimary)
                if q.required {
                    Text("*")
                        .foregroundStyle(AppTheme.danger)
                        .font(.subheadline.bold())
                }
            }

            if let desc = q.description, !desc.isEmpty {
                Text(desc)
                    .font(.caption)
                    .foregroundStyle(AppTheme.textSecondary)
            }

            questionInput(q)

            if let err = fieldErrors[q.id] {
                Text(err)
                    .font(.caption)
                    .foregroundStyle(AppTheme.danger)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .appCard(padding: 14)
    }

    @ViewBuilder
    private func questionInput(_ q: Question) -> some View {
        switch q.canonicalType {
        case .fullName, .shortText:
            TextField(q.placeholder ?? "入力してください", text: stringBinding(q.id))
                .padding(10)
                .background(AppTheme.background)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                .keyboardType(q.textFormat == .number ? .decimalPad : (q.textFormat == .url ? .URL : .default))

        case .email:
            TextField(q.placeholder ?? "example@domain.jp", text: stringBinding(q.id))
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .padding(10)
                .background(AppTheme.background)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))

        case .paragraph:
            TextEditor(text: stringBinding(q.id))
                .frame(minHeight: 96)
                .padding(6)
                .scrollContentBackground(.hidden)
                .background(AppTheme.background)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))

        case .radio:
            radioInput(q)

        case .checkbox:
            checkboxInput(q)

        case .dropdown:
            Picker("選択", selection: stringBinding(q.id)) {
                Text("選択してください").tag("")
                ForEach(q.options ?? [], id: \.self) { opt in
                    Text(opt).tag(opt)
                }
            }
            .pickerStyle(.menu)
            .padding(6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(AppTheme.background)
            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))

        case .linearScale, .iconRating:
            ratingInput(q)

        case .choiceGrid:
            choiceGridInput(q)

        case .checkboxGrid:
            checkboxGridInput(q)

        case .date:
            dateInput(q)

        case .time:
            timeInput(q)

        case .fileUpload:
            fileUploadInput(q)

        case .signature:
            signatureInput(q)
        }
    }

    private func radioInput(_ q: Question) -> some View {
        let selectedValue: String = {
            if case .string(let s) = answers[q.id] { return s }
            if case .otherChoice(let oc) = answers[q.id] { return oc.selected }
            return ""
        }()
        let otherTextBinding = Binding<String>(
            get: {
                if case .otherChoice(let oc) = answers[q.id] { return oc.otherText ?? "" }
                return ""
            },
            set: { newText in
                answers[q.id] = .otherChoice(OtherChoiceAnswer(selected: "__other__", otherText: newText))
            }
        )

        return VStack(alignment: .leading, spacing: 8) {
            ForEach(q.options ?? [], id: \.self) { opt in
                Button {
                    answers[q.id] = .string(opt)
                    fieldErrors.removeValue(forKey: q.id)
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: selectedValue == opt ? "largecircle.fill.circle" : "circle")
                            .foregroundStyle(selectedValue == opt ? AppTheme.primary : AppTheme.textMuted)
                        Text(opt)
                            .font(.subheadline)
                            .foregroundStyle(AppTheme.textPrimary)
                        Spacer()
                    }
                    .padding(.vertical, 4)
                }
                .buttonStyle(.plain)
            }

            if q.allowOther == true {
                Button {
                    answers[q.id] = .otherChoice(OtherChoiceAnswer(selected: "__other__", otherText: otherTextBinding.wrappedValue))
                    fieldErrors.removeValue(forKey: q.id)
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: selectedValue == "__other__" ? "largecircle.fill.circle" : "circle")
                            .foregroundStyle(selectedValue == "__other__" ? AppTheme.primary : AppTheme.textMuted)
                        Text("その他")
                            .font(.subheadline)
                            .foregroundStyle(AppTheme.textPrimary)
                        Spacer()
                    }
                    .padding(.vertical, 4)
                }
                .buttonStyle(.plain)

                if selectedValue == "__other__" {
                    TextField("内容を入力", text: otherTextBinding)
                        .padding(10)
                        .background(AppTheme.background)
                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
            }
        }
    }

    private func checkboxInput(_ q: Question) -> some View {
        let currentSelected: [String] = {
            if case .stringArray(let arr) = answers[q.id] { return arr }
            if case .otherMultiChoice(let om) = answers[q.id] { return om.selected }
            return []
        }()
        let currentOther: String = {
            if case .otherMultiChoice(let om) = answers[q.id] { return om.otherText ?? "" }
            return ""
        }()
        let hasOtherSelected = currentSelected.contains("__other__")

        return VStack(alignment: .leading, spacing: 8) {
            ForEach(q.options ?? [], id: \.self) { opt in
                let isChecked = currentSelected.contains(opt)
                Button {
                    var next = currentSelected
                    if isChecked { next.removeAll { $0 == opt } }
                    else { next.append(opt) }
                    if next.contains("__other__") {
                        answers[q.id] = .otherMultiChoice(OtherMultiChoiceAnswer(selected: next, otherText: currentOther))
                    } else {
                        answers[q.id] = .stringArray(next)
                    }
                    fieldErrors.removeValue(forKey: q.id)
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: isChecked ? "checkmark.square.fill" : "square")
                            .foregroundStyle(isChecked ? AppTheme.primary : AppTheme.textMuted)
                        Text(opt)
                            .font(.subheadline)
                            .foregroundStyle(AppTheme.textPrimary)
                        Spacer()
                    }
                    .padding(.vertical, 4)
                }
                .buttonStyle(.plain)
            }

            if q.allowOther == true {
                Button {
                    var next = currentSelected
                    if hasOtherSelected { next.removeAll { $0 == "__other__" } }
                    else { next.append("__other__") }
                    if next.contains("__other__") {
                        answers[q.id] = .otherMultiChoice(OtherMultiChoiceAnswer(selected: next, otherText: currentOther))
                    } else {
                        answers[q.id] = .stringArray(next)
                    }
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: hasOtherSelected ? "checkmark.square.fill" : "square")
                            .foregroundStyle(hasOtherSelected ? AppTheme.primary : AppTheme.textMuted)
                        Text("その他")
                            .font(.subheadline)
                            .foregroundStyle(AppTheme.textPrimary)
                        Spacer()
                    }
                }
                .buttonStyle(.plain)

                if hasOtherSelected {
                    TextField("内容を入力", text: Binding(
                        get: { currentOther },
                        set: { answers[q.id] = .otherMultiChoice(OtherMultiChoiceAnswer(selected: currentSelected, otherText: $0)) }
                    ))
                    .padding(10)
                    .background(AppTheme.background)
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
            }
        }
    }

    private func ratingInput(_ q: Question) -> some View {
        let minR = q.minRating ?? 1
        let maxR = max(minR, q.maxRating ?? 5)
        let currentVal: Int? = {
            if case .number(let n) = answers[q.id] { return Int(n) }
            return nil
        }()
        let symbolName: String = {
            switch q.ratingIcon {
            case .heart: return "heart"
            case .thumb: return "hand.thumbsup"
            default: return "star"
            }
        }()

        return VStack(alignment: .leading, spacing: 6) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(minR...maxR, id: \.self) { value in
                        let selected = currentVal == value
                        Button {
                            answers[q.id] = .number(Double(value))
                            fieldErrors.removeValue(forKey: q.id)
                        } label: {
                            if q.canonicalType == .iconRating {
                                let filled = (currentVal ?? 0) >= value
                                Image(systemName: filled ? "\(symbolName).fill" : symbolName)
                                    .font(.title2)
                                    .foregroundStyle(filled ? AppTheme.warning : AppTheme.textMuted)
                                    .padding(4)
                            } else {
                                Text("\(value)")
                                    .font(.subheadline.weight(.semibold))
                                    .frame(width: 38, height: 38)
                                    .foregroundStyle(selected ? .white : AppTheme.textPrimary)
                                    .background(selected ? AppTheme.primary : AppTheme.background)
                                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            if q.minLabel != nil || q.maxLabel != nil {
                HStack {
                    Text(q.minLabel ?? "")
                    Spacer()
                    Text(q.maxLabel ?? "")
                }
                .font(.caption2)
                .foregroundStyle(AppTheme.textMuted)
            }
        }
    }

    private func choiceGridInput(_ q: Question) -> some View {
        let rows = q.rows ?? []
        let cols = q.columns ?? []
        let currentMap: [String: String] = {
            if case .gridSingle(let m) = answers[q.id] { return m }
            return [:]
        }()

        return VStack(alignment: .leading, spacing: 10) {
            ForEach(rows, id: \.self) { row in
                VStack(alignment: .leading, spacing: 4) {
                    Text(row)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(AppTheme.textSecondary)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(cols, id: \.self) { col in
                                let selected = currentMap[row] == col
                                Button {
                                    var next = currentMap
                                    next[row] = col
                                    answers[q.id] = .gridSingle(next)
                                } label: {
                                    Text(col)
                                        .font(.caption)
                                        .foregroundStyle(selected ? .white : AppTheme.textPrimary)
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 6)
                                        .background(selected ? AppTheme.primary : AppTheme.background)
                                        .clipShape(Capsule())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
            }
        }
    }

    private func checkboxGridInput(_ q: Question) -> some View {
        let rows = q.rows ?? []
        let cols = q.columns ?? []
        let currentMap: [String: [String]] = {
            if case .gridMulti(let m) = answers[q.id] { return m }
            return [:]
        }()

        return VStack(alignment: .leading, spacing: 10) {
            ForEach(rows, id: \.self) { row in
                VStack(alignment: .leading, spacing: 4) {
                    Text(row)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(AppTheme.textSecondary)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(cols, id: \.self) { col in
                                let rowVals = currentMap[row] ?? []
                                let selected = rowVals.contains(col)
                                Button {
                                    var next = currentMap
                                    var arr = next[row] ?? []
                                    if selected { arr.removeAll { $0 == col } }
                                    else { arr.append(col) }
                                    next[row] = arr
                                    answers[q.id] = .gridMulti(next)
                                } label: {
                                    Text(col)
                                        .font(.caption)
                                        .foregroundStyle(selected ? .white : AppTheme.textPrimary)
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 6)
                                        .background(selected ? AppTheme.primary : AppTheme.background)
                                        .clipShape(Capsule())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
            }
        }
    }

    private func dateInput(_ q: Question) -> some View {
        let formatter = DateFormatter()
        formatter.dateFormat = q.includeTime == true ? "yyyy-MM-dd'T'HH:mm" : "yyyy-MM-dd"
        let binding = Binding<Date>(
            get: {
                if case .string(let s) = answers[q.id], let d = formatter.date(from: s) {
                    return d
                }
                return Date()
            },
            set: { date in
                answers[q.id] = .string(formatter.string(from: date))
                fieldErrors.removeValue(forKey: q.id)
            }
        )
        return DatePicker(
            "日付を選択",
            selection: binding,
            displayedComponents: q.includeTime == true ? [.date, .hourAndMinute] : [.date]
        )
        .labelsHidden()
    }

    private func timeInput(_ q: Question) -> some View {
        let formatter = DateFormatter()
        formatter.dateFormat = "HH:mm"
        let binding = Binding<Date>(
            get: {
                if case .string(let s) = answers[q.id], let d = formatter.date(from: s) {
                    return d
                }
                return Date()
            },
            set: { date in
                answers[q.id] = .string(formatter.string(from: date))
                fieldErrors.removeValue(forKey: q.id)
            }
        )
        return DatePicker("時刻を選択", selection: binding, displayedComponents: [.hourAndMinute])
            .labelsHidden()
    }

    private func fileUploadInput(_ q: Question) -> some View {
        let files: [UploadedFileItem] = {
            if case .files(let arr) = answers[q.id] { return arr }
            return []
        }()
        let progress = uploadProgressByQuestion[q.id]

        return VStack(alignment: .leading, spacing: 8) {
            Button {
                activeUploadQuestionId = q.id
                showFileImporter = true
            } label: {
                Label("ファイルを追加", systemImage: "paperclip.badge.ellipsis")
            }
            .buttonStyle(SecondaryButtonStyle())

            if let progress {
                ProgressView(value: progress)
                    .tint(AppTheme.primary)
            }

            ForEach(files, id: \.stableId) { item in
                HStack {
                    Image(systemName: "doc")
                    Text(item.name)
                        .font(.caption)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Spacer()
                    Text(AppTheme.formatFileSize(item.size))
                        .font(.caption2)
                        .foregroundStyle(AppTheme.textMuted)
                    Button {
                        let next = files.filter { $0.stableId != item.stableId }
                        answers[q.id] = .files(next)
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .foregroundStyle(AppTheme.textMuted)
                    }
                    .buttonStyle(.plain)
                }
                .padding(8)
                .background(AppTheme.background)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
        }
    }

    private func signatureInput(_ q: Question) -> some View {
        let sig: SignatureAnswerValue? = {
            if case .signature(let s) = answers[q.id] { return s }
            return nil
        }()

        return VStack(alignment: .leading, spacing: 8) {
            if let sig, let img = UIImage.fromDataURL(sig.imageDataUrl) {
                Image(uiImage: img)
                    .resizable()
                    .scaledToFit()
                    .frame(maxHeight: 90)
                    .frame(maxWidth: .infinity)
                    .padding(8)
                    .background(Color.white)
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(AppTheme.border))
            }

            Button {
                activeSignatureQuestion = q
            } label: {
                Label(sig == nil ? "電子サインを入力" : "サインを書き直す", systemImage: "signature")
            }
            .buttonStyle(SecondaryButtonStyle())
        }
    }

    // MARK: - Completion Card

    private func completionCard(_ res: SubmitSurveyResponse) -> some View {
        VStack(spacing: 14) {
            Image(systemName: "checkmark.circle.fill")
                .font(.system(size: 48))
                .foregroundStyle(AppTheme.success)

            Text("回答を送信しました")
                .font(.title3.bold())
                .foregroundStyle(AppTheme.textPrimary)

            Text("回答ID: \(res.id)")
                .font(.caption.monospaced())
                .foregroundStyle(AppTheme.textMuted)

            if let receiptToken = res.receiptToken, !signedDocuments.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text("署名済み書類")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(AppTheme.textSecondary)
                    ForEach(Array(signedDocuments.values)) { doc in
                        Button {
                            Task {
                                await openPublicFile(
                                    path: appState.apiClient.publicSignedPdfPath(
                                        slug: loadedSlug,
                                        responseId: res.id,
                                        fileId: doc.fileId,
                                        receiptToken: receiptToken
                                    ),
                                    fileName: "signed-\(doc.fileName)"
                                )
                            }
                        } label: {
                            Label(doc.fileName, systemImage: "doc.richtext")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(SecondaryButtonStyle(fullWidth: true))
                    }
                }
            }

            Button("別のフォームに回答する") {
                resetToPicker()
            }
            .buttonStyle(PrimaryButtonStyle())
        }
        .appCard(padding: 20)
    }

    // MARK: - Actions

    private func stringBinding(_ questionId: String) -> Binding<String> {
        Binding(
            get: {
                if case .string(let s) = answers[questionId] { return s }
                return ""
            },
            set: { newValue in
                answers[questionId] = .string(newValue)
                fieldErrors.removeValue(forKey: questionId)
            }
        )
    }

    private func loadSurvey(raw: String) async {
        let slug = AppTheme.extractSurveySlug(from: raw)
        guard !slug.isEmpty else {
            loadError = "スラッグまたはURLを入力してください。"
            return
        }
        isLoading = true
        loadError = nil
        do {
            let av = try await appState.apiClient.getPublicSurvey(slug: slug)
            availability = av
            loadedSlug = slug
            sectionHistory = [0]
            answers = [:]
            signedDocuments = [:]
            fieldErrors = [:]
            submitError = nil
            submitResult = nil
        } catch {
            loadError = error.localizedDescription
        }
        isLoading = false
    }

    private func handleFileUpload(questionId: String, urls: [URL]) async {
        var existing: [UploadedFileItem] = {
            if case .files(let list) = answers[questionId] { return list }
            return []
        }()

        for url in urls {
            let secured = url.startAccessingSecurityScopedResource()
            defer { if secured { url.stopAccessingSecurityScopedResource() } }

            guard let data = try? Data(contentsOf: url) else { continue }
            let fileName = url.lastPathComponent
            let ext = url.pathExtension
            let mimeType = UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream"

            do {
                let uploaded = try await appState.apiClient.uploadSurveyFile(
                    slug: loadedSlug,
                    questionId: questionId,
                    fileName: fileName,
                    mimeType: mimeType,
                    fileData: data
                ) { pct in
                    uploadProgressByQuestion[questionId] = pct
                }
                existing.append(uploaded)
                answers[questionId] = .files(existing)
                fieldErrors.removeValue(forKey: questionId)
            } catch {
                fieldErrors[questionId] = error.localizedDescription
            }
        }
        uploadProgressByQuestion.removeValue(forKey: questionId)
    }

    private func validateSection(_ sec: SurveySection) -> Bool {
        var ok = true
        for q in questionsInSection(sec) where q.required {
            let val = answers[q.id]
            let isEmpty: Bool = {
                guard let val else { return true }
                switch val {
                case .string(let s): return s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                case .stringArray(let arr): return arr.isEmpty
                case .files(let f): return f.isEmpty
                case .none: return true
                case .otherChoice(let oc): return oc.selected.isEmpty
                case .otherMultiChoice(let om): return om.selected.isEmpty
                default: return false
                }
            }()
            if isEmpty {
                fieldErrors[q.id] = "必須項目です。"
                ok = false
            }
        }
        return ok
    }

    private func handleNextOrSubmit() async {
        submitError = nil
        guard let sec = currentSection else { return }
        guard validateSection(sec) else {
            submitError = "未入力の必須項目があります。"
            return
        }

        if !isLastSection {
            // Check option-level branching first
            var targetId: String? = sec.nextSectionId
            for q in questionsInSection(sec) {
                if let map = q.nextSectionMap, case .string(let chosen) = answers[q.id], let jump = map[chosen] {
                    targetId = jump
                    break
                }
            }

            if targetId == "__submit__" {
                await submit()
                return
            }
            if let targetId, targetId != "__next__", let idx = sections.firstIndex(where: { $0.id == targetId }) {
                sectionHistory.append(idx)
                return
            }
            sectionHistory.append(currentSectionIndex + 1)
            return
        }

        await submit()
    }

    private func submit() async {
        isSubmitting = true
        submitError = nil
        do {
            let signedArr = Array(signedDocuments.values)
            let res = try await appState.apiClient.submitSurveyResponse(
                slug: loadedSlug,
                answers: answers,
                copyEmail: copyEmail.isEmpty ? nil : copyEmail,
                payerName: payerName.isEmpty ? nil : payerName,
                payerEmail: payerEmail.isEmpty ? nil : payerEmail,
                signedDocuments: signedArr.isEmpty ? nil : signedArr
            )
            submitResult = res
        } catch let apiErr as ApiError {
            submitError = apiErr.message
            if let fErrs = apiErr.fieldErrors {
                fieldErrors = fErrs
            }
        } catch {
            submitError = error.localizedDescription
        }
        isSubmitting = false
    }

    private func openPublicFile(path: String, fileName: String) async {
        isDownloadingDoc = true
        do {
            let url = try await appState.apiClient.downloadToTempFile(
                path: path,
                suggestedFileName: fileName,
                authenticated: false
            )
            previewItem = PreviewFileItem(url: url, title: fileName)
        } catch {
            submitError = error.localizedDescription
        }
        isDownloadingDoc = false
    }

    private func resetToPicker() {
        availability = nil
        loadedSlug = ""
        answers = [:]
        signedDocuments = [:]
        submitResult = nil
        submitError = nil
        fieldErrors = [:]
        sectionHistory = [0]
    }
}
