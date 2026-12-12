export type Lang = 'bn' | 'en';

export interface PaymentChannel {
  id?: string;
  method: string;
  accountNumber: string;
  accountType: string;
  instructionsBn: string;
  instructionsEn: string;
  badgeColor?: string;
  isActive?: boolean;
}

export type CircularStatus = 'active' | 'paused' | 'inactive';

export interface CustomFieldConfig {
  requireFatherName: boolean;
  requireMotherName: boolean;
  requireAddress: boolean;
  showExpectedSalary: boolean;
  requireExperience: boolean;
  poweredByEnabled?: boolean;
  poweredByText?: string;
  jobStatuses?: Record<string, CircularStatus>;
}

export interface Tenant {
  id: number;
  slug: string;
  subdomain: string;
  nameBn: string;
  nameEn: string;
  taglineBn: string;
  taglineEn: string;
  logoUrl: string;
  coverImageUrl: string;
  faviconUrl: string;
  primaryColor: string;
  navyColor: string;
  helplinePhone: string;
  helplineEmail: string;
  address: string;
  idPrefix: string;
  feeAmount: number;
  paymentConfigJson: string;
  deadlineDays: number;
  contactWindowBn: string;
  contactWindowEn: string;
  customFieldsJson: string;
  retentionNoticeBn: string;
  retentionNoticeEn: string;
  appSequence: number;
  isActivePublic: boolean;
  subscriptionStatus: string;
  subscriptionExpiry: string;
  adminUsername?: string;
  applicantCount?: number;
  verifiedCount?: number;
  pendingCount?: number;
  activeJobCount?: number;
  revenueBdt?: number;
}

export interface JobPost {
  id: number;
  tenantId: number;
  code: string;
  titleBn: string;
  titleEn: string;
  departmentBn: string;
  departmentEn: string;
  circularSummaryBn: string;
  circularSummaryEn: string;
  educationReqBn: string;
  educationReqEn: string;
  experienceReqBn: string;
  experienceReqEn: string;
  ageLimitBn: string;
  ageLimitEn: string;
  salaryRangeBn: string;
  salaryRangeEn: string;
  vacancies: number;
  deadlineDate: string;
  isActive: boolean;
  circularStatus?: CircularStatus;
}

export type CoreDocType =
  | 'photo'
  | 'signature'
  | 'nid'
  | 'nid_front'
  | 'nid_back'
  | 'certificate'
  | 'cv'
  | 'reference_letter'
  | 'skill_certificate';

export type DocType =
  | CoreDocType
  | `certificate_${string}`
  | `skill_certificate_${string}`
  | `reference_letter_${string}`;

export interface DocumentMeta {
  id?: number;
  docType: DocType;
  fileName: string;
  mimeType: string;
  fileSize: number;
  dataUri?: string;
}

export interface ApplicationRecord {
  id: number;
  tenantId: number;
  jobPostId: number | null;
  draftToken: string;
  successToken: string | null;
  applicationCode: string | null;
  currentStep: number;
  maxStepReached: number;
  status: 'draft' | 'payment_verifying' | 'submitted_pending' | 'verified' | 'rejected';
  fullName: string | null;
  fatherName: string | null;
  motherName: string | null;
  dob: string | null;
  nid: string | null;
  mobile: string | null;
  email: string | null;
  district: string | null;
  presentAddress: string | null;
  expectedSalary: string | null;
  educationJson: string | null;
  experienceJson: string | null;
  documentsJson: string | null;
  paymentMethod: string | null;
  senderNumber: string | null;
  trxId: string | null;
  paymentStatus: 'unpaid' | 'verifying' | 'approved' | 'rejected';
  declarationAccepted: boolean;
  adminNotes: string | null;
  examSeatPlan: string | null;
  waitingReason?: string | null;
  waitingDuration?: string | null;
  lastActivityAt: string | null;
  submittedAt: string | null;
  updatedAt: string | null;
  tenantNameBn?: string;
  tenantNameEn?: string;
  jobTitleBn?: string;
  jobTitleEn?: string;
  isDuplicateTrx?: boolean;
}

export interface MongoIntegrationStatus {
  configured: boolean;
  source: 'database' | 'env' | 'none';
  scope: 'platform' | 'tenant';
  tenantId: number | null;
  maskedUri: string;
  databaseName: string;
  collectionPrefix: string;
  autoSync: boolean;
  status: 'connected' | 'error' | 'disconnected';
  lastError: string | null;
  lastTestedAt: string | null;
  lastSyncedAt: string | null;
  lastSyncSummary: {
    tenantsSynced: number;
    jobsSynced: number;
    applicationsSynced: number;
  } | null;
  dbMode?: 'mongodb' | 'postgres' | 'ephemeral';
  persistent?: boolean;
}


