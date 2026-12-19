import SwiftUI
import PDFKit
import UIKit

struct PdfDirectSignSheet: View {
    @EnvironmentObject private var appState: AppState
    @Environment(\.dismiss) private var dismiss

    let slug: String
    let refFile: SurveyReferenceFile
    let existingRecord: SignedPdfDocumentRecord?
    let onSave: (SignedPdfDocumentRecord) -> Void

    @State private var pdfDocument: PDFDocument?
    @State private var isLoading = true
    @State private var loadError: String?
    @State private var currentPageIndex = 0
    @State private var placements: [SignedPdfSignaturePlacement] = []

    @State private var activeSlotForSigning: SigningTarget?
    @State private var isFreePlaceMode = false

    struct SigningTarget: Identifiable {
        let id: String
        let slotId: String
        let label: String
        let pageIndex: Int
        let xRatio: Double
        let yRatio: Double
        let widthRatio: Double
        let heightRatio: Double
    }

    private var pageCount: Int {
        max(1, pdfDocument?.pageCount ?? 1)
    }

    private var presetSlotsOnPage: [PdfSignatureSlot] {
        refFile.respondentSlots.filter { $0.pageIndex == currentPageIndex }
    }

    private var customPlacementsOnPage: [SignedPdfSignaturePlacement] {
        let presetIds = Set(refFile.respondentSlots.map(\.id))
        return placements.filter { $0.pageIndex == currentPageIndex && !presetIds.contains($0.slotId) }
    }

