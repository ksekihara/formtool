import SwiftUI
import UIKit

struct SignatureResult {
    let mode: String // "draw" | "type"
    let imageDataUrl: String
    let typedText: String?
    let fontStyle: SignatureFontStyle?
}

struct SignaturePadSheet: View {
    let title: String
    let allowedMode: SignatureMode
    let onSave: (SignatureResult) -> Void

    @Environment(\.dismiss) private var dismiss

    @State private var selectedMode: InputMode = .draw
    @State private var strokes: [[CGPoint]] = []
    @State private var currentStroke: [CGPoint] = []
    @State private var inkColor: InkColor = .black

    @State private var typedText: String = ""
    @State private var fontStyle: SignatureFontStyle = .mincho

    enum InputMode: String, CaseIterable, Identifiable {
        case draw = "手書き"
        case type = "テキスト入力"

        var id: String { rawValue }
    }

    enum InkColor: String, CaseIterable, Identifiable {
        case black = "黒"
        case navy = "濃紺"

        var id: String { rawValue }

        var uiColor: UIColor {
            switch self {
            case .black: return UIColor(red: 15/255, green: 23/255, blue: 42/255, alpha: 1)
            case .navy: return UIColor(red: 0/255, green: 72/255, blue: 140/255, alpha: 1)
            }
        }

        var color: Color { Color(uiColor: uiColor) }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                if allowedMode == .both {
                    Picker("入力方法", selection: $selectedMode) {
                        ForEach(InputMode.allCases) { m in
                            Text(m.rawValue).tag(m)
                        }
                    }
                    .pickerStyle(.segmented)
                }

                if selectedMode == .draw {
                    drawCanvasSection
                } else {
                    typedSection
                }

