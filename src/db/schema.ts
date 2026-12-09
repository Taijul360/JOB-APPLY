import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  role: text('role').notNull().default('tenant_admin'), // 'super_admin' | 'tenant_admin'
  tenantId: integer('tenant_id'),
  passwordHash: text('password_hash'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const tenants = pgTable('tenants', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  subdomain: text('subdomain').notNull(),
  nameBn: text('name_bn').notNull(),
  nameEn: text('name_en').notNull(),
  taglineBn: text('tagline_bn').notNull(),
  taglineEn: text('tagline_en').notNull(),
  logoUrl: text('logo_url').notNull(),
  coverImageUrl: text('cover_image_url').notNull().default('/assets/aistudio/AB-Bank-Photo-.-1-768x512_360655f5.jpg'),
  faviconUrl: text('favicon_url').notNull(),
  primaryColor: text('primary_color').notNull().default('#D9232E'),
  navyColor: text('navy_color').notNull().default('#0B1F3A'),
  helplinePhone: text('helpline_phone').notNull().default('+880 9612-004500'),
  helplineEmail: text('helpline_email').notNull().default('careers@abbl.com'),
  address: text('address').notNull().default('The Glass House, 38 Gulshan Avenue, Dhaka-1212'),
  idPrefix: text('id_prefix').notNull().default('AB'),
  feeAmount: integer('fee_amount').notNull().default(500),
  paymentConfigJson: text('payment_config_json').notNull(),
  deadlineDays: integer('deadline_days').notNull().default(21),
  contactWindowBn: text('contact_window_bn').notNull(),
  contactWindowEn: text('contact_window_en').notNull(),
  customFieldsJson: text('custom_fields_json').notNull(),
  retentionNoticeBn: text('retention_notice_bn').notNull(),
  retentionNoticeEn: text('retention_notice_en').notNull(),
  appSequence: integer('app_sequence').notNull().default(416),
  isActivePublic: boolean('is_active_public').notNull().default(false),
  subscriptionStatus: text('subscription_status').notNull().default('Active'), // 'Active' | 'Suspended'
  subscriptionExpiry: text('subscription_expiry').notNull().default('2027-12-31'),
  adminUsername: text('admin_username').notNull().default('admin'),
  adminPasswordHash: text('admin_password_hash'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const jobPosts = pgTable('job_posts', {
  id: serial('id').primaryKey(),
  tenantId: integer('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  code: text('code').notNull(),
  titleBn: text('title_bn').notNull(),
  titleEn: text('title_en').notNull(),
  departmentBn: text('department_bn').notNull(),
  departmentEn: text('department_en').notNull(),
  circularSummaryBn: text('circular_summary_bn').notNull(),
  circularSummaryEn: text('circular_summary_en').notNull(),
  educationReqBn: text('education_req_bn').notNull(),
  educationReqEn: text('education_req_en').notNull(),
  experienceReqBn: text('experience_req_bn').notNull(),
  experienceReqEn: text('experience_req_en').notNull(),
  ageLimitBn: text('age_limit_bn').notNull(),
  ageLimitEn: text('age_limit_en').notNull(),
  salaryRangeBn: text('salary_range_bn').notNull(),
  salaryRangeEn: text('salary_range_en').notNull(),
  vacancies: integer('vacancies').notNull().default(10),
  deadlineDate: text('deadline_date').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow(),
});

export const applications = pgTable('applications', {
  id: serial('id').primaryKey(),
  tenantId: integer('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  jobPostId: integer('job_post_id').references(() => jobPosts.id),
  draftToken: text('draft_token').notNull().unique(),
  successToken: text('success_token').unique(),
  successViewedAt: timestamp('success_viewed_at'),
  applicationCode: text('application_code').unique(),
  currentStep: integer('current_step').notNull().default(1),
  maxStepReached: integer('max_step_reached').notNull().default(1),
  status: text('status').notNull().default('draft'), // 'draft' | 'payment_verifying' | 'submitted_pending' | 'verified' | 'rejected'
  fullName: text('full_name'),
  fatherName: text('father_name'),
  motherName: text('mother_name'),
  dob: text('dob'),
  nid: text('nid'),
  mobile: text('mobile'),
  email: text('email'),
  district: text('district'),
  presentAddress: text('present_address'),
  expectedSalary: text('expected_salary'),
  educationJson: text('education_json'),
  experienceJson: text('experience_json'),
  documentsJson: text('documents_json'),
  paymentMethod: text('payment_method'),
  senderNumber: text('sender_number'),
  trxId: text('trx_id'),
  paymentStatus: text('payment_status').notNull().default('unpaid'), // 'unpaid' | 'verifying' | 'approved' | 'rejected'
  paymentVerifiedAt: timestamp('payment_verified_at'),
  declarationAccepted: boolean('declaration_accepted').notNull().default(false),
  adminNotes: text('admin_notes'),
  examSeatPlan: text('exam_seat_plan'),
  lastActivityAt: timestamp('last_activity_at').defaultNow(),
  submittedAt: timestamp('submitted_at'),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const applicationDocuments = pgTable('application_documents', {
  id: serial('id').primaryKey(),
  applicationId: integer('application_id')
    .references(() => applications.id, { onDelete: 'cascade' })
    .notNull(),
  docType: text('doc_type').notNull(), // 'photo' | 'signature' | 'nid' | 'certificate' | 'cv'
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  fileSize: integer('file_size').notNull(),
  encryptedData: text('encrypted_data').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const draftOtps = pgTable('draft_otps', {
  id: serial('id').primaryKey(),
  tenantId: integer('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  mobile: text('mobile').notNull(),
  otpCodeHash: text('otp_code_hash').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  attempts: integer('attempts').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow(),
});

export const tenantsRelations = relations(tenants, ({ many }) => ({
  jobPosts: many(jobPosts),
  applications: many(applications),
}));

export const jobPostsRelations = relations(jobPosts, ({ one, many }) => ({
  tenant: one(tenants, {
    fields: [jobPosts.tenantId],
    references: [tenants.id],
  }),
  applications: many(applications),
}));

export const applicationsRelations = relations(applications, ({ one, many }) => ({
  tenant: one(tenants, {
    fields: [applications.tenantId],
    references: [tenants.id],
  }),
  jobPost: one(jobPosts, {
    fields: [applications.jobPostId],
    references: [jobPosts.id],
  }),
  documents: many(applicationDocuments),
}));

export const applicationDocumentsRelations = relations(applicationDocuments, ({ one }) => ({
  application: one(applications, {
    fields: [applicationDocuments.applicationId],
    references: [applications.id],
  }),
}));

export const mongoIntegrations = pgTable('mongo_integrations', {
  id: serial('id').primaryKey(),
  scope: text('scope').notNull().default('platform'), // 'platform' | 'tenant'
  tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
  encryptedUri: text('encrypted_uri').notNull(),
  maskedUri: text('masked_uri').notNull(),
  databaseName: text('database_name').notNull(),
  collectionPrefix: text('collection_prefix').notNull().default(''),
  autoSync: boolean('auto_sync').notNull().default(true),
  status: text('status').notNull().default('connected'), // 'connected' | 'error' | 'disconnected'
  lastError: text('last_error'),
  lastTestedAt: timestamp('last_tested_at'),
  lastSyncedAt: timestamp('last_synced_at'),
  lastSyncSummary: text('last_sync_summary'),
  updatedAt: timestamp('updated_at').defaultNow(),
});

