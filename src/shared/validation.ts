import { z } from 'zod';

export const educationEntrySchema = z.object({
  id: z.string().min(1),
  degree: z.string().min(2, 'Degree is required').max(120),
  institution: z.string().min(2, 'Institution is required').max(160),
  subject: z.string().min(1, 'Subject/Group is required').max(120),
  passingYear: z.string().regex(/^(19|20)\d{2}$/, 'Enter valid 4-digit year'),
  result: z.string().min(1, 'GPA / CGPA / Division is required').max(40),
});

export const experienceEntrySchema = z.object({
  id: z.string().min(1),
  organization: z.string().min(2, 'Organization is required').max(160),
  designation: z.string().min(2, 'Designation is required').max(120),
  startDate: z.string().min(4, 'Start date is required').max(30),
  endDate: z.string().max(30).optional().default('Present'),
  responsibilities: z.string().max(600).optional().default(''),
});

export const step1Schema = z.object({
  jobPostId: z.number().int().positive('Please select a job position'),
});

export const step2Schema = z.object({
  fullName: z.string().trim().min(3, 'Full name must be at least 3 characters').max(120),
  fatherName: z.string().trim().max(120).optional().default(''),
  motherName: z.string().trim().max(120).optional().default(''),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
  nid: z
    .string()
    .trim()
    .regex(/^(\d{10}|\d{13}|\d{17})$/, 'NID must be 10, 13, or 17 digits'),
  mobile: z
    .string()
    .trim()
    .regex(/^01[3-9]\d{8}$/, 'Enter valid 11-digit BD mobile (01XXXXXXXXX)'),
  email: z.string().trim().email('Enter a valid email address').max(140),
  district: z.string().trim().min(2, 'District is required').max(80),
  presentAddress: z.string().trim().max(300).optional().default(''),
  expectedSalary: z.string().trim().max(60).optional().default(''),
  captchaId: z.string().min(1, 'Verification check required'),
  captchaAnswer: z.string().trim().min(1, 'Please answer the security question'),
  website_url: z.string().max(0).optional().default(''), // Honeypot must remain empty
});

export const step3Schema = z.object({
  education: z.array(educationEntrySchema).min(1, 'Add at least one education record').max(20),
  experience: z.array(experienceEntrySchema).max(20).default([]),
});

export const paymentSchema = z.object({
  paymentMethod: z.string().trim().min(2, 'Select a payment gateway').max(60),
  senderNumber: z
    .string()
    .trim()
    .min(6, 'Enter sender account or mobile number')
    .max(30),
  trxId: z
    .string()
    .trim()
    .min(6, 'Transaction ID must be at least 6 characters')
    .max(40)
    .regex(/^[A-Za-z0-9-]+$/, 'Transaction ID may contain only letters, numbers, and hyphens'),
});

export const submitSchema = z.object({
  declarationAccepted: z.literal(true, {
    message: 'You must accept the declaration before submitting',
  }),
});

export const paymentGatewaySchema = z.object({
  id: z.string().optional(),
  method: z.string().trim().min(2, 'Gateway name required').max(60),
  accountNumber: z.string().trim().min(4, 'Account number required').max(80),
  accountType: z.string().trim().min(2, 'Account type required').max(60),
  instructionsBn: z.string().trim().min(2).max(280),
  instructionsEn: z.string().trim().min(2).max(280),
  badgeColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional().default('#0E9F8E'),
  isActive: z.boolean().optional().default(true),
});

export const tenantSettingsSchema = z.object({
  nameBn: z.string().trim().min(2).max(150),
  nameEn: z.string().trim().min(2).max(150),
  taglineBn: z.string().trim().min(2).max(200),
  taglineEn: z.string().trim().min(2).max(200),
  logoUrl: z.string().trim().min(1).max(3_000_000),
  coverImageUrl: z.string().trim().min(1).max(3_000_000).optional(),
  primaryColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  navyColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  helplinePhone: z.string().trim().min(4).max(40).optional(),
  helplineEmail: z.string().trim().email().max(120).optional(),
  address: z.string().trim().min(2).max(240).optional(),
  idPrefix: z
    .string()
    .trim()
    .min(2)
    .max(6)
    .regex(/^[A-Z0-9]+$/),
  feeAmount: z.number().int().min(0).max(50000),
  deadlineDays: z.number().int().min(1).max(180),
  contactWindowBn: z.string().trim().min(2).max(250),
  contactWindowEn: z.string().trim().min(2).max(250),
  paymentConfig: z.array(paymentGatewaySchema).min(1, 'At least one payment gateway is required'),
  customFields: z.object({
    requireFatherName: z.boolean(),
    requireMotherName: z.boolean(),
    requireAddress: z.boolean(),
    showExpectedSalary: z.boolean(),
    requireExperience: z.boolean(),
    poweredByEnabled: z.boolean().optional().default(true),
    poweredByText: z.string().trim().max(80).optional().default(''),
    jobStatuses: z.record(z.string(), z.enum(['active', 'paused', 'inactive'])).optional(),
  }),
});

