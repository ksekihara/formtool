import Foundation

struct ApiError: LocalizedError {
    let message: String
    let statusCode: Int
    let fieldErrors: [String: String]?

    var errorDescription: String? { message }
}

private struct ErrorEnvelope: Decodable {
    let error: String?
    let fieldErrors: [String: String]?
}

final class ApiClient {
    let baseURL: String
    let token: String?

    private let session: URLSession
    private let decoder: JSONDecoder
    private let encoder: JSONEncoder

    init(baseURL: String, token: String?) {
        self.baseURL = AppTheme.sanitizeServerURL(baseURL)
        self.token = token

        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 30
        config.timeoutIntervalForResource = 120
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        self.session = URLSession(configuration: config)

        self.decoder = JSONDecoder()
        self.encoder = JSONEncoder()
    }

    private func makeURL(path: String) throws -> URL {
        if path.hasPrefix("http://") || path.hasPrefix("https://"), let absURL = URL(string: path) {
            return absURL
        }
        let normalizedPath = path.hasPrefix("/") ? path : "/" + path
        guard let url = URL(string: baseURL + normalizedPath) else {
            throw ApiError(message: "サーバーURLが正しくありません。", statusCode: 0, fieldErrors: nil)
        }
        return url
    }

    private func makeRequest(
        path: String,
        method: String = "GET",
        bodyData: Data? = nil,
        authenticated: Bool = true
    ) throws -> URLRequest {
        let url = try makeURL(path: path)
        var req = URLRequest(url: url)
        req.httpMethod = method
        if let bodyData {
            req.httpBody = bodyData
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        if authenticated, let token, !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        return req
    }

    private func perform<T: Decodable>(
        _ request: URLRequest,
        as type: T.Type
    ) async throws -> T {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw ApiError(
                message: "サーバーに接続できませんでした。URLや通信環境を確認してください。",
                statusCode: 0,
                fieldErrors: nil
            )
        }

        guard let http = response as? HTTPURLResponse else {
            throw ApiError(message: "不正なサーバー応答です。", statusCode: 0, fieldErrors: nil)
        }

        if !(200...299).contains(http.statusCode) {
            let envelope = try? decoder.decode(ErrorEnvelope.self, from: data)
            let msg: String
            if http.statusCode == 413 {
                msg = "送信データのサイズが大きすぎます。ファイルサイズをご確認ください。"
            } else if let serverMsg = envelope?.error, !serverMsg.isEmpty {
                msg = serverMsg
            } else {
                msg = "リクエストに失敗しました (\(http.statusCode))"
            }
            throw ApiError(message: msg, statusCode: http.statusCode, fieldErrors: envelope?.fieldErrors)
        }

        do {
            return try decoder.decode(T.self, from: data)
        } catch {
            throw ApiError(
                message: "データの解析に失敗しました（サーバーとのバージョン不一致の可能性があります）。",
                statusCode: http.statusCode,
                fieldErrors: nil
            )
        }
    }

    private func encoded<T: Encodable>(_ value: T) throws -> Data {
        try encoder.encode(value)
    }

    private func encodeSegment(_ value: String) -> String {
        value.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? value
    }

    private func encodeQueryValue(_ value: String) -> String {
        value.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? value
    }

    // MARK: - Auth

    func getAuthStatus() async throws -> AuthStatus {
        let req = try makeRequest(path: "/api/auth/status", method: "GET", authenticated: true)
        return try await perform(req, as: AuthStatus.self)
    }

    func login(email: String, password: String) async throws -> AuthTokenResponse {
        struct Body: Encodable {
            let email: String
            let password: String
        }
        let req = try makeRequest(
            path: "/api/auth/login",
            method: "POST",
            bodyData: try encoded(Body(email: email, password: password)),
            authenticated: false
        )
        return try await perform(req, as: AuthTokenResponse.self)
    }

    func setupAdmin(email: String, displayName: String, password: String) async throws -> AuthTokenResponse {
        struct Body: Encodable {
            let email: String
            let displayName: String?
            let password: String
        }
        let trimmedName = displayName.trimmingCharacters(in: .whitespacesAndNewlines)
        let req = try makeRequest(
            path: "/api/auth/setup",
            method: "POST",
            bodyData: try encoded(Body(email: email, displayName: trimmedName.isEmpty ? nil : trimmedName, password: password)),
            authenticated: false
        )
        return try await perform(req, as: AuthTokenResponse.self)
    }

    func logout() async throws {
        let req = try makeRequest(path: "/api/auth/logout", method: "POST", authenticated: true)
        _ = try? await perform(req, as: OkResponse.self)
    }

    func updateProfile(displayName: String, avatarDataURL: String? = nil) async throws -> AdminUserView {
        struct Body: Encodable {
            let displayName: String
            let avatarUrl: String?
        }
        let req = try makeRequest(
            path: "/api/auth/profile",
            method: "PATCH",
            bodyData: try encoded(Body(displayName: displayName, avatarUrl: avatarDataURL)),
            authenticated: true
        )
        return try await perform(req, as: ProfileUpdateResponse.self).user
    }

