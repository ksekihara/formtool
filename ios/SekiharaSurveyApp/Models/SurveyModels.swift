import Foundation

// MARK: - Core Enums

enum SurveyStatus: String, Codable, CaseIterable, Identifiable {
    case draft
    case published
    case closed

    var id: String { rawValue }

    var displayLabel: String {
        switch self {
        case .draft: return "下書き"
        case .published: return "公開中"
        case .closed: return "受付終了"
        }
    }
}

enum SurveyFormMode: String, Codable {
    case survey
    case paymentOnly = "payment_only"
}

enum SupportedCurrency: String, Codable {
    case jpy
    case usd
}

enum SurveyPaymentStatus: String, Codable {
    case pending
    case paid
    case failed
    case cancelled
    case refunded

    var displayLabel: String {
        switch self {
        case .pending: return "未決済"
        case .paid: return "支払済"
        case .failed: return "失敗"
        case .cancelled: return "キャンセル"
        case .refunded: return "返金済"
        }
    }
}

enum CanonicalQuestionType: String, Codable {
    case fullName = "full_name"
    case email
    case shortText = "short_text"
    case paragraph
    case radio
    case checkbox
    case dropdown
    case linearScale = "linear_scale"
    case iconRating = "icon_rating"
    case choiceGrid = "choice_grid"
    case checkboxGrid = "checkbox_grid"
    case date
    case time
    case fileUpload = "file_upload"
    case signature

    init(rawType: String) {
        switch rawType {
        case "full_name": self = .fullName
        case "email": self = .email
        case "short_text", "text": self = .shortText
        case "paragraph": self = .paragraph
        case "radio", "single_choice": self = .radio
        case "checkbox", "multiple_choice": self = .checkbox
        case "dropdown": self = .dropdown
        case "linear_scale": self = .linearScale
        case "icon_rating", "rating": self = .iconRating
        case "choice_grid": self = .choiceGrid
        case "checkbox_grid": self = .checkboxGrid
        case "date": self = .date
        case "time": self = .time
        case "file_upload": self = .fileUpload
        case "signature": self = .signature
        default: self = .shortText
        }
    }
}

enum TextFormatRule: String, Codable {
    case any, email, number, url
}

enum RatingIconType: String, Codable {
    case star, heart, thumb
}

enum TimeMode: String, Codable {
    case time, duration
}

enum AllowedFileCategory: String, Codable {
    case image, pdf, document, spreadsheet, any
}

enum SignatureMode: String, Codable {
    case both, draw, type
}

enum SignatureFontStyle: String, Codable, CaseIterable, Identifiable {
    case mincho, gothic, script

    var id: String { rawValue }

    var displayLabel: String {
        switch self {
        case .mincho: return "明朝体"
        case .gothic: return "ゴシック体"
        case .script: return "筆記体"
        }
    }
}

enum SealPosition: String, Codable, CaseIterable, Identifiable {
    case bottomRight = "bottom-right"
    case topRight = "top-right"

    var id: String { rawValue }

    var displayLabel: String {
        switch self {
        case .bottomRight: return "右下"
        case .topRight: return "右上"
        }
    }
}

enum ReferenceSealPosition: String, Codable {
    case lastPageBottomRight = "last-page-bottom-right"
    case firstPageTopRight = "first-page-top-right"
    case allPagesBottomRight = "all-pages-bottom-right"
}

enum PdfSignatureSlotKind: String, Codable {
    case respondentSignature = "respondent_signature"
    case issuerSignature = "issuer_signature"
    case issuerSeal = "issuer_seal"
}

enum AdminUserRole: String, Codable {
    case owner
    case admin

    var displayLabel: String {
        switch self {
        case .owner: return "オーナー"
        case .admin: return "管理者"
        }
    }
}

enum AuthMode: String, Codable {
    case env
    case claimed
    case cfAccess = "cf-access"
    case unclaimed
}

// MARK: - Auth & Users

