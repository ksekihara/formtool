export type WorkspaceDocType = 'doc' | 'sheet' | 'slide';
export type WorkspaceResourceType = 'doc' | 'invoice' | 'file' | 'folder';
export type WorkspaceAccessRole = 'owner' | 'editor' | 'viewer';

export interface WorkspaceCollaboratorUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  role: 'owner' | 'admin';
}

export interface WorkspaceCollaboratorView {
  id: string;
  resourceType: WorkspaceResourceType;
  resourceId: string;
  userId: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  role: 'editor' | 'viewer';
  createdAt: string;
}

export interface WorkspaceAccessMeta {
  ownerUserId?: string;
  ownerName?: string;
  myAccess?: WorkspaceAccessRole;
  isSharedWithMe?: boolean;
  sharedWithCount?: number;
}

export interface WorkspaceDocumentSummary extends WorkspaceAccessMeta {
  id: string;
  docType: WorkspaceDocType;
  title: string;
  isStarred: boolean;
  shareToken: string | null;
  shareEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceDocumentRecord extends WorkspaceDocumentSummary {
  contentJson: string;
}

export interface SheetCellFormat {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  align?: 'left' | 'center' | 'right';
  fmt?: 'text' | 'number' | 'number2' | 'yen' | 'percent' | 'date';
  bg?: string;
  fg?: string;
  border?: 'none' | 'all' | 'outer' | 'bottom';
  wrap?: boolean;
}

export interface SheetTabData {
  id: string;
  name: string;
  colCount: number;
  rowCount: number;
  cells: Record<string, string>;
  formats: Record<string, SheetCellFormat>;
  colWidths?: Record<number, number>;
  freezeRow?: boolean;
}

export interface SheetContentData {
  // Legacy single-sheet fields (still supported seamlessly)
  colCount: number;
  rowCount: number;
  cells: Record<string, string>;
  formats: Record<string, SheetCellFormat>;
  colWidths?: Record<number, number>;
  freezeRow?: boolean;
  // Multi-tab Google Sheets format
  sheets?: SheetTabData[];
  activeSheetId?: string;
}

export type SlideLayout =
  | 'title'
  | 'section'
  | 'bullets'
  | 'two-column'
  | 'comparison'
  | 'image-text'
  | 'kpi'
  | 'blank';

export interface SlideItem {
  id: string;
  layout: SlideLayout;
  title: string;
  subtitle: string;
  body: string;
  bodyRight?: string;
  kpiValue?: string;
  kpiLabel?: string;
  imageUrl?: string | null;
  bgOverride?: string;
  textAlign?: 'left' | 'center' | 'right';
  fontScale?: number;
  notes?: string;
}

export type SlideThemeKey =
  | 'forest'
  | 'navy'
  | 'slate'
  | 'paper'
  | 'charcoal'
  | 'sand'
  | 'burgundy'
  | 'teal';

export interface SlideDeckContentData {
  theme: SlideThemeKey;
  slides: SlideItem[];
}

export interface DocContentData {
  html: string;
  plainText: string;
  fontFamily?: string;
  pageWidth?: 'a4' | 'wide';
  lineHeight?: string;
}

export type WorkspaceInvoiceType = 'invoice' | 'receipt';
export type WorkspaceInvoiceStatus = 'draft' | 'issued' | 'paid' | 'cancelled';
export type WorkspaceTaxRate = 10 | 8 | 0;
export type WorkspaceTaxMode = 'exclusive' | 'inclusive';
export type WorkspaceTaxRounding = 'floor' | 'round' | 'ceil';

export interface WorkspaceInvoiceLineItem {
  id: string;
  description: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  taxRate: WorkspaceTaxRate;
}

export interface WorkspaceInvoiceRecord extends WorkspaceAccessMeta {
  id: string;
  invoiceType: WorkspaceInvoiceType;
  docNumber: string;
  status: WorkspaceInvoiceStatus;
  issueDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  recipientName: string;
  recipientAddress: string;
  recipientEmail: string;
  subject: string;
  items: WorkspaceInvoiceLineItem[];
  notes: string;
  bankInfo: string;
  issuerName: string;
  issuerAddress: string;
  issuerPhone: string;
  issuerRegNumber: string;
  sealDataUrl: string | null;
  paymentMethod: string;
  proviso: string; // 但し書き (for receipts)
  taxMode?: WorkspaceTaxMode;
  taxRounding?: WorkspaceTaxRounding;
  subtotalAmount: number;
  tax8Amount: number;
  tax10Amount: number;
  totalAmount: number;
  shareToken: string | null;
  shareEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceFolderRecord extends WorkspaceAccessMeta {
  id: string;
  name: string;
  parentId: string | null;
  isStarred?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceFileRecord extends WorkspaceAccessMeta {
  id: string;
  folderId: string | null;
  filename: string;
  contentType: string;
  sizeBytes: number;
  isStarred?: boolean;
  memo?: string;
  shareToken: string | null;
  shareEnabled: boolean;
  hasSharePassword: boolean;
  shareExpiresAt: string | null;
  downloadCount: number;
  createdAt: string;
  updatedAt: string;
}

export type PublicSharedPayload =
  | {
      kind: 'locked';
      title: string;
      resourceType: 'file';
    }
  | {
      kind: 'doc';
      title: string;
      docType: WorkspaceDocType;
      contentJson: string;
      updatedAt: string;
    }
  | {
      kind: 'invoice';
      invoice: Omit<WorkspaceInvoiceRecord, 'shareToken' | 'shareEnabled'>;
    }
  | {
      kind: 'file';
      file: {
        filename: string;
        contentType: string;
        sizeBytes: number;
        downloadCount: number;
        shareExpiresAt: string | null;
        createdAt: string;
      };
    };