export const superAdminTenantSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(/^[a-z0-9-]+$/, 'Slug may only contain lowercase letters, numbers, and hyphens'),
  subdomain: z.string().trim().min(3).max(120),
  nameBn: z.string().trim().min(2).max(150),
  nameEn: z.string().trim().min(2).max(150),
  taglineBn: z.string().trim().min(2).max(200),
  taglineEn: z.string().trim().min(2).max(200),
  logoUrl: z.string().trim().min(1).max(3_000_000),
  coverImageUrl: z.string().trim().min(1).max(3_000_000).optional(),
  primaryColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default('#0E9F8E'),
  navyColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default('#0B1F3A'),
  helplinePhone: z.string().trim().min(4).max(40).default('+880 9612-004500'),
  helplineEmail: z.string().trim().email().max(120).default('careers@organization.com.bd'),
  address: z.string().trim().min(2).max(240).default('Motijheel C/A, Dhaka-1000'),
  idPrefix: z
    .string()
    .trim()
    .min(2)
    .max(6)
    .regex(/^[A-Z0-9]+$/),
  feeAmount: z.number().int().min(0).max(50000).default(500),
  deadlineDays: z.number().int().min(1).max(180).default(21),
  contactWindowBn: z.string().trim().min(2).max(250),
  contactWindowEn: z.string().trim().min(2).max(250),
  isActivePublic: z.boolean().optional().default(false),
  subscriptionStatus: z.enum(['Active', 'Suspended']).default('Active'),
  subscriptionExpiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
  adminUsername: z
    .string()
    .trim()
    .min(3)
    .max(40)
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Username may contain letters, numbers, _, ., -'),
  adminPassword: z.string().min(4).max(100).optional(),
  poweredByEnabled: z.boolean().optional(),
  poweredByText: z.string().trim().max(80).optional(),
});

export const jobPostSchema = z.object({
  code: z.string().trim().min(2).max(30),
  titleBn: z.string().trim().min(2).max(140),
  titleEn: z.string().trim().min(2).max(140),
  departmentBn: z.string().trim().min(2).max(100),
  departmentEn: z.string().trim().min(2).max(100),
  circularSummaryBn: z.string().trim().min(5).max(1200),
  circularSummaryEn: z.string().trim().min(5).max(1200),
  educationReqBn: z.string().trim().min(2).max(300),
  educationReqEn: z.string().trim().min(2).max(300),
  experienceReqBn: z.string().trim().min(2).max(300),
  experienceReqEn: z.string().trim().min(2).max(300),
  ageLimitBn: z.string().trim().min(2).max(120),
  ageLimitEn: z.string().trim().min(2).max(120),
  salaryRangeBn: z.string().trim().min(2).max(120),
  salaryRangeEn: z.string().trim().min(2).max(120),
  vacancies: z.number().int().min(1).max(5000),
  deadlineDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  isActive: z.boolean().default(true),
  circularStatus: z.enum(['active', 'paused', 'inactive']).optional(),
});

export const jobPostUpdateSchema = jobPostSchema.partial();

export const bulkApplicationUpdateSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1, 'Select at least one applicant').max(100),
  status: z
    .enum(['draft', 'payment_verifying', 'submitted_pending', 'verified', 'rejected'])
    .optional(),
  paymentStatus: z.enum(['unpaid', 'verifying', 'approved', 'rejected']).optional(),
  examSeatPlan: z.string().trim().max(400).optional(),
  adminNotes: z.string().trim().max(600).optional(),
  waitingReason: z.string().trim().max(500).optional(),
  waitingDuration: z.string().trim().max(120).optional(),
});

export const superAdminSubscriptionSchema = z.object({
  subscriptionStatus: z.enum(['Active', 'Suspended']).optional(),
  subscriptionExpiry: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format')
    .optional(),
});