struct AuthStatus: Codable {
    let configured: Bool
    let authenticated: Bool
    let authMode: AuthMode
    let userId: String?
    let userEmail: String?
    let userRole: AdminUserRole?
    let displayName: String?
    let avatarUrl: String?
    let initialEmail: String?
    let storageMode: String?
    let storageWarning: String?
}

struct AuthTokenResponse: Codable {
    let token: String
    let authMode: String
    let userEmail: String
    let userRole: AdminUserRole
}

struct AdminUserView: Codable, Identifiable {
    let id: String
    let email: String
    let displayName: String
    let avatarUrl: String?
    let role: AdminUserRole
    let isActive: Bool
    let createdAt: String
    let updatedAt: String
    let lastLoginAt: String?
}

struct ProfileUpdateResponse: Codable {
    let user: AdminUserView
}

struct AdminUsersListResponse: Codable {
    let users: [AdminUserView]
    let currentUserId: String?
    let currentUserEmail: String?
}

// MARK: - Survey Definition

struct SurveySection: Codable, Identifiable, Hashable {
    let id: String
    let title: String
    let description: String?
    let nextSectionId: String?
}

struct Question: Codable, Identifiable, Hashable {
    let id: String
    let sectionId: String?
    let type: String
    let label: String
    let description: String?
    let required: Bool

    let placeholder: String?
    let textFormat: TextFormatRule?
    let minLength: Int?
    let maxLength: Int?
    let minNumber: Double?
    let maxNumber: Double?

    let options: [String]?
    let allowOther: Bool?
    let minSelect: Int?
    let maxSelect: Int?
    let nextSectionMap: [String: String]?

    let minRating: Int?
    let maxRating: Int?
    let minLabel: String?
    let maxLabel: String?
    let ratingIcon: RatingIconType?

    let rows: [String]?
    let columns: [String]?
    let limitOnePerColumn: Bool?

    let includeYear: Bool?
    let includeTime: Bool?
    let timeMode: TimeMode?

    let allowedFileTypes: [AllowedFileCategory]?
    let maxFiles: Int?
    let maxFileSizeMb: Int?

    let signatureMode: SignatureMode?

    var canonicalType: CanonicalQuestionType {
        CanonicalQuestionType(rawType: type)
    }
}

struct SurveyNotificationConfig: Codable, Hashable {
    let enabled: Bool
    let recipientEmails: [String]
    let sendRespondentCopy: Bool?
    let emailFormat: String?
}

struct SurveyPaymentConfig: Codable, Hashable {
    let enabled: Bool
    let amount: Int
    let currency: SupportedCurrency
    let itemName: String
    let taxRatePercent: Int
    let issueReceipt: Bool
    let sendReceiptEmail: Bool?
    let showPayerName: Bool?
}

struct PublicPaymentConfig: Codable, Hashable {
    let enabled: Bool
    let amount: Int
    let currency: SupportedCurrency
    let itemName: String
    let taxRatePercent: Int
    let issueReceipt: Bool
    let sendReceiptEmail: Bool?
    let showPayerName: Bool?
    let stripeConfigured: Bool?
    let publishableKey: String?
    let payerRequired: Bool?
}

struct SurveySecurityConfig: Codable, Hashable {
    let turnstileMode: String
}

struct PdfSignatureSlot: Codable, Identifiable, Hashable {
    let id: String
    let kind: PdfSignatureSlotKind
    let label: String?
    let pageIndex: Int
    let xRatio: Double
    let yRatio: Double
    let widthRatio: Double
    let heightRatio: Double
    let required: Bool?
}

struct SignedPdfSignaturePlacement: Codable, Identifiable, Hashable {
    var id: String { slotId }
    let slotId: String
    let label: String?
    let pageIndex: Int
    let xRatio: Double
    let yRatio: Double
    let widthRatio: Double
    let heightRatio: Double
    let mode: String
    let imageDataUrl: String
    let typedText: String?
    let fontStyle: SignatureFontStyle?
    let signedAt: String
}

struct SignedPdfDocumentRecord: Codable, Identifiable, Hashable {
    var id: String { fileId }
    let fileId: String
    let fileName: stringOrEmpty
    let signedAt: String
    let signatures: [SignedPdfSignaturePlacement]
}

