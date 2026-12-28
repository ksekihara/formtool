export type WorkspaceResourceType = 'invoice' | 'file' | 'folder' | 'task' | 'page';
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
  color?: string;
  isStarred?: boolean;
  deletedAt?: string | null;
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
  deletedAt?: string | null;
  shareToken: string | null;
  shareEnabled: boolean;
  hasSharePassword: boolean;
  shareExpiresAt: string | null;
  downloadCount: number;
  createdAt: string;
  updatedAt: string;
}

export type TaskStatus = 'todo' | 'doing' | 'done';
export type TaskPriority = 'high' | 'medium' | 'low';

export interface TaskSubtask {
  id: string;
  title: string;
  done: boolean;
}

export interface WorkspaceTaskRecord extends WorkspaceAccessMeta {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string; // YYYY-MM-DD or ''
  assigneeUserId: string | null;
  assigneeName?: string;
  tags: string[];
  subtasks: TaskSubtask[];
  isStarred: boolean;
  sortOrder: number;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type PageBlockType =
  | 'paragraph'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'bullet'
  | 'numbered'
  | 'todo'
  | 'toggle'
  | 'quote'
  | 'callout'
  | 'code'
  | 'divider'
  | 'image'
  | 'table'
  | 'columns2'
  | 'bookmark'
  | 'file'
  | 'embed'
  | 'html'
  | 'button'
  | 'toc';

export interface PageBlock {
  id: string;
  type: PageBlockType;
  text: string;
  checked?: boolean;
  url?: string;
  body?: string;
  open?: boolean;
  rightText?: string;
  description?: string;
  rows?: string[][];
  variant?: 'primary' | 'outline';
  align?: 'left' | 'center' | 'right';
  height?: number;
  fileMime?: string;
  fileSize?: number;
}

export type WikiStatus = 'draft' | 'published' | 'archived';

export interface PageSettings {
  font: 'sans' | 'serif' | 'mono';
  width: 'standard' | 'wide' | 'full';
  smallText: boolean;
  locked: boolean;
  hideSiteHeader?: boolean;
  hideSiteFooter?: boolean;
  isWiki?: boolean;
  wikiCategory?: string;
  wikiTags?: string[];
  wikiPinned?: boolean;
  wikiStatus?: WikiStatus;
  wikiVerifiedAt?: string;
}

export interface WorkspacePageRecord extends WorkspaceAccessMeta {
  id: string;
  parentId: string | null;
  title: string;
  icon: string;
  coverColor: string;
  coverImage: string;
  coverPosition: number;
  settings: PageSettings;
  blocks: PageBlock[];
  isStarred: boolean;
  sortOrder: number;
  shareToken: string | null;
  shareEnabled: boolean;
  excerpt?: string;
  searchText?: string;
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
      kind: 'invoice';
      invoice: Omit<WorkspaceInvoiceRecord, 'shareToken' | 'shareEnabled'>;
    }
  | {
      kind: 'page';
      page: {
        title: string;
        icon: string;
        coverColor: string;
        coverImage: string;
        coverPosition: number;
        settings: PageSettings;
        blocks: PageBlock[];
        updatedAt: string;
      };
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

export type HrEmploymentType = 'full_time' | 'contract' | 'part_time' | 'contractor' | 'executive';
export type HrEmploymentStatus = 'active' | 'leave' | 'retired';

export interface HrCareerEntry {
  id: string;
  date: string;
  category: string;
  description: string;
}

export interface HrProfileRecord {
  id: string;
  ownerUserId: string;
  linkedUserId: string | null;
  employeeCode: string;
  fullName: string;
  fullNameKana: string;
  fullNameEn: string;
  avatarUrl: string | null;
  department: string;
  jobTitle: string;
  employmentType: HrEmploymentType;
  status: HrEmploymentStatus;
  hireDate: string;
  birthDate: string;
  workLocation: string;
  managerName: string;
  email: string;
  phone: string;
  chatHandle: string;
  emergencyContact: string;
  bio: string;
  skills: string[];
  certifications: string[];
  careerHistory: HrCareerEntry[];
  privateHrNote: string;
  isStarred: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canViewPrivate: boolean;
  canEditHrNote: boolean;
  createdAt: string;
  updatedAt: string;
}