                Spacer()
            }
            .padding(16)
            .background(AppTheme.background)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .onAppear {
                if allowedMode == .type { selectedMode = .type }
                else { selectedMode = .draw }
            }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("キャンセル") { dismiss() }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("確定") {
                        commitSignature()
                    }
                    .fontWeight(.semibold)
                    .disabled(!canSave)
                }
            }
        }
    }

    private var canSave: Bool {
        if selectedMode == .draw {
            return !strokes.isEmpty
        }
        return !typedText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var drawCanvasSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("指またはApple Pencilで枠内にサインしてください")
                    .font(.caption)
                    .foregroundStyle(AppTheme.textSecondary)
                Spacer()
                HStack(spacing: 8) {
                    ForEach(InkColor.allCases) { item in
                        Button {
                            inkColor = item
                        } label: {
                            Circle()
                                .fill(item.color)
                                .frame(width: 22, height: 22)
                                .overlay(
                                    Circle()
                                        .stroke(inkColor == item ? AppTheme.primary : Color.clear, lineWidth: 2)
                                        .padding(-3)
                                )
                        }
                    }
                }
            }

            GeometryReader { geo in
                ZStack {
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .fill(Color.white)
                        .overlay(
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .stroke(AppTheme.border, lineWidth: 1.5)
                        )

                    Canvas { context, size in
                        let guideY = size.height * 0.72
                        var guide = Path()
                        guide.move(to: CGPoint(x: 24, y: guideY))
                        guide.addLine(to: CGPoint(x: size.width - 24, y: guideY))
                        context.stroke(
                            guide,
                            with: .color(Color.gray.opacity(0.25)),
                            style: StrokeStyle(lineWidth: 1, dash: [4, 4])
                        )

                        for stroke in strokes + [currentStroke] {
                            guard stroke.count > 1 else { continue }
                            var path = Path()
                            path.move(to: stroke[0])
                            for pt in stroke.dropFirst() {
                                path.addLine(to: pt)
                            }
                            context.stroke(
                                path,
                                with: .color(inkColor.color),
                                style: StrokeStyle(lineWidth: 3.2, lineCap: .round, lineJoin: .round)
                            )
                        }
                    }
                    .contentShape(Rectangle())
                    .gesture(
                        DragGesture(minimumDistance: 0)
                            .onChanged { value in
                                let pt = CGPoint(
                                    x: min(max(0, value.location.x), geo.size.width),
                                    y: min(max(0, value.location.y), geo.size.height)
                                )
                                currentStroke.append(pt)
                            }
                            .onEnded { _ in
                                if currentStroke.count > 1 {
                                    strokes.append(currentStroke)
                                }
                                currentStroke = []
                            }
                    )
                }
            }
            .frame(height: 210)

            HStack {
                Button("1画戻す") {
                    if !strokes.isEmpty { strokes.removeLast() }
                }
                .buttonStyle(SecondaryButtonStyle())
                .disabled(strokes.isEmpty)

                Button("クリア") {
                    strokes.removeAll()
                    currentStroke.removeAll()
                }
                .buttonStyle(SecondaryButtonStyle())
                .disabled(strokes.isEmpty)
                Spacer()
            }
        }
    }

    private var typedSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 6) {
                Text("氏名（署名テキスト）")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(AppTheme.textSecondary)
                TextField("例: 山田 太郎", text: $typedText)
                    .padding(12)
                    .background(Color.white)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(AppTheme.border, lineWidth: 1))
            }

            VStack(alignment: .leading, spacing: 6) {
                Text("書体")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(AppTheme.textSecondary)
                Picker("書体", selection: $fontStyle) {
                    ForEach(SignatureFontStyle.allCases) { style in
                        Text(style.displayLabel).tag(style)
                    }
                }
                .pickerStyle(.segmented)
            }

            ZStack {
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(Color.white)
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(AppTheme.border, lineWidth: 1))
                Text(typedText.trimmingCharacters(in: .whitespaces).isEmpty ? "プレビュー" : typedText)
                    .font(Font(resolveUIFont(style: fontStyle, size: 38)))
                    .foregroundStyle(
                        typedText.trimmingCharacters(in: .whitespaces).isEmpty
                            ? Color.gray.opacity(0.35)
                            : inkColor.color
                    )
                    .lineLimit(2)
                    .minimumScaleFactor(0.4)
                    .padding(.horizontal, 16)
            }
            .frame(height: 150)
        }
    }

    private func resolveUIFont(style: SignatureFontStyle, size: CGFloat) -> UIFont {
        switch style {
        case .mincho:
            return UIFont(name: "HiraginoMinchoProN-W6", size: size)
                ?? UIFont(name: "HiraMinProN-W6", size: size)
                ?? UIFont.systemFont(ofSize: size, weight: .semibold)
        case .gothic:
            return UIFont(name: "HiraginoSans-W6", size: size)
                ?? UIFont.systemFont(ofSize: size, weight: .bold)
        case .script:
            return UIFont(name: "SnellRoundhand-Bold", size: size * 1.15)
                ?? UIFont.italicSystemFont(ofSize: size)
        }
    }

    private func commitSignature() {
        if selectedMode == .draw {
            guard let img = renderDrawnSignature(), let dataURL = img.toPNGDataURL() else { return }
            onSave(SignatureResult(mode: "draw", imageDataUrl: dataURL, typedText: nil, fontStyle: nil))
            dismiss()
        } else {
            let trimmed = typedText.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty, let img = renderTypedSignature(trimmed), let dataURL = img.toPNGDataURL() else { return }
            onSave(SignatureResult(mode: "type", imageDataUrl: dataURL, typedText: trimmed, fontStyle: fontStyle))
            dismiss()
        }
    }

    private func renderDrawnSignature() -> UIImage? {
        let allPoints = strokes.flatMap { $0 }
        guard let minX = allPoints.map(\.x).min(),
              let maxX = allPoints.map(\.x).max(),
              let minY = allPoints.map(\.y).min(),
              let maxY = allPoints.map(\.y).max() else {
            return nil
        }

        let padding: CGFloat = 18
        let contentW = max(120, maxX - minX + padding * 2)
        let contentH = max(60, maxY - minY + padding * 2)
        let size = CGSize(width: contentW, height: contentH)

        let format = UIGraphicsImageRendererFormat()
        format.opaque = false
        format.scale = 2

        return UIGraphicsImageRenderer(size: size, format: format).image { ctx in
            let cg = ctx.cgContext
            cg.setStrokeColor(inkColor.uiColor.cgColor)
            cg.setLineWidth(4.0)
            cg.setLineCap(.round)
            cg.setLineJoin(.round)

            for stroke in strokes where stroke.count > 1 {
                cg.beginPath()
                cg.move(to: CGPoint(x: stroke[0].x - minX + padding, y: stroke[0].y - minY + padding))
                for pt in stroke.dropFirst() {
                    cg.addLine(to: CGPoint(x: pt.x - minX + padding, y: pt.y - minY + padding))
                }
                cg.strokePath()
            }
        }
    }

    private func renderTypedSignature(_ text: String) -> UIImage? {
        let font = resolveUIFont(style: fontStyle, size: 72)
        let attributes: [NSAttributedString.Key: Any] = [
            .font: font,
            .foregroundColor: inkColor.uiColor,
        ]
        let textSize = (text as NSString).size(withAttributes: attributes)
        let padX: CGFloat = 28
        let padY: CGFloat = 18
        let size = CGSize(width: max(220, ceil(textSize.width) + padX * 2), height: max(92, ceil(textSize.height) + padY * 2))

        let format = UIGraphicsImageRendererFormat()
        format.opaque = false
        format.scale = 2

        return UIGraphicsImageRenderer(size: size, format: format).image { _ in
            let drawOrigin = CGPoint(
                x: (size.width - textSize.width) / 2,
                y: (size.height - textSize.height) / 2
            )
            (text as NSString).draw(at: drawOrigin, withAttributes: attributes)
        }
    }
}