typealias stringOrEmpty = String

struct SurveyReferenceFile: Codable, Identifiable, Hashable {
    let id: String
    let fileName: String
    let mimeType: String
    let fileSize: Int
    let stampSeal: Bool
    let sealPosition: ReferenceSealPosition?
    let attachToEmail: Bool?
    let uploadedAt: String
    let signatureSlots: [PdfSignatureSlot]?
    let allowRespondentDirectSign: Bool?
    let allowRespondentFreeSign: Bool?

    var isPDF: Bool {
        mimeType.lowercased() == "application/pdf" || fileName.lowercased().hasSuffix(".pdf")
    }

    var respondentSlots: [PdfSignatureSlot] {
        (signatureSlots ?? []).filter { $0.kind == .respondentSignature }
    }

    var supportsDirectSign: Bool {
        guard isPDF else { return false }
        if allowRespondentDirectSign == true { return true }
        if allowRespondentFreeSign == true { return true }
        return !respondentSlots.isEmpty
    }
}

struct ReceiptIssuerInfo: Codable, Hashable {
    var name: String
    var address: String
    var phone: String?
    var registrationNumber: String?
    var sealImageDataUrl: String?
    var signatureImageDataUrl: String?
    var sealPosition: SealPosition?
}

struct DocumentSealSettingsView: Codable {
    let sealImageDataUrl: String?
    let signatureImageDataUrl: String?
    let sealPosition: SealPosition
    let issuer: ReceiptIssuerInfo
    let updatedAt: String?
}

struct DocumentSealSettingsResponse: Codable {
    let settings: DocumentSealSettingsView
}

struct DocumentSealUpdatePayload: Codable {
    var sealImageDataUrl: String?
    var clearSealImage: Bool?
    var signatureImageDataUrl: String?
    var clearSignatureImage: Bool?
    var sealPosition: SealPosition?
    var issuer: ReceiptIssuerInfo?
}

struct SurveyCollaboratorPermissions: Codable, Hashable {
    let canEdit: Bool
    let canViewResults: Bool
    let canManageShare: Bool
    let canDelete: Bool?
}

struct Survey: Codable, Identifiable, Hashable {
    let id: String
    let slug: String
    let title: String
    let description: String
    let formMode: SurveyFormMode?
    let sections: [SurveySection]?
    let questions: [Question]
    let referenceFiles: [SurveyReferenceFile]?
    let notification: SurveyNotificationConfig?
    let payment: SurveyPaymentConfig?
    let security: SurveySecurityConfig?
    let status: SurveyStatus
    let closesAt: String?
    let createdAt: String
    let updatedAt: String
    let publishedAt: String?
    let hasUnpublishedChanges: Bool?
    let publishedStatus: SurveyStatus?
    let publishedSlug: String?
    let responseCount: Int?
    let collaboratorCount: Int?
    let myCollaboratorRole: String?
    let myPermissions: SurveyCollaboratorPermissions?
}

struct SurveyListResponse: Codable {
    let surveys: [Survey]
}

struct SurveyDetailResponse: Codable {
    let survey: Survey
}

struct SurveyStatusUpdateResponse: Codable {
    let id: String
    let status: SurveyStatus
    let updatedAt: String
}

struct OkResponse: Codable {
    let ok: Bool?
    let deleted: Bool?
}

struct BulkDeleteResponse: Codable {
    let deletedCount: Int
}

// MARK: - Answers (Heterogeneous Union)

struct OtherChoiceAnswer: Codable, Hashable {
    let selected: String
    let otherText: String?
}

struct OtherMultiChoiceAnswer: Codable, Hashable {
    let selected: [String]
    let otherText: String?
}

struct UploadedFileItem: Codable, Hashable, Identifiable {
    let id: String?
    let uploadToken: String?
    let fileUrl: String?
    let name: String
    let type: String
    let size: Int
    let dataUrl: String?

    var stableId: String {
        id ?? name + "-\(size)"
    }
}