export const mongoConfigSchema = z.object({
  uri: z.string().trim().max(800).optional().default(''),
  databaseName: z
    .string()
    .trim()
    .regex(
      /^[a-zA-Z0-9_-]{1,64}$/,
      'Database name must be 1-64 characters (letters, numbers, _ or -)'
    ),
  collectionPrefix: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_]{0,24}$/, 'Prefix may only contain letters, numbers, and _')
    .optional()
    .default(''),
  autoSync: z.boolean().optional().default(true),
  syncNow: z.boolean().optional().default(false),
  tenantId: z.number().int().positive().optional(),
});

export const skillsArraySchema = z.array(z.string().trim().min(1).max(80)).max(30).default([]);

export const CORE_DOC_TYPES = [
  'photo',
  'signature',
  'nid',
  'nid_front',
  'nid_back',
  'certificate',
  'cv',
  'reference_letter',
  'skill_certificate',
] as const;

export function isAllowedDocType(docType: unknown): docType is string {
  if (typeof docType !== 'string') return false;
  if ((CORE_DOC_TYPES as readonly string[]).includes(docType)) return true;
  return /^(certificate|skill_certificate|reference_letter)_[a-zA-Z0-9_-]{1,32}$/.test(docType);
}

export function isAcademicCertificateDocType(docType: string): boolean {
  return docType === 'certificate' || docType.startsWith('certificate_');
}

export function isSkillCertificateDocType(docType: string): boolean {
  return docType === 'skill_certificate' || docType.startsWith('skill_certificate_');
}

export function isReferenceLetterDocType(docType: string): boolean {
  return docType === 'reference_letter' || docType.startsWith('reference_letter_');
}

export function sanitizeSkillsList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of input) {
    const s = String(item ?? '').trim().slice(0, 80);
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= 30) break;
  }
  return out;
}

export interface ApplicationDocMetaFields {
  waitingReason?: string | null;
  waitingDuration?: string | null;
}

export function parseDocumentsJson(documentsJson?: string | null): {
  summaries: Record<string, { fileName: string; mimeType: string; fileSize: number }>;
  skills: string[];
  waitingReason: string;
  waitingDuration: string;
} {
  if (!documentsJson) {
    return { summaries: {}, skills: [], waitingReason: '', waitingDuration: '' };
  }
  try {
    const parsed = JSON.parse(documentsJson);
    if (!parsed || typeof parsed !== 'object') {
      return { summaries: {}, skills: [], waitingReason: '', waitingDuration: '' };
    }
    const rawObj = parsed as Record<string, unknown>;
    const skills = sanitizeSkillsList(rawObj._skills);
    const meta = (rawObj._meta && typeof rawObj._meta === 'object'
      ? rawObj._meta
      : {}) as Record<string, unknown>;
    const waitingReason =
      typeof meta.waitingReason === 'string' ? meta.waitingReason.trim().slice(0, 500) : '';
    const waitingDuration =
      typeof meta.waitingDuration === 'string' ? meta.waitingDuration.trim().slice(0, 120) : '';
    const summaries: Record<string, { fileName: string; mimeType: string; fileSize: number }> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (k === '_skills' || k === '_meta') continue;
      if (v && typeof v === 'object') {
        summaries[k] = v as { fileName: string; mimeType: string; fileSize: number };
      }
    }
    return { summaries, skills, waitingReason, waitingDuration };
  } catch {
    return { summaries: {}, skills: [], waitingReason: '', waitingDuration: '' };
  }
}

export function serializeDocumentsJson(
  summaries: Record<string, { fileName: string; mimeType: string; fileSize: number }>,
  skills: string[],
  meta?: ApplicationDocMetaFields
): string {
  const payload: Record<string, unknown> = { ...summaries };
  if (skills.length > 0) {
    payload._skills = skills;
  }
  const cleanReason = typeof meta?.waitingReason === 'string' ? meta.waitingReason.trim().slice(0, 500) : '';
  const cleanDuration =
    typeof meta?.waitingDuration === 'string' ? meta.waitingDuration.trim().slice(0, 120) : '';
  if (cleanReason || cleanDuration) {
    payload._meta = {
      ...(cleanReason ? { waitingReason: cleanReason } : {}),
      ...(cleanDuration ? { waitingDuration: cleanDuration } : {}),
    };
  }
  return JSON.stringify(payload);
}

export type EducationEntry = z.infer<typeof educationEntrySchema>;
export type ExperienceEntry = z.infer<typeof experienceEntrySchema>;

