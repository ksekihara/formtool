export type WorkspaceDocType = 'doc' | 'sheet' | 'slide';

export interface WorkspaceDocumentSummary {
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
  align?: 'left' | 'center' | 'right';
  fmt?: 'text' | 'number' | 'yen' | 'percent';
  bg?: string;
}

export interface SheetContentData {
  colCount: number;
  rowCount: number;
  cells: Record<string, string>; // key like "A1" -> raw value or formula "=SUM(A1:A5)"
  formats: Record<string, SheetCellFormat>;
  colWidths?: Record<number, number>;
}

export interface SlideItem {
  id: string;
  layout: 'title' | 'bullets' | 'two-column' | 'blank';
  title: string;
  subtitle: string;
  body: string;
  bodyRight?: string;
  notes?: string;
}

export interface SlideDeckContentData {
  theme: 'forest' | 'navy' | 'slate' | 'paper' | 'charcoal';
  slides: SlideItem[];
}

export interface DocContentData {
  html: string;
  plainText: string;
  fontFamily?: string;
}

export type WorkspaceInvoiceType = 'invoice' | 'receipt';
export type WorkspaceInvoiceStatus = 'draft' | 'issued' | 'paid' | 'cancelled';
export type WorkspaceTaxRate = 10 | 8 | 0;

export interface WorkspaceInvoiceLineItem {
  id: string;
  description: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  taxRate: WorkspaceTaxRate;
}

export interface WorkspaceInvoiceRecord {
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
  subtotalAmount: number;
  tax8Amount: number;
  tax10Amount: number;
  totalAmount: number;
  shareToken: string | null;
  shareEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceFolderRecord {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceFileRecord {
  id: string;
  folderId: string | null;
  filename: string;
  contentType: string;
  sizeBytes: number;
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