    // MARK: - Admin Surveys

    func listSurveys() async throws -> [Survey] {
        let req = try makeRequest(path: "/api/admin/surveys", method: "GET")
        return try await perform(req, as: SurveyListResponse.self).surveys
    }

    func getSurvey(id: String) async throws -> Survey {
        let req = try makeRequest(path: "/api/admin/surveys/\(encodeSegment(id))", method: "GET")
        return try await perform(req, as: SurveyDetailResponse.self).survey
    }

    func updateSurveyStatus(id: String, status: SurveyStatus) async throws -> SurveyStatusUpdateResponse {
        struct Body: Encodable { let status: SurveyStatus }
        let req = try makeRequest(
            path: "/api/admin/surveys/\(encodeSegment(id))/status",
            method: "PATCH",
            bodyData: try encoded(Body(status: status))
        )
        return try await perform(req, as: SurveyStatusUpdateResponse.self)
    }

    func deleteSurvey(id: String) async throws {
        let req = try makeRequest(path: "/api/admin/surveys/\(encodeSegment(id))", method: "DELETE")
        _ = try await perform(req, as: OkResponse.self)
    }

    func getSurveyResponses(id: String) async throws -> SurveyAnalyticsPayload {
        let req = try makeRequest(path: "/api/admin/surveys/\(encodeSegment(id))/responses", method: "GET")
        return try await perform(req, as: SurveyAnalyticsPayload.self)
    }

    func deleteSurveyResponse(surveyId: String, responseId: String) async throws {
        let req = try makeRequest(
            path: "/api/admin/surveys/\(encodeSegment(surveyId))/responses/\(encodeSegment(responseId))",
            method: "DELETE"
        )
        _ = try await perform(req, as: OkResponse.self)
    }

    func verifyQrCode(_ code: String) async throws -> QrVerificationResult {
        let trimmed = code.trimmingCharacters(in: .whitespacesAndNewlines)
        let req = try makeRequest(
            path: "/api/admin/verify-qr?code=\(encodeQueryValue(trimmed))",
            method: "GET"
        )
        return try await perform(req, as: QrVerificationResult.self)
    }

    // MARK: - Admin Seal Settings

    func getSealSettings() async throws -> DocumentSealSettingsView {
        let req = try makeRequest(path: "/api/admin/seal", method: "GET")
        return try await perform(req, as: DocumentSealSettingsResponse.self).settings
    }

    func saveSealSettings(_ payload: DocumentSealUpdatePayload) async throws -> DocumentSealSettingsView {
        let req = try makeRequest(
            path: "/api/admin/seal",
            method: "PUT",
            bodyData: try encoded(payload)
        )
        return try await perform(req, as: DocumentSealSettingsResponse.self).settings
    }

    // MARK: - Public Survey

    func getPublicSurvey(slug: String) async throws -> PublicSurveyAvailability {
        let req = try makeRequest(
            path: "/api/s/\(encodeSegment(slug))",
            method: "GET",
            authenticated: false
        )
        return try await perform(req, as: PublicSurveyAvailability.self)
    }

    func uploadSurveyFile(
        slug: String,
        questionId: String,
        fileName: String,
        mimeType: String,
        fileData: Data,
        onProgress: ((Double) -> Void)? = nil
    ) async throws -> UploadedFileItem {
        struct InitBody: Encodable {
            let questionId: String
            let fileName: String
            let mimeType: String
            let fileSize: Int
        }
        struct ChunkBody: Encodable {
            let uploadToken: String
            let chunkIndex: Int
            let dataBase64: String
        }

        let initReq = try makeRequest(
            path: "/api/s/\(encodeSegment(slug))/uploads/init",
            method: "POST",
            bodyData: try encoded(InitBody(questionId: questionId, fileName: fileName, mimeType: mimeType, fileSize: fileData.count)),
            authenticated: false
        )
        let initRes = try await perform(initReq, as: UploadInitResponse.self)

        let totalChunks = max(1, initRes.totalChunks)
        for chunkIndex in 0..<totalChunks {
            let start = chunkIndex * initRes.chunkSize
            let end = min(fileData.count, start + initRes.chunkSize)
            let chunkData = start < end ? fileData.subdata(in: start..<end) : Data()
            let b64 = chunkData.base64EncodedString()

            var uploaded = false
            var lastError: Error?
            for _ in 0..<2 where !uploaded {
                do {
                    let chunkReq = try makeRequest(
                        path: "/api/s/\(encodeSegment(slug))/uploads/\(encodeSegment(initRes.fileId))/chunk",
                        method: "POST",
                        bodyData: try encoded(ChunkBody(uploadToken: initRes.uploadToken, chunkIndex: chunkIndex, dataBase64: b64)),
                        authenticated: false
                    )
                    _ = try await perform(chunkReq, as: OkResponse.self)
                    uploaded = true
                } catch let apiErr as ApiError where (400...499).contains(apiErr.statusCode) {
                    throw apiErr
                } catch {
                    lastError = error
                    try? await Task.sleep(nanoseconds: 350_000_000)
                }
            }
            if !uploaded {
                throw lastError ?? ApiError(message: "ファイルのアップロードに失敗しました。", statusCode: 0, fieldErrors: nil)
            }
            if let onProgress {
                await MainActor.run {
                    onProgress(Double(chunkIndex + 1) / Double(totalChunks))
                }
            }
        }

        return UploadedFileItem(
            id: initRes.fileId,
            uploadToken: initRes.uploadToken,
            fileUrl: nil,
            name: fileName,
            type: mimeType,
            size: fileData.count,
            dataUrl: nil
        )
    }