struct SignatureAnswerValue: Codable, Hashable {
    let mode: String
    let imageDataUrl: String
    let typedText: String?
    let fontStyle: SignatureFontStyle?
    let signedAt: String
}

enum AnswerValue: Codable, Hashable {
    case string(String)
    case number(Double)
    case stringArray([String])
    case otherChoice(OtherChoiceAnswer)
    case otherMultiChoice(OtherMultiChoiceAnswer)
    case gridSingle([String: String])
    case gridMulti([String: [String]])
    case files([UploadedFileItem])
    case signature(SignatureAnswerValue)
    case none

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .none
            return
        }
        if let str = try? container.decode(String.self) {
            self = .string(str)
            return
        }
        if let num = try? container.decode(Double.self) {
            self = .number(num)
            return
        }
        if let boolVal = try? container.decode(Bool.self) {
            self = .string(boolVal ? "true" : "false")
            return
        }
        if let strings = try? container.decode([String].self) {
            self = .stringArray(strings)
            return
        }
        if let files = try? container.decode([UploadedFileItem].self) {
            self = .files(files)
            return
        }
        if let sig = try? container.decode(SignatureAnswerValue.self) {
            self = .signature(sig)
            return
        }
        if let rawDict = try? container.decode([String: JSONValue].self) {
            let keys = Set(rawDict.keys)
            if keys.contains("selected") && keys.isSubset(of: ["selected", "otherText"]) {
                if let multi = try? container.decode(OtherMultiChoiceAnswer.self) {
                    self = .otherMultiChoice(multi)
                    return
                }
                if let single = try? container.decode(OtherChoiceAnswer.self) {
                    self = .otherChoice(single)
                    return
                }
            }
            if let multiGrid = try? container.decode([String: [String]].self) {
                self = .gridMulti(multiGrid)
                return
            }
            if let singleGrid = try? container.decode([String: String].self) {
                self = .gridSingle(singleGrid)
                return
            }
        }
        self = .none
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let v): try container.encode(v)
        case .number(let v): try container.encode(v)
        case .stringArray(let v): try container.encode(v)
        case .otherChoice(let v): try container.encode(v)
        case .otherMultiChoice(let v): try container.encode(v)
        case .gridSingle(let v): try container.encode(v)
        case .gridMulti(let v): try container.encode(v)
        case .files(let v): try container.encode(v)
        case .signature(let v): try container.encode(v)
        case .none: try container.encodeNil()
        }
    }

    var displayText: String {
        switch self {
        case .string(let v):
            return v
        case .number(let v):
            return v.truncatingRemainder(dividingBy: 1) == 0 ? String(Int(v)) : String(v)
        case .stringArray(let arr):
            return arr.joined(separator: "、")
        case .otherChoice(let v):
            if let other = v.otherText, !other.isEmpty {
                return "\(v.selected): \(other)"
            }
            return v.selected
        case .otherMultiChoice(let v):
            var parts = v.selected
            if let other = v.otherText, !other.isEmpty {
                parts.append("その他: \(other)")
            }
            return parts.joined(separator: "、")
        case .gridSingle(let dict):
            return dict.sorted(by: { $0.key < $1.key }).map { "\($0.key): \($0.value)" }.joined(separator: " / ")
        case .gridMulti(let dict):
            return dict.sorted(by: { $0.key < $1.key }).map { "\($0.key): \($0.value.joined(separator: ", "))" }.joined(separator: " / ")
        case .files(let list):
            return list.map(\.name).joined(separator: "、")
        case .signature(let sig):
            if let typed = sig.typedText, !typed.isEmpty {
                return "署名済（\(typed)）"
            }
            return sig.mode == "draw" ? "手書き署名済" : "電子署名済"
        case .none:
            return ""
        }
    }
}

private enum JSONValue: Decodable {
    case string(String)
    case number(Double)
    case bool(Bool)
    case array([JSONValue])
    case object([String: JSONValue])
    case null

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() { self = .null }
        else if let s = try? container.decode(String.self) { self = .string(s) }
        else if let n = try? container.decode(Double.self) { self = .number(n) }
        else if let b = try? container.decode(Bool.self) { self = .bool(b) }
        else if let a = try? container.decode([JSONValue].self) { self = .array(a) }
        else if let o = try? container.decode([String: JSONValue].self) { self = .object(o) }
        else { self = .null }
    }
}

