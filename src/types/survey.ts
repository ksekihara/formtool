export type QuestionType =
  | 'full_name'
  | 'email'
  | 'short_text'
  | 'paragraph'
  | 'radio'
  | 'checkbox'
  | 'dropdown'
  | 'linear_scale'
  | 'icon_rating'
  | 'choice_grid'
  | 'checkbox_grid'
  | 'date'
  | 'time'
  | 'file_upload'
  | 'signature'
  // Legacy aliases kept for seamless backward compatibility
  | 'single_choice'
  | 'multiple_choice'
  | 'rating'
  | 'text';

export type CanonicalQuestionType =
  | 'full_name'
  | 'email'
  | 'short_text'
  | 'paragraph'
  | 'radio'
  | 'checkbox'
  | 'dropdown'
  | 'linear_scale'
  | 'icon_rating'
  | 'choice_grid'
  | 'checkbox_grid'
  | 'date'
  | 'time'
  | 'file_upload'
  | 'signature';

export type SurveyStatus = 'draft' | 'published' | 'closed';
export type SurveyFormMode = 'survey' | 'payment_only';

export type TextFormatRule = 'any' | 'email' | 'number' | 'url';
export type RatingIconType = 'star' | 'heart' | 'thumb';
export type TimeMode = 'time' | 'duration';
export type AllowedFileCategory = 'image' | 'pdf' | 'document' | 'spreadsheet' | 'any';
export type SignatureMode = 'both' | 'draw' | 'type';
export type SignatureFontStyle = 'mincho' | 'gothic' | 'script';

export interface SurveySection {
  id: string;
  title: string;
  description?: string;
  nextSectionId?: string; // '__next__' | '__submit__' | sectionId
}

export interface Question {
  id: string;
  sectionId?: string;
  type: QuestionType;
  label: string;
  description?: string;
  required: boolean;

  // Text rules
  placeholder?: string;
  textFormat?: TextFormatRule;
  minLength?: number;
  maxLength?: number;
  minNumber?: number;
  maxNumber?: number;

  // Choice options
  options?: string[];
  allowOther?: boolean;
  minSelect?: number;
  maxSelect?: number;
  nextSectionMap?: Record<string, string>; // option label -> sectionId or '__submit__'

  // Scale / Icon rating
  minRating?: number;
  maxRating?: number;
  minLabel?: string;
  maxLabel?: string;
  ratingIcon?: RatingIconType;

  // Grids
  rows?: string[];
  columns?: string[];
  limitOnePerColumn?: boolean;

  // Date & Time
  includeYear?: boolean;
  includeTime?: boolean;
  timeMode?: TimeMode;

  // File upload
  allowedFileTypes?: AllowedFileCategory[];
  maxFiles?: number;
  maxFileSizeMb?: number;

  // Electronic signature
  signatureMode?: SignatureMode;
}

export type EmailFormat = 'html' | 'plain';
export type SurveyNotificationEmailFormat = 'default' | EmailFormat;

export interface SurveyNotificationConfig {
  enabled: boolean;
  recipientEmails: string[];
  sendRespondentCopy?: boolean;
  emailFormat?: SurveyNotificationEmailFormat;
}

export type SupportedCurrency = 'jpy' | 'usd';

export interface SurveyPaymentConfig {
  enabled: boolean;
  amount: number;
  currency: SupportedCurrency;
  itemName: string;
  taxRatePercent: 0 | 8 | 10;
  issueReceipt: boolean;
  sendReceiptEmail?: boolean;
  showPayerName?: boolean;
}

export type SurveyTurnstileMode = 'default' | 'required' | 'disabled';

export interface SurveySecurityConfig {
  turnstileMode: SurveyTurnstileMode;
}

export type SealPosition = 'bottom-right' | 'top-right';
export type ReferenceSealPosition =
  | 'last-page-bottom-right'
  | 'first-page-top-right'
  | 'all-pages-bottom-right';

export type PdfSignatureSlotKind = 'respondent_signature' | 'issuer_signature' | 'issuer_seal';