    func submitSurveyResponse(
        slug: String,
        answers: [String: AnswerValue],
        copyEmail: String? = nil,
        payerName: String? = nil,
        payerEmail: String? = nil,
        signedDocuments: [SignedPdfDocumentRecord]? = nil
    ) async throws -> SubmitSurveyResponse {
        let trimmedCopy = copyEmail?.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedPayerName = payerName?.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedPayerEmail = payerEmail?.trimmingCharacters(in: .whitespacesAndNewlines)

        let payer: SubmitPayerInfo? =
            ((trimmedPayerName?.isEmpty == false) || (trimmedPayerEmail?.isEmpty == false))
            ? SubmitPayerInfo(name: trimmedPayerName?.isEmpty == false ? trimmedPayerName : nil,
                              email: trimmedPayerEmail?.isEmpty == false ? trimmedPayerEmail : nil)
            : nil

        let payload = SubmitSurveyPayload(
            answers: answers,
            copyEmail: trimmedCopy?.isEmpty == false ? trimmedCopy : nil,
            payer: payer,
            signedDocuments: (signedDocuments?.isEmpty == false) ? signedDocuments : nil
        )

        let req = try makeRequest(
            path: "/api/s/\(encodeSegment(slug))/responses",
            method: "POST",
            bodyData: try encoded(payload),
            authenticated: false
        )
        return try await perform(req, as: SubmitSurveyResponse.self)
    }

    // MARK: - URL Helpers

    func publicReferenceFilePath(slug: String, fileId: String) -> String {
        "/api/s/\(encodeSegment(slug))/reference-files/\(encodeSegment(fileId))"
    }

    func publicSignedPdfPath(slug: String, responseId: String, fileId: String, receiptToken: String) -> String {
        "/api/s/\(encodeSegment(slug))/responses/\(encodeSegment(responseId))/signed-files/\(encodeSegment(fileId))?token=\(encodeQueryValue(receiptToken))&inline=1"
    }

    func adminReferenceFilePath(surveyId: String, fileId: String, raw: Bool = false) -> String {
        "/api/admin/surveys/\(encodeSegment(surveyId))/reference-files/\(encodeSegment(fileId))\(raw ? "?raw=1" : "")"
    }

    func adminSignedPdfPath(surveyId: String, responseId: String, fileId: String) -> String {
        "/api/admin/surveys/\(encodeSegment(surveyId))/responses/\(encodeSegment(responseId))/signed-files/\(encodeSegment(fileId))?inline=1"
    }

    func csvExportPath(surveyId: String) -> String {
        "/api/admin/surveys/\(encodeSegment(surveyId))/export.csv"
    }

    func xlsxExportPath(surveyId: String) -> String {
        "/api/admin/surveys/\(encodeSegment(surveyId))/export.xlsx"
    }

    func publicSurveyWebURL(slug: String) -> URL? {
        URL(string: "\(baseURL)/s/\(encodeSegment(slug))")
    }

    // MARK: - Binary Downloads

    func downloadData(path: String, authenticated: Bool = true) async throws -> Data {
        let req = try makeRequest(path: path, method: "GET", authenticated: authenticated)
        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            throw ApiError(message: "ファイルの取得に失敗しました (\(status))", statusCode: status, fieldErrors: nil)
        }
        return data
    }

    func downloadToTempFile(path: String, suggestedFileName: String, authenticated: Bool = true) async throws -> URL {
        let data = try await downloadData(path: path, authenticated: authenticated)
        let cleaned = suggestedFileName
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: ":", with: "_")
        let safeName = cleaned.isEmpty ? "document.pdf" : cleaned
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("SekiharaExports", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let fileURL = dir.appendingPathComponent(safeName)
        if FileManager.default.fileExists(atPath: fileURL.path) {
            try? FileManager.default.removeItem(at: fileURL)
        }
        try data.write(to: fileURL, options: .atomic)
        return fileURL
    }
}