    private var requiredSlotsMissing: [PdfSignatureSlot] {
        refFile.respondentSlots.filter { slot in
            slot.required == true && !placements.contains { $0.slotId == slot.id }
        }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if isLoading {
                    ProgressView("PDFを読み込み中...")
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if let loadError {
                    ContentUnavailableView {
                        Label("PDF読み込み失敗", systemImage: "doc.badge.exclamationmark")
                    } description: {
                        Text(loadError)
                    }
                } else if let doc = pdfDocument, let page = doc.page(at: currentPageIndex) {
                    toolbarBar
                    pdfCanvas(page: page)
                    if !refFile.respondentSlots.isEmpty {
                        slotQuickJumpBar
                    }
                }
            }
            .background(AppTheme.background)
            .navigationTitle(refFile.fileName)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("閉じる") { dismiss() }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("保存") {
                        let iso = ISO8601DateFormatter().string(from: Date())
                        let record = SignedPdfDocumentRecord(
                            fileId: refFile.id,
                            fileName: refFile.fileName,
                            signedAt: iso,
                            signatures: placements
                        )
                        onSave(record)
                        dismiss()
                    }
                    .fontWeight(.semibold)
                    .disabled(placements.isEmpty || !requiredSlotsMissing.isEmpty)
                }
            }
            .task {
                if let existing = existingRecord {
                    placements = existing.signatures
                }
                await loadPdf()
            }
            .sheet(item: $activeSlotForSigning) { target in
                SignaturePadSheet(title: target.label, allowedMode: .both) { result in
                    let iso = ISO8601DateFormatter().string(from: Date())
                    let placement = SignedPdfSignaturePlacement(
                        slotId: target.slotId,
                        label: target.label,
                        pageIndex: target.pageIndex,
                        xRatio: target.xRatio,
                        yRatio: target.yRatio,
                        widthRatio: target.widthRatio,
                        heightRatio: target.heightRatio,
                        mode: result.mode,
                        imageDataUrl: result.imageDataUrl,
                        typedText: result.typedText,
                        fontStyle: result.fontStyle,
                        signedAt: iso
                    )
                    placements.removeAll { $0.slotId == target.slotId }
                    placements.append(placement)
                    isFreePlaceMode = false
                }
            }
        }
    }

    private var toolbarBar: some View {
        HStack(spacing: 10) {
            Button {
                if currentPageIndex > 0 { currentPageIndex -= 1 }
            } label: {
                Image(systemName: "chevron.left")
            }
            .disabled(currentPageIndex <= 0)

            Text("\(currentPageIndex + 1) / \(pageCount)")
                .font(.caption.monospacedDigit().weight(.semibold))

            Button {
                if currentPageIndex + 1 < pageCount { currentPageIndex += 1 }
            } label: {
                Image(systemName: "chevron.right")
            }
            .disabled(currentPageIndex + 1 >= pageCount)

            Spacer()

            if refFile.allowRespondentFreeSign == true || refFile.respondentSlots.isEmpty {
                Button {
                    isFreePlaceMode.toggle()
                } label: {
                    Label(isFreePlaceMode ? "配置先をタップ" : "自由に署名追加", systemImage: "plus.viewfinder")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(isFreePlaceMode ? .white : AppTheme.primary)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(isFreePlaceMode ? AppTheme.primary : AppTheme.primarySoft)
                        .clipShape(Capsule())
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(Color.white)
        .overlay(Divider(), alignment: .bottom)
    }

    private func pdfCanvas(page: PDFPage) -> some View {
        let bounds = page.bounds(for: .mediaBox)
        let aspect = max(0.3, bounds.width / max(1, bounds.height))

        return GeometryReader { geo in
            let renderW = max(240, geo.size.width - 24)
            let renderH = renderW / aspect
            let pageImage = page.thumbnail(of: CGSize(width: renderW * 2, height: renderH * 2), for: .mediaBox)

            ScrollView([.vertical]) {
                ZStack(alignment: .topLeading) {
                    Image(uiImage: pageImage)
                        .resizable()
                        .frame(width: renderW, height: renderH)
                        .background(Color.white)
                        .shadow(color: .black.opacity(0.08), radius: 6, y: 2)
                        .contentShape(Rectangle())
                        .onTapGesture { location in
                            guard isFreePlaceMode else { return }
                            let wRatio = 0.28
                            let hRatio = 0.085
                            let xRatio = min(max(0.01, (location.x / renderW) - wRatio / 2), 1.0 - wRatio - 0.01)
                            let yRatio = min(max(0.01, (location.y / renderH) - hRatio / 2), 1.0 - hRatio - 0.01)
                            let id = "free-\(UUID().uuidString.prefix(8))"
                            activeSlotForSigning = SigningTarget(
                                id: id,
                                slotId: id,
                                label: "自由署名",
                                pageIndex: currentPageIndex,
                                xRatio: xRatio,
                                yRatio: yRatio,
                                widthRatio: wRatio,
                                heightRatio: hRatio
                            )
                        }

                    // Preset slots
                    ForEach(presetSlotsOnPage) { slot in
                        let placed = placements.first { $0.slotId == slot.id }
                        let boxW = slot.widthRatio * renderW
                        let boxH = slot.heightRatio * renderH
                        let boxX = slot.xRatio * renderW
                        let boxY = slot.yRatio * renderH

                        Button {
                            activeSlotForSigning = SigningTarget(
                                id: slot.id,
                                slotId: slot.id,
                                label: slot.label ?? "署名欄",
                                pageIndex: slot.pageIndex,
                                xRatio: slot.xRatio,
                                yRatio: slot.yRatio,
                                widthRatio: slot.widthRatio,
                                heightRatio: slot.heightRatio
                            )
                        } label: {
                            ZStack {
                                RoundedRectangle(cornerRadius: 4)
                                    .fill(placed != nil ? Color.clear : AppTheme.primary.opacity(0.10))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 4)
                                            .stroke(
                                                placed != nil ? AppTheme.success.opacity(0.6) : AppTheme.primary,
                                                style: StrokeStyle(lineWidth: 1.5, dash: placed != nil ? [] : [4, 3])
                                            )
                                    )
                                if let placed, let img = UIImage.fromDataURL(placed.imageDataUrl) {
                                    Image(uiImage: img)
                                        .resizable()
                                        .scaledToFit()
                                        .padding(2)
                                } else {
                                    Text(slot.label ?? "ここをタップして署名")
                                        .font(.system(size: max(9, min(12, boxH * 0.35)), weight: .semibold))
                                        .foregroundStyle(AppTheme.primary)
                                        .lineLimit(1)
                                        .minimumScaleFactor(0.5)
                                        .padding(2)
                                }
                            }
                            .frame(width: boxW, height: boxH)
                        }
                        .buttonStyle(.plain)
                        .offset(x: boxX, y: boxY)
                    }

                    // Custom free-placed signatures
                    ForEach(customPlacementsOnPage) { placed in
                        let boxW = placed.widthRatio * renderW
                        let boxH = placed.heightRatio * renderH
                        let boxX = placed.xRatio * renderW
                        let boxY = placed.yRatio * renderH

                        ZStack(alignment: .topTrailing) {
                            if let img = UIImage.fromDataURL(placed.imageDataUrl) {
                                Image(uiImage: img)
                                    .resizable()
                                    .scaledToFit()
                                    .frame(width: boxW, height: boxH)
                                    .background(AppTheme.primary.opacity(0.05))
                                    .overlay(RoundedRectangle(cornerRadius: 4).stroke(AppTheme.primary, lineWidth: 1))
                            }
                            Button {
                                placements.removeAll { $0.slotId == placed.slotId }
                            } label: {
                                Image(systemName: "xmark.circle.fill")
                                    .font(.caption)
                                    .foregroundStyle(AppTheme.danger)
                                    .background(Color.white.clipShape(Circle()))
                            }
                            .offset(x: 6, y: -6)
                        }
                        .offset(x: boxX, y: boxY)
                    }
                }
                .frame(width: renderW, height: renderH)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 12)
            }
        }
    }

    private var slotQuickJumpBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(refFile.respondentSlots) { slot in
                    let done = placements.contains { $0.slotId == slot.id }
                    Button {
                        currentPageIndex = min(max(0, slot.pageIndex), pageCount - 1)
                        activeSlotForSigning = SigningTarget(
                            id: slot.id,
                            slotId: slot.id,
                            label: slot.label ?? "署名欄",
                            pageIndex: slot.pageIndex,
                            xRatio: slot.xRatio,
                            yRatio: slot.yRatio,
                            widthRatio: slot.widthRatio,
                            heightRatio: slot.heightRatio
                        )
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: done ? "checkmark.circle.fill" : "pencil.circle")
                            Text("\(slot.label ?? "署名") (P\(slot.pageIndex + 1))")
                        }
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(done ? AppTheme.success : AppTheme.primary)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(done ? AppTheme.successSoft : AppTheme.primarySoft)
                        .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
        }
        .background(Color.white)
        .overlay(Divider(), alignment: .top)
    }

    private func loadPdf() async {
        isLoading = true
        loadError = nil
        do {
            let path = appState.apiClient.publicReferenceFilePath(slug: slug, fileId: refFile.id)
            let data = try await appState.apiClient.downloadData(path: path, authenticated: false)
            if let doc = PDFDocument(data: data) {
                pdfDocument = doc
            } else {
                loadError = "PDFファイルの解析に失敗しました。"
            }
        } catch {
            loadError = error.localizedDescription
        }
        isLoading = false
    }
}