// MARK: - Responses & Analytics

struct ResponsePaymentSummary: Codable, Hashable {
    let id: String
    let status: SurveyPaymentStatus
    let amount: Int
    let currency: SupportedCurrency
    let taxRatePercent: Int
    let itemName: String
    let receiptNumber: String
    let customerName: String?
    let customerEmail: String?
    let paidAt: String?
    let receiptEmailSentAt: String?
    let issuer: ReceiptIssuerInfo?
}

struct SurveyResponseRecord: Codable, Identifiable, Hashable {
    let id: String
    let surveyId: String
    let answers: [String: AnswerValue]
    let submittedAt: String
    let userAgentOrMeta: String?
    let payment: ResponsePaymentSummary?
    let signedDocuments: [SignedPdfDocumentRecord]?
}

struct ChoiceCount: Codable, Identifiable {
    var id: String { label }
    let label: String
    let count: Int
    let percentage: Double
}

struct RatingDistributionItem: Codable, Identifiable {
    var id: Int { value }
    let value: Int
    let count: Int
    let percentage: Double
}

struct TextAnswerItem: Codable, Identifiable {
    var id: String { "\(responseId)-\(submittedAt)-\(value.prefix(16))" }
    let responseId: String
    let submittedAt: String
    let value: String
}

struct GridRowStat: Codable, Identifiable {
    var id: String { rowLabel }
    let rowLabel: String
    let total: Int
    let cells: [GridCellStat]
}

struct GridCellStat: Codable, Identifiable {
    var id: String { columnLabel }
    let columnLabel: String
    let count: Int
    let percentage: Double
}

struct FileAnswerItem: Codable, Identifiable {
    var id: String { "\(responseId)-\(submittedAt)" }
    let responseId: String
    let submittedAt: String
    let files: [UploadedFileItem]
}

struct SignatureAnswerItem: Codable, Identifiable {
    var id: String { "\(responseId)-\(submittedAt)" }
    let responseId: String
    let submittedAt: String
    let signature: SignatureAnswerValue
}

struct QuestionAnalytics: Codable, Identifiable {
    var id: String { questionId }
    let questionId: stringOrEmpty
    let label: String
    let type: String
    let answeredCount: Int
    let choiceCounts: [ChoiceCount]?
    let otherTexts: [TextAnswerItem]?
    let ratingAverage: Double?
    let ratingMedian: Double?
    let ratingStdDev: Double?
    let topTwoBoxPct: Double?
    let ratingDistribution: [RatingDistributionItem]?
    let gridStats: [GridRowStat]?
    let textAnswers: [TextAnswerItem]?
    let fileAnswers: [FileAnswerItem]?
    let signatureAnswers: [SignatureAnswerItem]?

    var canonicalType: CanonicalQuestionType {
        CanonicalQuestionType(rawType: type)
    }
}

struct DailyTrendPoint: Codable, Identifiable {
    var id: String { date }
    let date: String
    let count: Int
}

struct PaymentStats: Codable {
    let paidCount: Int
    let totalPaidByCurrency: [String: Int]?
}

struct SurveyAnalyticsPayload: Codable {
    let survey: Survey
    let totalResponses: Int
    let lastSubmittedAt: String?
    let dailyTrend: [DailyTrendPoint]
    let questions: [QuestionAnalytics]
    let responses: [SurveyResponseRecord]
    let paymentStats: PaymentStats?
}

// MARK: - Public Survey & Submissions

struct PublicSurveyInfo: Codable {
    let id: String
    let slug: String
    let title: String
    let description: String
    let formMode: SurveyFormMode?
    let status: SurveyStatus
    let closesAt: String?
    let sections: [SurveySection]
    let questions: [Question]
    let referenceFiles: [SurveyReferenceFile]?
    let hasElectronicSeal: Bool?
    let issuer: ReceiptIssuerInfo?
    let allowRespondentCopy: Bool?
    let turnstileSiteKey: String?
    let payment: PublicPaymentConfig?
}