export interface PdfSignatureSlot {
  id: string;
  kind: PdfSignatureSlotKind;
  label?: string;
  pageIndex: number; // 0-based page index
  xRatio: number; // [0..1] from visual left edge
  yRatio: number; // [0..1] from visual top edge
  widthRatio: number; // [0.04..0.85] relative to page visual width
  heightRatio: number; // [0.025..0.5] relative to page visual height
  required?: boolean;
}

export interface SignedPdfSignaturePlacement {
  slotId: string;
  label?: string;
  pageIndex: number;
  xRatio: number;
  yRatio: number;
  widthRatio: number;
  heightRatio: number;
  mode: 'draw' | 'type';
  imageDataUrl: string;
  typedText?: string;
  fontStyle?: SignatureFontStyle;
  signedAt: string;
}

export interface SignedPdfDocumentRecord {
  fileId: string;
  fileName: string;
  signedAt: string;
  signatures: SignedPdfSignaturePlacement[];
}

export interface SurveyReferenceFile {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  stampSeal: boolean;
  sealPosition?: ReferenceSealPosition;
  attachToEmail?: boolean;
  uploadedAt: string;
  signatureSlots?: PdfSignatureSlot[];
  allowRespondentDirectSign?: boolean;
  allowRespondentFreeSign?: boolean;
}

export interface ReceiptIssuerInfo {
  name: string;
  address: string;
  phone?: string;
  registrationNumber?: string;
  sealImageDataUrl?: string | null;
  signatureImageDataUrl?: string | null;
  sealPosition?: SealPosition;
}

export interface DocumentSealSettingsView {
  sealImageDataUrl: string | null;
  signatureImageDataUrl: string | null;
  sealPosition: SealPosition;
  issuer: ReceiptIssuerInfo;
  updatedAt: string | null;
}

export interface DocumentSealUpdatePayload {
  sealImageDataUrl?: string | null;
  clearSealImage?: boolean;
  signatureImageDataUrl?: string | null;
  clearSignatureImage?: boolean;
  sealPosition?: SealPosition;
  issuer?: ReceiptIssuerInfo;
}

export type SurveyPaymentStatus = 'pending' | 'paid' | 'failed' | 'cancelled' | 'refunded';

export interface ResponsePaymentSummary {
  id: string;
  status: SurveyPaymentStatus;
  amount: number;
  currency: SupportedCurrency;
  taxRatePercent: number;
  itemName: string;
  receiptNumber: string;
  customerName?: string | null;
  customerEmail?: string | null;
  stripeSessionId?: string | null;
  stripePaymentIntentId?: string | null;
  paidAt?: string | null;
  receiptEmailSentAt?: string | null;
  issuer?: ReceiptIssuerInfo | null;
}

export type SurveyCollaboratorRole =
  | 'owner'
  | 'manager'
  | 'editor'
  | 'editor_only'
  | 'viewer'
  | 'custom';

export interface SurveyCollaboratorPermissions {
  canEdit: boolean;
  canViewResults: boolean;
  canManageShare: boolean;
}

export interface SurveyCollaboratorView {
  id: string;
  surveyId: string;
  userId: string;
  email: string;
  displayName: string;
  avatarUrl?: string | null;
  role: SurveyCollaboratorRole;
  permissions: SurveyCollaboratorPermissions;
  createdAt: string;
}

export interface CollaboratorPresence {
  clientId: string;
  userId: string;
  email: string;
  displayName: string;
  avatarUrl?: string | null;
  color: string;
  focusedField: string | null;
}

export interface PublishedSurveySnapshot {
  slug: string;
  title: string;
  description: string;
  formMode?: SurveyFormMode;
  themeColor?: string | null;
  sections: SurveySection[];
  questions: Question[];
  referenceFiles?: SurveyReferenceFile[];
  notification?: SurveyNotificationConfig;
  payment?: SurveyPaymentConfig;
  security?: SurveySecurityConfig;
  status: SurveyStatus;
  closesAt: string | null;
  publishedAt: string;
}