struct PublicSurveyAvailability: Codable {
    let available: Bool
    let reason: String
    let survey: PublicSurveyInfo
}

struct UploadInitResponse: Codable {
    let fileId: String
    let chunkSize: Int
    let totalChunks: Int
    let uploadToken: String
}

struct SubmitSurveyPayload: Encodable {
    let answers: [String: AnswerValue]
    let copyEmail: String?
    let payer: SubmitPayerInfo?
    let signedDocuments: [SignedPdfDocumentRecord]?
}

struct SubmitPayerInfo: Encodable {
    let name: String?
    let email: String?
}

struct SubmitSurveyResponse: Codable {
    let id: String
    let surveyId: String
    let submittedAt: String
    let copyRequested: Bool?
    let paymentRequired: Bool?
    let checkoutUrl: String?
    let receiptToken: String?
    let payment: ResponsePaymentSummary?
}

// MARK: - QR Verification

struct QrVerifiedDocumentInfo: Codable {
    let id: String
    let fileName: String
    let mimeType: String
    let fileSize: Int
    let uploadedAt: String
    let kind: String
    let stampedWithSeal: Bool?
    let responseId: String?
    let fileUrl: String

    var isPDF: Bool {
        mimeType.lowercased() == "application/pdf" || fileName.lowercased().hasSuffix(".pdf")
    }
}

enum QrVerificationResult: Decodable {
    case response(matchedBy: String, matchedCode: String, survey: Survey, response: SurveyResponseRecord)
    case report(matchedBy: String, matchedCode: String, analytics: SurveyAnalyticsPayload)
    case document(matchedBy: String, matchedCode: String, survey: Survey, document: QrVerifiedDocumentInfo, response: SurveyResponseRecord?)

    enum CodingKeys: String, CodingKey {
        case targetType
        case matchedBy
        case matchedCode
        case survey
        case response
        case analytics
        case document
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let targetType = try container.decode(String.self, forKey: .targetType)
        let matchedBy = try container.decode(String.self, forKey: .matchedBy)
        let matchedCode = try container.decode(String.self, forKey: .matchedCode)

        switch targetType {
        case "response":
            let survey = try container.decode(Survey.self, forKey: .survey)
            let response = try container.decode(SurveyResponseRecord.self, forKey: .response)
            self = .response(matchedBy: matchedBy, matchedCode: matchedCode, survey: survey, response: response)
        case "report":
            let analytics = try container.decode(SurveyAnalyticsPayload.self, forKey: .analytics)
            self = .report(matchedBy: matchedBy, matchedCode: matchedCode, analytics: analytics)
        case "document":
            let survey = try container.decode(Survey.self, forKey: .survey)
            let doc = try container.decode(QrVerifiedDocumentInfo.self, forKey: .document)
            let response = try container.decodeIfPresent(SurveyResponseRecord.self, forKey: .response)
            self = .document(matchedBy: matchedBy, matchedCode: matchedCode, survey: survey, document: doc, response: response)
        default:
            throw DecodingError.dataCorruptedError(
                forKey: .targetType,
                in: container,
                debugDescription: "未対応の照合タイプです: \(targetType)"
            )
        }
    }

    var matchedCode: String {
        switch self {
        case .response(_, let code, _, _): return code
        case .report(_, let code, _): return code
        case .document(_, let code, _, _, _): return code
        }
    }

    var matchedByLabel: String {
        let raw: String
        switch self {
        case .response(let by, _, _, _): raw = by
        case .report(let by, _, _): raw = by
        case .document(let by, _, _, _, _): raw = by
        }
        switch raw {
        case "receipt_number": return "領収書番号"
        case "response_id": return "回答ID"
        case "payment_intent_id": return "決済ID"
        case "survey_id": return "フォームID"
        case "survey_slug": return "フォームスラッグ"
        case "reference_file_id": return "添付参照資料ID"
        case "uploaded_file_id": return "提出ファイルID"
        default: return raw
        }
    }
}