export interface Survey {
  id: string;
  slug: string;
  title: string;
  description: string;
  formMode?: SurveyFormMode;
  themeColor?: string | null;
  sections?: SurveySection[];
  questions: Question[];
  referenceFiles?: SurveyReferenceFile[];
  notification?: SurveyNotificationConfig;
  payment?: SurveyPaymentConfig;
  security?: SurveySecurityConfig;
  status: SurveyStatus;
  closesAt: string | null;
  createdAt: string;
  updatedAt: string;
  publishedAt?: string | null;
  hasUnpublishedChanges?: boolean;
  publishedStatus?: SurveyStatus;
  publishedSlug?: string;
  responseCount?: number;
  collaboratorCount?: number;
  myCollaboratorRole?: SurveyCollaboratorRole;
  myPermissions?: SurveyCollaboratorPermissions & { canDelete: boolean };
}

export interface OtherChoiceAnswer {
  selected: string;
  otherText?: string;
}

export interface OtherMultiChoiceAnswer {
  selected: string[];
  otherText?: string;
}

export interface UploadedFileItem {
  id?: string;
  uploadToken?: string;
  fileUrl?: string;
  name: string;
  type: string;
  size: number;
  dataUrl?: string;
}

export interface SignatureAnswerValue {
  mode: 'draw' | 'type';
  imageDataUrl: string;
  typedText?: string;
  fontStyle?: SignatureFontStyle;
  signedAt: string;
}

export type AnswerValue =
  | string
  | string[]
  | number
  | OtherChoiceAnswer
  | OtherMultiChoiceAnswer
  | Record<string, string>
  | Record<string, string[]>
  | UploadedFileItem[]
  | SignatureAnswerValue;

export interface SurveyResponseRecord {
  id: string;
  surveyId: string;
  answers: Record<string, AnswerValue>;
  submittedAt: string;
  userAgentOrMeta: string | null;
  payment?: ResponsePaymentSummary | null;
  signedDocuments?: SignedPdfDocumentRecord[];
}

export interface ChoiceCount {
  label: string;
  count: number;
  percentage: number;
}

export interface RatingDistributionItem {
  value: number;
  count: number;
  percentage: number;
}

export interface TextAnswerItem {
  responseId: string;
  submittedAt: string;
  value: string;
}

export interface GridRowStat {
  rowLabel: string;
  total: number;
  cells: {
    columnLabel: string;
    count: number;
    percentage: number;
  }[];
}

export interface FileAnswerItem {
  responseId: string;
  submittedAt: string;
  files: UploadedFileItem[];
}

export interface SignatureAnswerItem {
  responseId: string;
  submittedAt: string;
  signature: SignatureAnswerValue;
}

export interface QuestionAnalytics {
  questionId: string;
  label: string;
  type: CanonicalQuestionType;
  answeredCount: number;
  choiceCounts?: ChoiceCount[];
  otherTexts?: TextAnswerItem[];
  ratingAverage?: number | null;
  ratingMedian?: number | null;
  ratingStdDev?: number | null;
  topTwoBoxPct?: number | null;
  ratingDistribution?: RatingDistributionItem[];
  gridStats?: GridRowStat[];
  textAnswers?: TextAnswerItem[];
  fileAnswers?: FileAnswerItem[];
  signatureAnswers?: SignatureAnswerItem[];
}

export interface DailyTrendPoint {
  date: string;
  count: number;
}

export interface SurveyAnalyticsPayload {
  survey: Survey;
  totalResponses: number;
  lastSubmittedAt: string | null;
  dailyTrend: DailyTrendPoint[];
  questions: QuestionAnalytics[];
  responses: SurveyResponseRecord[];
  paymentStats?: {
    paidCount: number;
    totalPaidByCurrency: Partial<Record<SupportedCurrency, number>>;
  };
}

export type AdminUserRole = 'owner' | 'admin';

export interface AdminUserView {
  id: string;
  email: string;
  displayName: string;
  avatarUrl?: string | null;
  role: AdminUserRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

export interface AuthStatus {
  configured: boolean;
  authenticated: boolean;
  authMode: 'env' | 'claimed' | 'cf-access' | 'unclaimed';
  userId?: string;
  userEmail?: string;
  userRole?: AdminUserRole;
  displayName?: string;
  avatarUrl?: string | null;
  initialEmail?: string;
  storageMode?: 'postgres' | 'turso' | 'sqlite' | 'ephemeral-tmp';
  storageWarning?: string | null;
  realtimeCollab?: boolean;
}

export interface SlugCheckResult {
  valid: boolean;
  available: boolean;
  normalized: string;
  reason?: string;
}

export interface PublicSurveyAvailability {
  available: boolean;
  reason: 'ok' | 'draft' | 'closed' | 'expired';
  survey: {
    id: string;
    slug: string;
    title: string;
    description: string;
    formMode?: SurveyFormMode;
    themeColor?: string | null;
    status: SurveyStatus;
    closesAt: string | null;
    sections: SurveySection[];
    questions: Question[];
    referenceFiles?: SurveyReferenceFile[];
    hasElectronicSeal?: boolean;
    issuer?: ReceiptIssuerInfo | null;
    allowRespondentCopy?: boolean;
    turnstileSiteKey?: string | null;
    payment?: (SurveyPaymentConfig & {
      stripeConfigured: boolean;
      publishableKey?: string | null;
      payerRequired?: boolean;
    }) | null;
  };
}

export type SmtpSecurityMode = 'tls' | 'starttls' | 'none';

export interface SmtpSettingsView {
  enabled: boolean;
  host: string;
  port: number;
  security: SmtpSecurityMode;
  username: string;
  hasPassword: boolean;
  passwordUnreadable?: boolean;
  fromEmail: string;
  fromName: string;
  defaultRecipients: string[];
  emailFormat?: EmailFormat;
  updatedAt: string | null;
  lastDeliveryError?: {
    message: string;
    occurredAt: string;
  } | null;
}

export interface SmtpSettingsUpdatePayload {
  enabled: boolean;
  host: string;
  port: number;
  security: SmtpSecurityMode;
  username: string;
  password?: string;
  clearPassword?: boolean;
  fromEmail: string;
  fromName: string;
  defaultRecipients: string[];
  emailFormat?: EmailFormat;
}

export interface CollectedFileRecord {
  id: string;
  surveyId: string;
  surveyTitle: string;
  surveySlug: string;
  questionId: string;
  questionLabel: string;
  responseId: string | null;
  submittedAt: string | null;
  fileName: string;
  mimeType: string;
  fileSize: number;
  createdAt: string;
  fileUrl: string;
  canDelete: boolean;
}

export interface CloudflareSettingsView {
  turnstileEnabled: boolean;
  turnstileSiteKey: string;
  hasTurnstileSecretKey: boolean;
  turnstileSecretUnreadable?: boolean;
  turnstileEnvConfigured?: boolean;
  turnstileKeySourceMismatch?: boolean;
  tunnelEnabled: boolean;
  tunnelPublicUrl: string;
  tunnelName: string;
  localPort: number;
  tunnelEnvConfigured?: boolean;
  updatedAt: string | null;
}

export interface CloudflareSettingsUpdatePayload {
  turnstileEnabled: boolean;
  turnstileSiteKey: string;
  turnstileSecretKey?: string;
  clearTurnstileSecretKey?: boolean;
  tunnelEnabled: boolean;
  tunnelPublicUrl: string;
  tunnelName: string;
  localPort: number;
}

export interface TurnstileKeyTestResult {
  ok: boolean;
  message: string;
  errorCodes?: string[];
  siteKeyFormatOk?: boolean;
  secretKeySource?: 'saved' | 'input' | 'env' | 'none';
}

export type StripeMode = 'test' | 'live';

export interface StripeSettingsView {
  enabled: boolean;
  mode: StripeMode;
  publishableKey: string;
  hasSecretKey: boolean;
  secretKeyUnreadable?: boolean;
  hasWebhookSecret: boolean;
  webhookSecretUnreadable?: boolean;
  envConfigured?: boolean;
  issuer: ReceiptIssuerInfo;
  updatedAt: string | null;
}

export interface StripeSettingsUpdatePayload {
  enabled: boolean;
  mode: StripeMode;
  publishableKey: string;
  secretKey?: string;
  clearSecretKey?: boolean;
  webhookSecret?: string;
  clearWebhookSecret?: boolean;
  issuer: ReceiptIssuerInfo;
}

export type QrVerificationMatchedBy =
  | 'receipt_number'
  | 'response_id'
  | 'payment_intent_id'
  | 'survey_id'
  | 'survey_slug'
  | 'reference_file_id'
  | 'uploaded_file_id';

export interface QrVerifiedDocumentInfo {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  uploadedAt: string;
  kind: 'reference' | 'response_attachment';
  stampedWithSeal?: boolean;
  responseId?: string | null;
  fileUrl: string;
}

export type QrVerificationResult =
  | {
      targetType: 'response';
      matchedBy: 'receipt_number' | 'response_id' | 'payment_intent_id' | 'uploaded_file_id';
      matchedCode: string;
      survey: Survey;
      response: SurveyResponseRecord;
    }
  | {
      targetType: 'report';
      matchedBy: 'survey_id' | 'survey_slug';
      matchedCode: string;
      analytics: SurveyAnalyticsPayload;
    }
  | {
      targetType: 'document';
      matchedBy: 'reference_file_id' | 'uploaded_file_id';
      matchedCode: string;
      survey: Survey;
      document: QrVerifiedDocumentInfo;
      response?: SurveyResponseRecord | null;
    };

export type GlobalFontKey =
  // ゴシック体 (Sans-Serif / Gothic)
  | 'noto_sans'
  | 'biz_udpgothic'
  | 'biz_udgothic'
  | 'zen_kaku'
  | 'zen_kaku_antique'
  | 'm_plus_1p'
  | 'm_plus_1'
  | 'm_plus_2'
  | 'sawarabi_gothic'
  | 'ibm_plex_sans_jp'
  | 'kosugi'
  | 'murecho'
  // 丸ゴシック体 (Rounded Gothic)
  | 'zen_maru'
  | 'm_plus_rounded'
  | 'kosugi_maru'
  | 'kiwi_maru'
  | 'hachi_maru_pop'
  | 'tsukimi_rounded'
  | 'yomogi'
  // 明朝体 (Serif / Mincho)
  | 'noto_serif'
  | 'biz_udpmincho'
  | 'biz_udmincho'
  | 'zen_old_mincho'
  | 'shippori_mincho'
  | 'shippori_mincho_b1'
  | 'sawarabi_mincho'
  | 'kaisei_decol'
  | 'kaisei_harunoumi'
  | 'kaisei_opti'
  // 筆・手書き・古典 (Brush / Handwriting / Classic)
  | 'yuji_syuku'
  | 'yuji_boku'
  | 'yuji_mai'
  | 'zen_antique'
  | 'zen_antique_soft'
  | 'klee_one'
  | 'hina_mincho'
  | 'kaisei_tokumin'
  | 'aoboshi_one'
  // ポップ・デザイン (Display / Pop / Retro)
  | 'dela_gothic'
  | 'rocknroll_one'
  | 'reggae_one'
  | 'train_one'
  | 'stick'
  | 'rampart_one'
  | 'mochiy_pop_one'
  | 'mochiy_pop_p_one'
  // 等幅・ドット・システム (Monospace / Pixel / System)
  | 'm_plus_1_code'
  | 'dotgothic16'
  | 'potta_one'
  | 'yusei_magic'
  | 'meiryo_priority'
  | 'system';

export interface AppearanceSettingsView {
  pageTitle: string;
  themeColor: string;
  footerText: string;
  logoUrl?: string | null;
  logoHeight?: number;
  showLogoOnPublic?: boolean;
  faviconUrl?: string | null;
  fontFamily: GlobalFontKey;
  formFontFamily: GlobalFontKey;
  fontSize?: number;
  formFontSize?: number;
  updatedAt: string | null;
}

export interface AppearanceSettingsUpdatePayload {
  pageTitle: string;
  themeColor: string;
  footerText: string;
  logoUrl?: string | null;
  logoHeight?: number;
  showLogoOnPublic?: boolean;
  faviconUrl?: string | null;
  fontFamily: GlobalFontKey;
  formFontFamily: GlobalFontKey;
  fontSize?: number;
  formFontSize?: number;
}

export interface AdminPasskeyView {
  id: string;
  deviceName: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export type MailSecurityMode = 'tls' | 'starttls' | 'none';
export type PersonalMailFolder = 'inbox' | 'unread' | 'starred' | 'sent' | 'drafts' | 'archive' | 'trash';
export type PersonalMailStorageFolder = 'inbox' | 'sent' | 'drafts' | 'archive' | 'trash';
export type PersonalMailInboxCategory = 'primary' | 'updates';
export type PersonalMailInboxTab = 'primary' | 'updates' | 'all';
export type CalendarRepeatRule = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface PersonalMailAccountView {
  displayName: string;
  emailAddress: string;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  imapSecurity: MailSecurityMode;
  imapMailbox: string;
  imapUser: string;
  hasImapPassword: boolean;
  smtpUseSystem: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpSecurity: MailSecurityMode;
  smtpUser: string;
  hasSmtpPassword: boolean;
  signature: string;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  updatedAt: string | null;
  systemSmtpReady: boolean;
  systemFromEmail: string;
  imapConfigured: boolean;
  smtpConfigured: boolean;
}

export interface PersonalMailAccountUpdatePayload {
  displayName?: string;
  emailAddress?: string;
  imapHost?: string;
  imapPort?: number;
  imapSecure?: boolean;
  imapSecurity?: MailSecurityMode;
  imapMailbox?: string;
  imapUser?: string;
  imapPassword?: string;
  clearImapPassword?: boolean;
  smtpUseSystem?: boolean;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpSecurity?: MailSecurityMode;
  smtpUser?: string;
  smtpPassword?: string;
  useImapCredentialsForSmtp?: boolean;
  clearSmtpPassword?: boolean;
  signature?: string;
}

export interface PersonalMailAttachmentMeta {
  filename: string;
  contentType: string;
  size: number;
}

export interface PersonalMailOutgoingAttachment {
  filename: string;
  contentType: string;
  contentBase64: string;
}

export type PersonalMailAuthStatus = 'pass' | 'fail' | 'softfail' | 'neutral' | 'skipped' | 'none';

export interface PersonalMailSecurityMeta {
  spf: PersonalMailAuthStatus;
  spfDomain?: string;
  dkim: PersonalMailAuthStatus;
  dkimDomain?: string;
  dmarc: PersonalMailAuthStatus;
  dmarcDomain?: string;
  arc: PersonalMailAuthStatus;
  bimi: {
    status: PersonalMailAuthStatus;
    logoUrl?: string;
    authorityUrl?: string;
    selector?: string;
    verified: boolean;
    hasVmc: boolean;
    domain?: string;
  };
  smime: {
    signed: boolean;
    encrypted: boolean;
    protocol?: string;
  };
  pgp: {
    signed: boolean;
    encrypted: boolean;
  };
  tls: {
    encrypted: boolean;
    version?: string;
  };
  mailedBy?: string;
  signedBy?: string;
}

export interface PersonalMailMessage {
  id: string;
  folder: PersonalMailStorageFolder;
  inboxCategory: PersonalMailInboxCategory;
  messageId: string | null;
  inReplyTo: string | null;
  fromName: string;
  fromEmail: string;
  toEmails: string[];
  ccEmails: string[];
  bccEmails: string[];
  subject: string;
  bodyText: string;
  bodyHtml: string;
  snippet: string;
  attachments: PersonalMailAttachmentMeta[];
  labels: string[];
  securityMeta: PersonalMailSecurityMeta | null;
  isRead: boolean;
  isStarred: boolean;
  sentAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface PersonalMailCounts {
  inbox: number;
  inboxUnread: number;
  inboxPrimary: number;
  inboxPrimaryUnread: number;
  inboxUpdates: number;
  inboxUpdatesUnread: number;
  unreadTotal: number;
  sent: number;
  drafts: number;
  archive: number;
  trash: number;
  starred: number;
}

export interface PersonalContact {
  id: string;
  name: string;
  email: string;
  company: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface PersonalMailTemplate {
  id: string;
  title: string;
  subject: string;
  bodyText: string;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarEventItem {
  id: string;
  title: string;
  description: string;
  location: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  color: string;
  category: string;
  repeatRule: CalendarRepeatRule;
  repeatUntil: string | null;
  reminderMinutes: number | null;
  sourceMailId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarFormDeadline {
  surveyId: string;
  title: string;
  status: string;
  closesAt: string;
}

export interface CalendarEventPayload {
  title: string;
  description: string;
  location: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  color: string;
  category?: string;
  repeatRule?: CalendarRepeatRule;
  repeatUntil?: string | null;
  reminderMinutes?: number | null;
  sourceMailId?: string | null;
}
