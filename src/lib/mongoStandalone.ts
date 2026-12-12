import crypto from 'node:crypto';
import type { Express, Request } from 'express';
import { type Db, MongoClient } from 'mongodb';
import {
  checkRateLimit,
  createCaptchaChallenge,
  createSessionToken,
  decryptDocumentPayload,
  encryptDocumentPayload,
  hashOtp,
  hashPassword,
  isSafeAssetOrHttpUrl,
  sanitizeCsvCell,
  tryDecryptDocumentPayload,
  verifyCaptchaChallenge,
  verifyPassword,
} from './crypto.ts';
import {
  formatMongoError,
  maskMongoUri,
  sanitizeMongoUriInput,
  testMongoConnection,
  validateMongoUri,
} from './mongoUtils.ts';
import {
  clearPersistedMongoConfigFromBlobs,
  isLocalDiskPersistenceWritable,
  isNetlifyBlobsAvailable,
  loadPersistedMongoConfigFromBlobs,
  loadPortalStateFromBlobs,
  savePersistedMongoConfigToBlobs,
  savePortalStateToBlobs,
} from './netlifyBlobsPersistence.ts';
import {
  type StandaloneAuthRequest as AuthRequest,
  requireAdmin,
  requireAuth,
  requireSuperAdmin,
} from '../middleware/standaloneAuth.ts';
import type { PaymentChannel } from '../shared/types.ts';
import {
  bulkApplicationUpdateSchema,
  isAcademicCertificateDocType,
  isAllowedDocType,
  isReferenceLetterDocType,
  jobPostSchema,
  jobPostUpdateSchema,
  mongoConfigSchema,
  parseDocumentsJson,
  paymentSchema,
  sanitizeSkillsList,
  serializeDocumentsJson,
  step1Schema,
  step2Schema,
  step3Schema,
  submitSchema,
  superAdminSubscriptionSchema,
  superAdminTenantSchema,
  tenantSettingsSchema,
} from '../shared/validation.ts';

const IDLE_TIMEOUT_MS = 30 * 60 * 1000;

declare global {
  var _standaloneMongoClient: MongoClient | undefined;
  var _standaloneMongoUri: string | undefined;
  var _standaloneLastPingAt: number | undefined;
  var _mongoSeededVerifiedUri: string | undefined;
  var _runtimeUiMongoUri: string | undefined;
  var _runtimeUiMongoDbName: string | undefined;
  var _standaloneBlobsHydrated: boolean | undefined;
  var _standaloneBlobsHydratePromise: Promise<void> | undefined;
  var _standaloneLastMongoCheckAt: number | undefined;
  var _localDiskWritable: boolean | undefined;
  var _ephemeralStore:
    | {
        tenants: any[];
        jobPosts: any[];
        applications: any[];
        documents: any[];
        otps: any[];
        mongoIntegrations: any[];
        superPasswordHash: string;
        seeded: boolean;
        seedVersion?: number;
        userMutated?: boolean;
      }
    | undefined;
}

export function getEnvMongoUri(): string {
  const candidates = [
    process.env.MONGODB_URI,
    process.env.MONGO_URI,
    process.env.MONGODB_CONNECTION_STRING,
    process.env.NETLIFY_DATABASE_URL,
    process.env.DATABASE_URL,
  ];
  for (const raw of candidates) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const cleaned = sanitizeMongoUriInput(raw);
    if (/^mongodb(\+srv)?:\/\//i.test(cleaned)) {
      return cleaned;
    }
  }
  return '';
}

export function getEffectiveMongoUri(): string {
  return getEnvMongoUri() || global._runtimeUiMongoUri || '';
}

function getMongoDbName(): string {
  if (getEnvMongoUri()) {
    return (process.env.MONGODB_DB_NAME || 'banglabank_recruitment').trim();
  }
  return (global._runtimeUiMongoDbName || process.env.MONGODB_DB_NAME || 'banglabank_recruitment').trim();
}

async function getMongoDb(): Promise<Db | null> {
  const uri = getEffectiveMongoUri();
  if (!uri) return null;
  if (global._standaloneMongoClient && global._standaloneMongoUri === uri) {
    const db = global._standaloneMongoClient.db(getMongoDbName());
    const now = Date.now();
    if (global._standaloneLastPingAt && now - global._standaloneLastPingAt < 30_000) {
      return db;
    }
    try {
      await db.command({ ping: 1 });
      global._standaloneLastPingAt = now;
      return db;
    } catch {
      await global._standaloneMongoClient.close().catch(() => {});
      global._standaloneMongoClient = undefined;
      global._standaloneMongoUri = undefined;
      global._standaloneLastPingAt = undefined;
    }
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const client = new MongoClient(uri, {
        maxPoolSize: 5,
        minPoolSize: 1,
        serverSelectionTimeoutMS: 6000,
        connectTimeoutMS: 6000,
      });
      await client.connect();
      global._standaloneMongoClient = client;
      global._standaloneMongoUri = uri;
      global._standaloneLastPingAt = Date.now();
      return client.db(getMongoDbName());
    } catch (err) {
      if (attempt === 1) throw err;
    }
  }
  return null;
}

function buildInitialSeedData() {
  const future10 = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  const future18 = new Date(Date.now() + 18 * 86400000).toISOString().slice(0, 10);
  const future21 = new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10);
  const future25 = new Date(Date.now() + 25 * 86400000).toISOString().slice(0, 10);
  const future30 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const superPassword = process.env.SUPER_ADMIN_PASSWORD || 'super123';

  const tenants = [
    {
      id: 1,
      slug: 'ab-bank-plc',
      subdomain: 'careers.abbl.com',
      nameBn: 'এবি ব্যাংক পিএলসি',
      nameEn: 'AB Bank PLC',
      taglineBn: 'আধুনিক ব্যাংকিং ও আর্থিক সেবায় দক্ষ জনবল নিয়োগ পোর্টাল',
      taglineEn: 'Official Talent Acquisition & Online Recruitment Portal',
      logoUrl: '/assets/aistudio/AB_Bank_logo_5403eb8a.png',
      coverImageUrl: '/assets/aistudio/AB-Bank-Photo-.-1-768x512_360655f5.jpg',
      faviconUrl: '/assets/aistudio/AB_Bank_logo_5403eb8a.png',
      primaryColor: '#D9232E',
      navyColor: '#10101e',
      helplinePhone: '+880 9612-004500',
      helplineEmail: 'careers@abbl.com',
      address: 'The Glass House, 38 Gulshan Avenue, Dhaka-1212',
      idPrefix: 'BJ',
      feeAmount: 1575,
      deadlineDays: 21,
      contactWindowBn: 'আবেদন শেষের ১৫ কার্যদিবসের মধ্যে SMS ও ইমেইলে লিখিত পরীক্ষার প্রবেশপত্র জানানো হবে',
      contactWindowEn: 'Written exam admit card updates will be sent via SMS & email within 15 working days after deadline',
      retentionNoticeBn: 'আপনার NID, পাসপোর্ট ছবি ও সনদপত্রসমূহ AES-256 এনক্রিপ্টেড ভল্টে সংরক্ষিত থাকে এবং নিয়োগ প্রক্রিয়া শেষে ৯০ দিন পর স্বয়ংক্রিয়ভাবে মুছে ফেলা হয়।',
      retentionNoticeEn: 'Your NID, portrait photo, and certificates are stored in AES-256 encrypted storage and automatically purged 90 days after recruitment closure.',
      appSequence: 424,
      isActivePublic: true,
      subscriptionStatus: 'Active',
      subscriptionExpiry: '2027-12-31',
      adminUsername: 'admin',
      adminPasswordHash: hashPassword('admin123'),
      paymentConfigJson: JSON.stringify([
        {
          id: 'gw-bkash',
          method: 'bKash',
          accountNumber: '01711-004500',
          accountType: 'Merchant (Payment)',
          badgeColor: '#ec227a',
          isActive: true,
          instructionsBn: 'বিকাশ অ্যাপের Payment অপশন থেকে ০১৭১১-০০৪৫০০ নম্বরে ফি পাঠান এবং রেফারেন্সে আপনার মোবাইল নম্বর লিখুন।',
          instructionsEn: 'Send fee via bKash Payment to 01711-004500 using your mobile number as reference.',
        },
        {
          id: 'gw-nagad',
          method: 'Nagad',
          accountNumber: '01811-004500',
          accountType: 'Merchant (Payment)',
          badgeColor: '#fd1229',
          isActive: true,
          instructionsBn: 'নগদ অ্যাপের Merchant Pay অপশন থেকে ফি পরিশোধ করে TrxID সংরক্ষণ করুন।',
          instructionsEn: 'Pay via Nagad Merchant Pay to 01811-004500 and save the TrxID.',
        },
        {
          id: 'gw-bank',
          method: 'Bank',
          accountNumber: 'A/C 104-110-0089421 (Motijheel Br.)',
          accountType: 'BEFTN / NPSB Transfer',
          badgeColor: '#16ca55',
          isActive: true,
          instructionsBn: 'এবি ব্যাংক পিএলসি মতিঝিল কর্পোরেট শাখায় ফি ট্রান্সফার করে ট্রানজেকশন রেফারেন্স নম্বর দিন।',
          instructionsEn: 'Transfer fee to Motijheel Corporate Branch A/C and enter the BEFTN/NPSB reference ID.',
        },
        {
          id: 'gw-rocket',
          method: 'Rocket',
          accountNumber: '01700-000000',
          accountType: 'Merchant (Payment)',
          badgeColor: '#8C3494',
          isActive: true,
          instructionsBn: 'ফি পরিশোধ করে TrxID সংরক্ষণ করুন।',
          instructionsEn: 'Pay application fee and save the Transaction ID.',
        },
        {
          id: 'gw-ab-direct',
          method: 'AB DIRECT PAY',
          accountNumber: '1361119801324',
          accountType: 'Merchant (Payment)',
          badgeColor: '#ff0000',
          isActive: true,
          instructionsBn: 'ফি পরিশোধ করে TrxID সংরক্ষণ করুন।',
          instructionsEn: 'Pay application fee and save the Transaction ID.',
        },
      ]),
      customFieldsJson: JSON.stringify({
        requireFatherName: true,
        requireMotherName: true,
        requireAddress: true,
        showExpectedSalary: false,
        requireExperience: false,
        poweredByEnabled: true,
        poweredByText: 'Powered by AB Bank',
        jobStatuses: {
          '1': 'active',
          '2': 'active',
          '3': 'active',
          '5': 'active',
        },
      }),
      createdAt: new Date().toISOString(),
    },
    {
      id: 2,
      slug: 'padma-mercantile',
      subdomain: 'careers.padmamercantile.com.bd',
      nameBn: 'পদ্মা মার্কেন্টাইল ব্যাংক পিএলসি',
      nameEn: 'Padma Mercantile Bank PLC',
      taglineBn: 'ডিজিটাল রিটেইল ও কর্পোরেট ব্যাংকিংয়ে ক্যারিয়ার গড়ুন',
      taglineEn: 'Corporate & Digital Banking Recruitment Hub',
      logoUrl: '/src/assets/images/bank_logo_padma_1796766579317.jpg',
      coverImageUrl: '/assets/aistudio/AB-Bank-Photo-.-1-768x512_360655f5.jpg',
      faviconUrl: '/src/assets/images/bank_logo_padma_1796766579317.jpg',
      primaryColor: '#1D4ED8',
      navyColor: '#0B1F3A',
      helplinePhone: '+880 9617-016205',
      helplineEmail: 'hr@padmamercantile.com.bd',
      address: 'Motijheel C/A, Dhaka-1000',
      idPrefix: 'PM',
      feeAmount: 600,
      deadlineDays: 30,
      contactWindowBn: 'আবেদন যাচাই শেষে ২০ কার্যদিবসের মধ্যে শর্টলিস্টেড প্রার্থীদের সাথে যোগাযোগ করা হবে',
      contactWindowEn: 'Shortlisted candidates will be contacted within 20 working days following verification',
      retentionNoticeBn: 'আবেদনকারীর সকল ব্যক্তিগত নথি এনক্রিপ্টেড সার্ভার স্টোরেজে সুরক্ষিত থাকে।',
      retentionNoticeEn: 'All applicant identity documents remain encrypted at rest under strict access controls.',
      appSequence: 118,
      isActivePublic: false,
      subscriptionStatus: 'Active',
      subscriptionExpiry: '2027-12-31',
      adminUsername: 'padma',
      adminPasswordHash: hashPassword('bank123'),
      paymentConfigJson: JSON.stringify([
        {
          id: 'gw-bkash',
          method: 'bKash',
          accountNumber: '01911-228800',
          accountType: 'Merchant (Payment)',
          badgeColor: '#E2136E',
          isActive: true,
          instructionsBn: 'বিকাশ পেমেন্টের মাধ্যমে ফি পরিশোধ করে ১০ ডিজিটের TrxID লিখুন।',
          instructionsEn: 'Complete payment via bKash Merchant and provide your 10-character TrxID.',
        },
        {
          id: 'gw-nagad',
          method: 'Nagad',
          accountNumber: '01611-228800',
          accountType: 'Merchant (Payment)',
          badgeColor: '#F26522',
          isActive: true,
          instructionsBn: 'নগদ মার্চেন্ট পেমেন্টে ৬০০ টাকা পরিশোধ করুন।',
          instructionsEn: 'Pay BDT 600 via Nagad Merchant Pay.',
        },
      ]),
      customFieldsJson: JSON.stringify({
        requireFatherName: true,
        requireMotherName: true,
        requireAddress: true,
        showExpectedSalary: true,
        requireExperience: true,
        poweredByEnabled: true,
        poweredByText: 'Powered by Padma Mercantile Bank PLC',
      }),
      createdAt: new Date().toISOString(),
    },
  ];

  const jobPosts = [
    {
      id: 1,
      tenantId: 1,
      code: 'MTO-2026-01',
      titleBn: 'ম্যানেজমেন্ট ট্রেইনি অফিসার (MTO)',
      titleEn: 'Management Trainee Officer (MTO)',
      departmentBn: 'জেনারেল ও কর্পোরেট ব্যাংকিং',
      departmentEn: 'General & Corporate Banking',
      circularSummaryBn:
        'সারা দেশের প্রধান শাখাসমূহে নেতৃত্বগুণসম্পন্ন তরুণ স্নাতকদের জন্য ফ্ল্যাগশিপ ১ বছর মেয়াদী ফাস্ট-ট্র্যাক অফিসার ডেভেলপমেন্ট প্রোগ্রাম।',
      circularSummaryEn:
        'Flagship 1-year fast-track leadership development track for high-potential graduates across nationwide corporate & retail branches.',
      educationReqBn:
        'যেকোনো স্বীকৃত বিশ্ববিদ্যালয় থেকে ৪ বছর মেয়াদী স্নাতক/স্নাতকোত্তর (ন্যূনতম সিজিপিএ ৩.০০ / ৪.০০)',
      educationReqEn:
        '4-year Bachelor or Master degree from a recognized university with minimum CGPA 3.00 / 4.00',
      experienceReqBn: 'অভিজ্ঞতা বাধ্যতামূলক নয় (ফ্রেশাররা আবেদন করতে পারবেন)',
      experienceReqEn: 'No prior experience mandatory (Fresh graduates encouraged)',
      ageLimitBn: 'সর্বোচ্চ ৩০ বছর (৩১ ডিসেম্বর ২০২৬ অনুযায়ী)',
      ageLimitEn: 'Maximum 30 years as of 31 Dec 2026',
      salaryRangeBn: 'প্রবেশনকালে ৬০,০০০ টাকা (স্থায়ীকরণের পর ৭৫,০০০+ টাকা)',
      salaryRangeEn: 'BDT 60,000 during probation (BDT 75,000+ upon confirmation)',
      vacancies: 45,
      deadlineDate: future21,
      isActive: true,
    },
    {
      id: 2,
      tenantId: 1,
      code: 'PO-2026-02',
      titleBn: 'প্রবেশনারি অফিসার (ক্রেডিট ও এসএমই)',
      titleEn: 'Probationary Officer (Credit & SME)',
      departmentBn: 'এসএমই ও কৃষি ঋণ বিভাগ',
      departmentEn: 'SME & Credit Risk Division',
      circularSummaryBn:
        'এসএমই ক্লায়েন্ট পোর্টফোলিও মূল্যায়ন, ঋণ ঝুঁকি বিশ্লেষণ ও আঞ্চলিক শাখা পরিচালনার জন্য প্রবেশনারি অফিসার নিয়োগ।',
      circularSummaryEn:
        'Focused on SME portfolio underwriting, credit risk assessment, and regional commercial branch operations.',
      educationReqBn: 'অর্থনীতি, ফিন্যান্স, অ্যাকাউন্টিং বা ব্যবসায় প্রশাসনে স্নাতক/এমবিএ',
      educationReqEn: 'BBA/MBA or Honors/Masters in Economics, Finance, or Accounting',
      experienceReqBn: 'সংশ্লিষ্ট ক্ষেত্রে ০–২ বছরের অভিজ্ঞতা অগ্রাধিকারযোগ্য',
      experienceReqEn: '0–2 years banking or credit appraisal experience preferred',
      ageLimitBn: 'সর্বোচ্চ ৩২ বছর',
      ageLimitEn: 'Maximum 32 years',
      salaryRangeBn: 'মাসিক ৫০,০০০ – ৫৮,০০০ টাকা',
      salaryRangeEn: 'BDT 50,000 – 58,000 monthly',
      vacancies: 60,
      deadlineDate: future18,
      isActive: true,
    },
    {
      id: 3,
      tenantId: 1,
      code: 'ITSEC-2026-03',
      titleBn: 'অফিসার — সাইবার সিকিউরিটি ও কোর ব্যাংকিং',
      titleEn: 'Officer — Cyber Security & Core Banking',
      departmentBn: 'তথ্যপ্রযুক্তি ও ডিজিটাল নিরাপত্তা',
      departmentEn: 'Information Technology & InfoSec',
      circularSummaryBn:
        'কোর ব্যাংকিং অবকাঠামো, SOC মনিটরিং এবং ISO 27001 কমপ্লায়েন্স পরিচালনার জন্য দক্ষ প্রযুক্তি বিশেষজ্ঞ নিয়োগ।',
      circularSummaryEn:
        'Strengthening 24/7 SOC operations, core banking resilience, and Bangladesh Bank ICT compliance.',
      educationReqBn: 'সিএসই / আইটি / ইইই বিষয়ে বিএসসি ইঞ্জিনিয়ারিং',
      educationReqEn: 'B.Sc in CSE / IT / Software Engineering / EEE',
      experienceReqBn: 'ব্যাংক বা ফিনটেক প্রতিষ্ঠানে ন্যূনতম ২ বছরের অভিজ্ঞতা',
      experienceReqEn: 'Minimum 2 years in banking, fintech, or enterprise SOC',
      ageLimitBn: 'সর্বোচ্চ ৩৪ বছর',
      ageLimitEn: 'Maximum 34 years',
      salaryRangeBn: 'মাসিক ৭২,০০০ – ৯০,০০০ টাকা',
      salaryRangeEn: 'BDT 72,000 – 90,000 monthly',
      vacancies: 12,
      deadlineDate: future25,
      isActive: true,
    },
    {
      id: 5,
      tenantId: 1,
      code: 'MREO 23 78 98',
      titleBn: 'এজেন্ট আউটলেট ম্যানেজার',
      titleEn: 'Agent Outlet Manager',
      departmentBn: 'এজেন্ট ব্যাংকিং ডির্পাটমেন্ট',
      departmentEn: 'Agent Banking Department',
      circularSummaryBn:
        'এজেন্ট আউটলেট পরিচালনা করা এবং গ্রাহককে ব্যাংকিং সেবা প্রদান করা এবং এজেন্ট আউটলেটের ব্যবসা বর্ধিত করা।',
      circularSummaryEn:
        'Managing agent outlets, providing banking services to customers, and growing the business of the agent outlets.',
      educationReqBn: 'এস এস সি / এইচ এস সি / বি এ / এর সমমান',
      educationReqEn: 'Equivalent to SSC/HSC/BA',
      experienceReqBn: 'প্রয়োজন নেই (ফ্রেশাররা আবেদন করতে পারবেন)',
      experienceReqEn: 'Not needed',
      ageLimitBn: 'সর্বোচ্চ ৩০ বছর',
      ageLimitEn: 'Maximum 30 years',
      salaryRangeBn: 'আলোচনা সাপেক্ষে',
      salaryRangeEn: 'Negotiable',
      vacancies: 27,
      deadlineDate: future10,
      isActive: true,
    },
    {
      id: 4,
      tenantId: 2,
      code: 'PM-RM-2026',
      titleBn: 'রিলেশনশিপ ম্যানেজার — কর্পোরেট ব্যাংকিং',
      titleEn: 'Relationship Manager — Corporate Banking',
      departmentBn: 'কর্পোরেট ও ট্রেজারি',
      departmentEn: 'Corporate & Treasury',
      circularSummaryBn:
        'বৃহৎ শিল্প ও ট্রেড ফাইন্যান্স গ্রাহকদের সাথে দীর্ঘমেয়াদী কৌশলগত ব্যাংকিং সম্পর্ক গড়ে তোলার জন্য অভিজ্ঞ ব্যাংকার নিয়োগ।',
      circularSummaryEn:
        'Lead structured trade finance, working capital facilities, and institutional client growth.',
      educationReqBn: 'এমবিএ / ফিন্যান্স বা ব্যাংকিংয়ে স্নাতকোত্তর',
      educationReqEn: 'MBA or Master degree in Finance / Banking',
      experienceReqBn: 'বাণিজ্যিক ব্যাংকে ন্যূনতম ৩ বছরের অভিজ্ঞতা',
      experienceReqEn: 'Minimum 3 years in corporate/commercial banking',
      ageLimitBn: 'সর্বোচ্চ ৩৬ বছর',
      ageLimitEn: 'Maximum 36 years',
      salaryRangeBn: 'আলোচনা সাপেক্ষে (আকর্ষণীয় প্যাকেজ)',
      salaryRangeEn: 'Negotiable executive compensation package',
      vacancies: 15,
      deadlineDate: future30,
      isActive: true,
    },
  ];

  const applications = [
    {
      id: 1,
      tenantId: 1,
      jobPostId: 1,
      draftToken: 'seed-draft-bj-417',
      successToken: null,
      successViewedAt: null,
      applicationCode: 'BJ-2026-000417',
      currentStep: 6,
      maxStepReached: 6,
      status: 'verified',
      fullName: 'Tanvir Ahmed Chowdhury',
      fatherName: 'Rafiqul Islam Chowdhury',
      motherName: 'Nasrin Akter',
      dob: '1998-06-14',
      nid: '1998269123456',
      mobile: '01711223344',
      email: 'tanvir.chowdhury@example.com',
      district: 'Dhaka',
      presentAddress: 'Dhanmondi 27, Dhaka-1209',
      expectedSalary: '60000',
      educationJson: JSON.stringify([
        {
          id: 'ed-1',
          degree: 'MBA (Finance)',
          institution: 'University of Dhaka',
          subject: 'Finance & Banking',
          passingYear: '2023',
          result: 'CGPA 3.78',
        },
      ]),
      experienceJson: JSON.stringify([]),
      documentsJson: null,
      paymentMethod: 'bKash',
      senderNumber: '01711223344',
      trxId: 'BKS982341A',
      paymentStatus: 'approved',
      paymentVerifiedAt: new Date(Date.now() - 86400000).toISOString(),
      declarationAccepted: true,
      adminNotes: 'Payment verified and shortlist approved.',
      examSeatPlan: 'Room 402, BIAM Foundation, New Eskaton, Dhaka · 24 May 2026, 10:00 AM',
      lastActivityAt: new Date().toISOString(),
      submittedAt: new Date(Date.now() - 86400000).toISOString(),
      createdAt: new Date(Date.now() - 2 * 86400000).toISOString(),
      updatedAt: new Date(Date.now() - 86400000).toISOString(),
    },
  ];

  return {
    tenants,
    jobPosts,
    applications,
    documents: [] as any[],
    otps: [] as any[],
    mongoIntegrations: [] as any[],
    superPasswordHash: hashPassword(superPassword),
    seeded: true,
    seedVersion: 2,
    userMutated: false,
  };
}

export function isServerPersistenceActive(): boolean {
  return Boolean(
    getEnvMongoUri() ||
      isNetlifyBlobsAvailable() ||
      global._localDiskWritable
  );
}

export async function hydrateStandalonePersistence(): Promise<void> {
  if (global._standaloneBlobsHydrated) {
    if (!getEnvMongoUri() && !global._runtimeUiMongoUri) {
      const now = Date.now();
      if (!global._standaloneLastMongoCheckAt || now - global._standaloneLastMongoCheckAt > 4000) {
        global._standaloneLastMongoCheckAt = now;
        const savedMongo = await loadPersistedMongoConfigFromBlobs().catch(() => null);
        if (savedMongo?.uri) {
          global._runtimeUiMongoUri = savedMongo.uri;
          global._runtimeUiMongoDbName = savedMongo.databaseName || 'banglabank_recruitment';
        }
      }
    }
    return;
  }
  if (global._standaloneBlobsHydratePromise) {
    return global._standaloneBlobsHydratePromise;
  }

  global._standaloneBlobsHydratePromise = (async () => {
    try {
      global._localDiskWritable = await isLocalDiskPersistenceWritable().catch(() => false);

      if (!getEnvMongoUri() && !global._runtimeUiMongoUri) {
        const savedMongo = await loadPersistedMongoConfigFromBlobs();
        if (savedMongo?.uri) {
          global._runtimeUiMongoUri = savedMongo.uri;
          global._runtimeUiMongoDbName = savedMongo.databaseName || 'banglabank_recruitment';
        }
      }

      const savedSnapshot = await loadPortalStateFromBlobs();
      if (savedSnapshot && Array.isArray(savedSnapshot.tenants) && savedSnapshot.tenants.length > 0) {
        const freshSeed = buildInitialSeedData();
        let jobPosts = Array.isArray(savedSnapshot.jobPosts) ? savedSnapshot.jobPosts : freshSeed.jobPosts;
        if ((savedSnapshot.seedVersion ?? 1) < 2) {
          const hasLegacyPlaceholdersOnly =
            jobPosts.length <= 3 &&
            jobPosts.some((j: any) => j.code === 'BJ-2026-01') &&
            !jobPosts.some((j: any) => j.code === 'MREO 23 78 98');
          if (hasLegacyPlaceholdersOnly) {
            jobPosts = freshSeed.jobPosts;
          }
        }
        global._ephemeralStore = {
          tenants: savedSnapshot.tenants,
          jobPosts,
          applications: Array.isArray(savedSnapshot.applications) ? savedSnapshot.applications : [],
          documents: Array.isArray(savedSnapshot.documents) ? savedSnapshot.documents : [],
          otps: [],
          mongoIntegrations: Array.isArray(savedSnapshot.mongoIntegrations)
            ? savedSnapshot.mongoIntegrations
            : [],
          superPasswordHash:
            savedSnapshot.superPasswordHash || freshSeed.superPasswordHash,
          seeded: true,
          seedVersion: 2,
          userMutated: Boolean(savedSnapshot.userMutated),
        };
      }
      global._standaloneBlobsHydrated = true;
    } catch (err) {
      console.warn('Standalone persistence hydration warning:', err);
      global._standaloneBlobsHydrated = true;
    } finally {
      global._standaloneBlobsHydratePromise = undefined;
    }
  })();

  return global._standaloneBlobsHydratePromise;
}

async function persistEphemeralSnapshot(markMutated = true): Promise<void> {
  const store = getEphemeralStore();
  if (markMutated) {
    store.userMutated = true;
  }
  await savePortalStateToBlobs({
    seedVersion: 2,
    tenants: store.tenants,
    jobPosts: store.jobPosts,
    applications: store.applications,
    documents: store.documents,
    mongoIntegrations: store.mongoIntegrations,
    superPasswordHash: store.superPasswordHash,
    userMutated: Boolean(store.userMutated),
  });
}

async function persistMongoSnapshotToBlobs(mongoDb: Db): Promise<void> {
  try {
    const [tenantsRows, jobRows, appRows, docRows, intRows, superUser] = await Promise.all([
      mongoDb.collection('tenants').find().sort({ id: 1 }).toArray(),
      mongoDb.collection('job_posts').find().sort({ id: 1 }).toArray(),
      mongoDb.collection('applications').find().sort({ id: 1 }).toArray(),
      mongoDb.collection('application_documents').find().toArray(),
      mongoDb.collection('mongo_integrations').find().toArray(),
      mongoDb.collection('users').findOne({ uid: 'local-superadmin' }),
    ]);
    if (tenantsRows.length === 0) return;

    const stripId = (rows: any[]) => rows.map(({ _id: _omit, ...rest }) => rest);
    const seed = buildInitialSeedData();
    const superHash = superUser?.passwordHash || seed.superPasswordHash;
    const cleanTenants = stripId(tenantsRows);
    const cleanJobs = stripId(jobRows);
    const cleanApps = stripId(appRows);
    const cleanDocs = stripId(docRows);
    const cleanInts = stripId(intRows);

    // Keep fallback memory synchronized with live MongoDB
    global._ephemeralStore = {
      tenants: cleanTenants,
      jobPosts: cleanJobs,
      applications: cleanApps,
      documents: cleanDocs,
      otps: [],
      mongoIntegrations: cleanInts,
      superPasswordHash: superHash,
      seeded: true,
      seedVersion: 2,
      userMutated: true,
    };

    await savePortalStateToBlobs({
      seedVersion: 2,
      tenants: cleanTenants,
      jobPosts: cleanJobs,
      applications: cleanApps,
      documents: cleanDocs,
      mongoIntegrations: cleanInts,
      superPasswordHash: superHash,
      userMutated: true,
    });
  } catch {
    // Non-fatal fallback mirror
  }
}

function getEphemeralStore() {
  if (!global._ephemeralStore || !global._ephemeralStore.seeded) {
    global._ephemeralStore = buildInitialSeedData();
  }
  return global._ephemeralStore;
}

let _mongoBrandChecked = false;

async function ensureMongoSeeded(mongoDb: Db): Promise<void> {
  const activeKey = `${getEffectiveMongoUri()}::${getMongoDbName()}`;
  if (global._mongoSeededVerifiedUri === activeKey && _mongoBrandChecked) {
    return;
  }
  const tenantsCol = mongoDb.collection('tenants');
  const existingCount = await tenantsCol.countDocuments();
  if (existingCount > 0) {
    global._mongoSeededVerifiedUri = activeKey;
    if (!_mongoBrandChecked) {
      _mongoBrandChecked = true;
      await tenantsCol.updateMany(
        {
          $or: [
            { slug: 'bengal-janata' },
            { nameEn: 'Bengal Janata Bank PLC' },
            { logoUrl: { $regex: 'bank_logo_bengal_' } },
          ],
        },
        {
          $set: {
            slug: 'ab-bank-plc',
            subdomain: 'careers.abbl.com',
            nameBn: 'এবি ব্যাংক পিএলসি',
            nameEn: 'AB Bank PLC',
            logoUrl: '/assets/aistudio/AB_Bank_logo_5403eb8a.png',
            coverImageUrl: '/assets/aistudio/AB-Bank-Photo-.-1-768x512_360655f5.jpg',
            faviconUrl: '/assets/aistudio/AB_Bank_logo_5403eb8a.png',
            primaryColor: '#D9232E',
            helplineEmail: 'careers@abbl.com',
            address: 'The Glass House, 38 Gulshan Avenue, Dhaka-1212',
          },
        }
      );

      // One-time upgrade for databases seeded with only old v1 placeholders (BJ-2026-01/02)
      const metaCol = mongoDb.collection('app_meta');
      const seedMeta = await metaCol.findOne({ _id: 'seed_meta' as any });
      if (!seedMeta || Number((seedMeta as any).version || 1) < 2) {
        const jobsCol = mongoDb.collection('job_posts');
        const existingJobs = await jobsCol.find().toArray();
        const isUntouchedLegacySeed =
          existingJobs.length <= 3 &&
          existingJobs.some((j) => j.code === 'BJ-2026-01') &&
          !existingJobs.some((j) => j.code === 'MREO 23 78 98');
        if (isUntouchedLegacySeed) {
          const fresh = buildInitialSeedData();
          await jobsCol.deleteMany({});
          await jobsCol.insertMany(fresh.jobPosts);
        }
        await metaCol.updateOne(
          { _id: 'seed_meta' as any },
          { $set: { version: 2, updatedAt: new Date().toISOString() } },
          { upsert: true }
        );
      }
    }
    return;
  }

  const seed = buildInitialSeedData();
  await tenantsCol.insertMany(seed.tenants);
  await mongoDb.collection('job_posts').insertMany(seed.jobPosts);
  await mongoDb.collection('applications').insertMany(seed.applications);
  await mongoDb.collection('app_meta').updateOne(
    { _id: 'seed_meta' as any },
    { $set: { version: 2, updatedAt: new Date().toISOString() } },
    { upsert: true }
  );
  await mongoDb.collection('users').updateOne(
    { uid: 'local-superadmin' },
    {
      $setOnInsert: {
        uid: 'local-superadmin',
        email: 'superadmin@banglabank.saas',
        displayName: 'Platform Super Admin',
        role: 'super_admin',
        tenantId: null,
        passwordHash: seed.superPasswordHash,
        createdAt: new Date().toISOString(),
      },
    },
    { upsert: true }
  );
  global._mongoSeededVerifiedUri = activeKey;
}

async function nextSequence(mongoDb: Db | null, collection: 'tenants' | 'job_posts' | 'applications'): Promise<number> {
  if (!mongoDb) {
    const store = getEphemeralStore();
    const list =
      collection === 'tenants'
        ? store.tenants
        : collection === 'job_posts'
        ? store.jobPosts
        : store.applications;
    return list.reduce((max, item) => Math.max(max, Number(item.id || 0)), 0) + 1;
  }
  const latest = await mongoDb.collection(collection).find().sort({ id: -1 }).limit(1).toArray();
  return Number(latest[0]?.id || 0) + 1;
}

function sanitizeTenant(t: Record<string, any>): Record<string, any> {
  const { adminPasswordHash: _omit, _id: _mongoId, ...rest } = t;
  return rest;
}

function checkTenantClosed(tenant: { subscriptionStatus: string; subscriptionExpiry: string }) {
  if (tenant.subscriptionStatus !== 'Active') {
    return { isClosed: true, closedReason: 'suspended' as const };
  }
  const today = new Date().toISOString().slice(0, 10);
  if (tenant.subscriptionExpiry && tenant.subscriptionExpiry < today) {
    return { isClosed: true, closedReason: 'expired' as const };
  }
  return { isClosed: false, closedReason: null };
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) return fwd.split(',')[0].trim();
  return req.ip || 'unknown';
}

function resolveScopedTenantIdForMongo(req: AuthRequest): number | null {
  const requested = req.query.tenantId
    ? Number(req.query.tenantId)
    : req.body?.tenantId
    ? Number(req.body.tenantId)
    : null;
  if (req.adminUser?.tenantId) {
    if (requested && requested !== req.adminUser.tenantId) return null;
    return req.adminUser.tenantId;
  }
  return requested || null;
}

type CircularStatus = 'active' | 'paused' | 'inactive';

function getTenantCustomFields(tenant: any): Record<string, any> {
  try {
    return JSON.parse(tenant?.customFieldsJson || '{}') || {};
  } catch {
    return {};
  }
}

function resolveJobCircularStatus(job: any, tenant?: any): CircularStatus {
  const cf = tenant ? getTenantCustomFields(tenant) : {};
  const mapped = cf?.jobStatuses?.[String(job.id)];
  if (mapped === 'active' || mapped === 'paused' || mapped === 'inactive') {
    if (job.isActive && mapped !== 'active') return 'active';
    return mapped;
  }
  return job.isActive ? 'active' : 'paused';
}

function decorateJobWithStatus(job: any, tenant?: any) {
  const { _id: _, ...rest } = job;
  return {
    ...rest,
    circularStatus: resolveJobCircularStatus(rest, tenant),
  };
}

function buildStandaloneMongoStatus(
  row: any | null,
  scope: 'platform' | 'tenant',
  tenantId: number | null,
  hasActiveMongoDb: boolean
) {
  const envUri = getEnvMongoUri();
  const runtimeUri = !envUri ? global._runtimeUiMongoUri || '' : '';
  const activeFallbackUri = envUri || runtimeUri;
  const dbMode = hasActiveMongoDb || Boolean(activeFallbackUri) ? ('mongodb' as const) : ('ephemeral' as const);
  const persistent = isServerPersistenceActive();

  if (!row) {
    if (activeFallbackUri) {
      return {
        configured: true,
        source: envUri ? ('env' as const) : ('database' as const),
        scope,
        tenantId,
        maskedUri: maskMongoUri(activeFallbackUri),
        databaseName: getMongoDbName(),
        collectionPrefix: '',
        autoSync: true,
        status: 'connected' as const,
        lastError: null,
        lastTestedAt: null,
        lastSyncedAt: null,
        lastSyncSummary: null,
        dbMode,
        persistent,
      };
    }
    return {
      configured: false,
      source: 'none' as const,
      scope,
      tenantId,
      maskedUri: '',
      databaseName: scope === 'platform' ? 'banglabank_recruitment' : `org_${tenantId}_recruitment`,
      collectionPrefix: scope === 'platform' ? '' : `org_${tenantId}_`,
      autoSync: true,
      status: 'disconnected' as const,
      lastError: null,
      lastTestedAt: null,
      lastSyncedAt: null,
      lastSyncSummary: null,
      dbMode,
      persistent,
    };
  }
  let summary = null;
  if (row.lastSyncSummary) {
    try {
      summary = typeof row.lastSyncSummary === 'string' ? JSON.parse(row.lastSyncSummary) : row.lastSyncSummary;
    } catch {
      summary = null;
    }
  }
  return {
    configured: true,
    source: 'database' as const,
    scope,
    tenantId,
    maskedUri: row.maskedUri,
    databaseName: row.databaseName,
    collectionPrefix: row.collectionPrefix || '',
    autoSync: Boolean(row.autoSync),
    status: row.status || 'connected',
    lastError: row.lastError || null,
    lastTestedAt: row.lastTestedAt || null,
    lastSyncedAt: row.lastSyncedAt || null,
    lastSyncSummary: summary,
    dbMode: 'mongodb' as const,
    persistent,
  };
}

export function mountStandaloneRouter(app: Express) {
  async function getCtx() {
    await hydrateStandalonePersistence();
    const mongoDb = await getMongoDb().catch(() => null);
    if (mongoDb) {
      await ensureMongoSeeded(mongoDb);
      return { mongoDb, store: null };
    }
    return { mongoDb: null, store: getEphemeralStore() };
  }

  async function listTenants(mongoDb: Db | null): Promise<any[]> {
    if (mongoDb) return mongoDb.collection('tenants').find().sort({ id: 1 }).toArray();
    return [...getEphemeralStore().tenants].sort((a, b) => a.id - b.id);
  }

  async function listJobs(mongoDb: Db | null, tenantId?: number): Promise<any[]> {
    if (mongoDb) {
      const q = tenantId ? { tenantId } : {};
      return mongoDb.collection('job_posts').find(q).sort({ id: 1 }).toArray();
    }
    const all = getEphemeralStore().jobPosts;
    return (tenantId ? all.filter((j) => j.tenantId === tenantId) : all).sort((a, b) => a.id - b.id);
  }

  async function listApplications(mongoDb: Db | null, tenantId?: number): Promise<any[]> {
    if (mongoDb) {
      const q = tenantId ? { tenantId } : {};
      return mongoDb.collection('applications').find(q).sort({ id: -1 }).toArray();
    }
    const all = getEphemeralStore().applications;
    return (tenantId ? all.filter((a) => a.tenantId === tenantId) : all).sort((a, b) => b.id - a.id);
  }

  async function listDocuments(mongoDb: Db | null, applicationId?: number): Promise<any[]> {
    if (mongoDb) {
      const q = applicationId ? { applicationId } : {};
      return mongoDb.collection('application_documents').find(q).toArray();
    }
    const all = getEphemeralStore().documents;
    return applicationId ? all.filter((d) => d.applicationId === applicationId) : all;
  }

  async function setTenantJobCircularStatus(
    mongoDb: Db | null,
    tenantId: number,
    jobId: number,
    circularStatus: CircularStatus
  ): Promise<void> {
    const allTenants = await listTenants(mongoDb);
    const tenant = allTenants.find((t) => t.id === tenantId);
    if (!tenant) return;
    const cf = getTenantCustomFields(tenant);
    const jobStatuses = { ...(cf.jobStatuses || {}), [String(jobId)]: circularStatus };
    const nextCf = JSON.stringify({ ...cf, jobStatuses });
    if (mongoDb) {
      await mongoDb.collection('tenants').updateOne({ id: tenantId }, { $set: { customFieldsJson: nextCf } });
    } else {
      tenant.customFieldsJson = nextCf;
    }
  }

  async function getDocDataUri(
    mongoDb: Db | null,
    applicationId: number,
    docType: string
  ): Promise<string | null> {
    const docs = mongoDb
      ? await mongoDb.collection('application_documents').find({ applicationId, docType }).toArray()
      : getEphemeralStore().documents.filter((d) => d.applicationId === applicationId && d.docType === docType);
    if (!docs[0]) return null;
    try {
      return `data:${docs[0].mimeType};base64,${decryptDocumentPayload(docs[0].encryptedData)}`;
    } catch {
      return null;
    }
  }

  async function getStandaloneIntegrationRow(mongoDb: Db | null, scope: 'platform' | 'tenant', tenantId: number | null) {
    if (mongoDb) {
      return mongoDb.collection('mongo_integrations').findOne({ scope, tenantId });
    }
    return (
      getEphemeralStore().mongoIntegrations.find((r) => r.scope === scope && r.tenantId === tenantId) ||
      null
    );
  }

  async function runStandaloneSyncToMongo(params: {
    sourceMongoDb: Db | null;
    uri: string;
    databaseName: string;
    collectionPrefix?: string;
    tenantId?: number | null;
    preserveExistingIfTargetPopulated?: boolean;
  }): Promise<{ tenantsSynced: number; jobsSynced: number; applicationsSynced: number; pulledFromExisting?: boolean }> {
    const check = validateMongoUri(params.uri);
    if (!check.ok) throw new Error(check.error);

    const prefix = (params.collectionPrefix || '').trim();
    const client = new MongoClient(check.uri, {
      serverSelectionTimeoutMS: 8000,
      connectTimeoutMS: 8000,
    });
    try {
      await client.connect();
      const targetDb = client.db(params.databaseName);

      // If reconnecting from an untouched cold start and target MongoDB already holds saved data,
      // preserve MongoDB data and pull it into Blobs instead of overwriting with defaults.
      if (params.preserveExistingIfTargetPopulated && !params.sourceMongoDb) {
        const existingTenantCount = await targetDb.collection(`${prefix}tenants`).countDocuments();
        if (existingTenantCount > 0) {
          if (!prefix) {
            await persistMongoSnapshotToBlobs(targetDb);
          }
          const [tCount, jCount, aCount] = await Promise.all([
            targetDb.collection(`${prefix}tenants`).countDocuments(),
            targetDb.collection(`${prefix}job_posts`).countDocuments(),
            targetDb.collection(`${prefix}applications`).countDocuments(),
          ]);
          return {
            tenantsSynced: tCount,
            jobsSynced: jCount,
            applicationsSynced: aCount,
            pulledFromExisting: true,
          };
        }
      }

      const [tenantRows, jobRows, appRows, allDocs] = await Promise.all([
        listTenants(params.sourceMongoDb).then((rows) =>
          params.tenantId ? rows.filter((t) => t.id === params.tenantId) : rows
        ),
        listJobs(params.sourceMongoDb, params.tenantId || undefined),
        listApplications(params.sourceMongoDb, params.tenantId || undefined),
        listDocuments(params.sourceMongoDb),
      ]);

      const appIdSet = new Set(appRows.map((a) => a.id));
      const docRows = params.tenantId
        ? allDocs.filter((d) => appIdSet.has(d.applicationId))
        : allDocs;

      if (tenantRows.length > 0) {
        await targetDb.collection(`${prefix}tenants`).bulkWrite(
          tenantRows.map(({ _id: _omitId, ...tenantDoc }) => ({
            updateOne: {
              filter: { id: tenantDoc.id },
              update: { $set: { ...tenantDoc, syncedAt: new Date() } },
              upsert: true,
            },
          }))
        );
      }
      if (jobRows.length > 0) {
        await targetDb.collection(`${prefix}job_posts`).bulkWrite(
          jobRows.map(({ _id: _, ...j }) => ({
            updateOne: {
              filter: { id: j.id },
              update: { $set: { ...j, syncedAt: new Date() } },
              upsert: true,
            },
          }))
        );
      }
      if (appRows.length > 0) {
        await targetDb.collection(`${prefix}applications`).bulkWrite(
          appRows.map(({ _id: _, ...a }) => ({
            updateOne: {
              filter: { id: a.id },
              update: { $set: { ...a, syncedAt: new Date() } },
              upsert: true,
            },
          }))
        );
      }
      if (docRows.length > 0) {
        await targetDb.collection(`${prefix}application_documents`).bulkWrite(
          docRows.map(({ _id: _, ...d }) => ({
            updateOne: {
              filter: { id: d.id },
              update: { $set: { ...d, syncedAt: new Date() } },
              upsert: true,
            },
          }))
        );
      }
      await targetDb.collection(`${prefix}app_meta`).updateOne(
        { _id: 'seed_meta' as any },
        { $set: { version: 2, updatedAt: new Date().toISOString() } },
        { upsert: true }
      );
      return {
        tenantsSynced: tenantRows.length,
        jobsSynced: jobRows.length,
        applicationsSynced: appRows.length,
      };
    } finally {
      await client.close().catch(() => {});
    }
  }

  async function runStandaloneAutoMirror(
    sourceMongoDb: Db | null,
    tenantId?: number | null,
    options?: { skipBlobSnapshotWhenMongoActive?: boolean }
  ) {
    try {
      if (sourceMongoDb) {
        if (!options?.skipBlobSnapshotWhenMongoActive) {
          await persistMongoSnapshotToBlobs(sourceMongoDb).catch(() => {});
        }
      } else {
        await persistEphemeralSnapshot().catch(() => {});
      }
      const integrations = sourceMongoDb
        ? await sourceMongoDb.collection('mongo_integrations').find({ autoSync: true, status: 'connected' }).toArray()
        : getEphemeralStore().mongoIntegrations.filter((i) => i.autoSync && i.status === 'connected');

      const targets = integrations.filter(
        (i) =>
          (i.scope === 'platform' && i.tenantId === null) ||
          (tenantId && i.scope === 'tenant' && i.tenantId === tenantId)
      );

      for (const cfg of targets) {
        const uri = tryDecryptDocumentPayload(cfg.encryptedUri);
        if (!uri) continue;
        // Skip redundant self-mirror if already reading & writing the exact same DB + no prefix
        const isSamePrimary =
          sourceMongoDb &&
          uri === getEffectiveMongoUri() &&
          cfg.databaseName === getMongoDbName() &&
          !cfg.collectionPrefix;
        if (isSamePrimary) continue;

        await runStandaloneSyncToMongo({
          sourceMongoDb,
          uri,
          databaseName: cfg.databaseName,
          collectionPrefix: cfg.collectionPrefix,
          tenantId: cfg.scope === 'tenant' ? cfg.tenantId : null,
        }).catch(() => {});
      }
    } catch {
      // background mirror should never break primary write
    }
  }

  // Public Portal
  app.get('/api/public/portal', async (_req, res) => {
    try {
      const { mongoDb } = await getCtx();
      const allTenants = await listTenants(mongoDb);
      const tenant = allTenants.find((t) => t.isActivePublic) || allTenants[0];
      if (!tenant) return res.status(404).json({ error: 'No public recruitment portal configured.' });

      const closure = checkTenantClosed(tenant);
      const jobs = closure.isClosed
        ? []
        : (await listJobs(mongoDb, tenant.id))
            .filter((j) => j.isActive)
            .map((j) => decorateJobWithStatus(j, tenant));

      res.json({
        tenant: sanitizeTenant(tenant),
        jobs,
        isClosed: closure.isClosed,
        closedReason: closure.closedReason,
      });
    } catch (error) {
      console.error('Standalone public portal error:', error);
      res.status(500).json({ error: 'Failed to load public portal.' });
    }
  });

  app.get('/api/tenants/:slug', async (req, res) => {
    try {
      const { mongoDb } = await getCtx();
      const slug = String(req.params.slug || '').trim();
      const allTenants = await listTenants(mongoDb);
      const tenant = allTenants.find((t) => t.slug === slug);
      if (!tenant) return res.status(404).json({ error: 'Recruitment portal not found.' });

      const closure = checkTenantClosed(tenant);
      const jobs = closure.isClosed
        ? []
        : (await listJobs(mongoDb, tenant.id))
            .filter((j) => j.isActive)
            .map((j) => decorateJobWithStatus(j, tenant));

      res.json({
        tenant: sanitizeTenant(tenant),
        jobs,
        isClosed: closure.isClosed,
        closedReason: closure.closedReason,
      });
    } catch {
      res.status(500).json({ error: 'Failed to load job portal.' });
    }
  });

  // Auth Login
  app.post('/api/auth/login', async (req, res) => {
    try {
      const ip = getClientIp(req);
      if (!checkRateLimit(`login:${ip}`, 20, 60_000)) {
        return res.status(429).json({ error: 'Too many login attempts. Please wait a minute.' });
      }
      const { mongoDb } = await getCtx();
      const { mode, username, password } = req.body || {};
      const cleanUser = String(username || '').trim();
      const cleanPass = String(password || '');
      if (!cleanUser || !cleanPass) {
        return res.status(400).json({ error: 'Username and password are required.' });
      }

      if (mode === 'super_admin') {
        if (cleanUser !== 'superadmin') {
          return res.status(401).json({ error: 'Invalid Super Admin credentials.' });
        }
        const envOverride = process.env.SUPER_ADMIN_PASSWORD;
        let storedHash: string | undefined;
        if (mongoDb) {
          const u = await mongoDb.collection('users').findOne({ uid: 'local-superadmin' });
          storedHash = u?.passwordHash;
        } else {
          storedHash = getEphemeralStore().superPasswordHash;
        }
        const defaultSuperPass = envOverride || 'super123';
        const valid = envOverride
          ? cleanPass === envOverride
          : storedHash
          ? verifyPassword(cleanPass, storedHash)
          : cleanPass === defaultSuperPass;
        if (!valid) {
          return res.status(401).json({ error: 'Invalid Super Admin credentials.' });
        }
        const token = createSessionToken({
          role: 'super_admin',
          username: 'superadmin',
          tenantId: null,
          email: 'superadmin@banglabank.saas',
        });
        return res.json({
          token,
          user: {
            role: 'super_admin',
            username: 'superadmin',
            tenantId: null,
            email: 'superadmin@banglabank.saas',
          },
        });
      }

      const allTenants = (await listTenants(mongoDb)).sort(
        (a, b) => Number(Boolean(b.isActivePublic)) - Number(Boolean(a.isActivePublic)) || a.id - b.id
      );
      const matched = allTenants.find((t) => {
        if (t.adminUsername !== cleanUser) return false;
        if (t.adminPasswordHash) return verifyPassword(cleanPass, t.adminPasswordHash);
        // Fallback when tenant documents were mirrored via syncDataToMongo (which omits adminPasswordHash)
        if (cleanUser === 'admin' && cleanPass === 'admin123') return true;
        if (cleanUser === 'padma' && cleanPass === 'bank123') return true;
        return Boolean(process.env.ADMIN_DEFAULT_PASSWORD && cleanPass === process.env.ADMIN_DEFAULT_PASSWORD);
      });
      if (!matched) {
        return res.status(401).json({ error: 'Invalid Organization Admin username or password.' });
      }
      const token = createSessionToken({
        role: 'tenant_admin',
        username: matched.adminUsername,
        tenantId: matched.id,
        email: matched.helplineEmail,
      });
      return res.json({
        token,
        user: {
          role: 'tenant_admin',
          username: matched.adminUsername,
          tenantId: matched.id,
          tenantSlug: matched.slug,
          email: matched.helplineEmail,
        },
        tenant: sanitizeTenant(matched),
      });
    } catch {
      res.status(500).json({ error: 'Authentication service failed.' });
    }
  });

  // Captcha
  app.get('/api/captcha', (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`captcha:${ip}`, 40, 60_000)) {
      return res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
    }
    res.json(createCaptchaChallenge());
  });

  // Wizard: Start / Draft / Ping / Step Save (Exact API paths)
  const startDraftHandler = async (req: Request, res: any) => {
    try {
      const ip = getClientIp(req);
      if (!checkRateLimit(`start:${ip}`, 25, 60_000)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Please wait.' });
      }
      const { mongoDb } = await getCtx();
      const { tenantSlug, jobPostId } = req.body || {};
      const allTenants = await listTenants(mongoDb);
      const tenant = allTenants.find((t) => t.slug === String(tenantSlug || ''));
      if (!tenant) return res.status(404).json({ error: 'Tenant not found.' });
      const closure = checkTenantClosed(tenant);
      if (closure.isClosed) {
        return res.status(403).json({ error: 'Recruitment portal is currently suspended or expired.' });
      }

      let validJobId: number | null = null;
      if (jobPostId) {
        const parsed = step1Schema.safeParse({ jobPostId: Number(jobPostId) });
        if (parsed.success) {
          const jobs = await listJobs(mongoDb, tenant.id);
          const found = jobs.find((j) => j.id === parsed.data.jobPostId && j.isActive);
          if (found) validJobId = found.id;
        }
      }

      const draftToken = crypto.randomUUID();
      const id = await nextSequence(mongoDb, 'applications');
      const now = new Date().toISOString();
      const doc = {
        id,
        tenantId: tenant.id,
        jobPostId: validJobId,
        draftToken,
        successToken: null,
        successViewedAt: null,
        applicationCode: null,
        currentStep: 1,
        maxStepReached: 1,
        status: 'draft',
        fullName: null,
        fatherName: null,
        motherName: null,
        dob: null,
        nid: null,
        mobile: null,
        email: null,
        district: null,
        presentAddress: null,
        expectedSalary: null,
        educationJson: null,
        experienceJson: null,
        documentsJson: null,
        paymentMethod: null,
        senderNumber: null,
        trxId: null,
        paymentStatus: 'unpaid',
        paymentVerifiedAt: null,
        declarationAccepted: false,
        adminNotes: null,
        examSeatPlan: null,
        lastActivityAt: now,
        submittedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      if (mongoDb) {
        await mongoDb.collection('applications').insertOne(doc);
      } else {
        getEphemeralStore().applications.push(doc);
        await persistEphemeralSnapshot();
      }
      res.status(201).json({ draftToken, application: doc });
    } catch {
      res.status(500).json({ error: 'Could not initialize application draft.' });
    }
  };
  app.post('/api/applications/start', startDraftHandler);
  app.post('/api/applications/draft', startDraftHandler);

  app.get('/api/applications/draft/:draftToken', async (req, res) => {
    try {
      const { mongoDb } = await getCtx();
      const token = String(req.params.draftToken || '').trim();
      const appRow = mongoDb
        ? await mongoDb.collection('applications').findOne({ draftToken: token })
        : getEphemeralStore().applications.find((a) => a.draftToken === token);
      if (!appRow) return res.status(404).json({ error: 'Draft not found.' });

      const lastAct = appRow.lastActivityAt ? new Date(appRow.lastActivityAt).getTime() : Date.now();
      const idleExpired = appRow.status === 'draft' && Date.now() - lastAct > IDLE_TIMEOUT_MS;

      const docs = mongoDb
        ? await mongoDb.collection('application_documents').find({ applicationId: appRow.id }).toArray()
        : getEphemeralStore().documents.filter((d) => d.applicationId === appRow.id);

      const { _id: _, ...cleanApp } = appRow;
      res.json({
        application: cleanApp,
        documents: docs.map((d) => {
          let dataUri = '';
          try {
            dataUri = `data:${d.mimeType};base64,${decryptDocumentPayload(d.encryptedData)}`;
          } catch {
            dataUri = '';
          }
          return {
            id: d.id,
            docType: d.docType,
            fileName: d.fileName,
            mimeType: d.mimeType,
            fileSize: d.fileSize,
            dataUri,
          };
        }),
        idleExpired,
      });
    } catch {
      res.status(500).json({ error: 'Failed to load saved application.' });
    }
  });

  app.post('/api/applications/:draftToken/ping', async (req, res) => {
    try {
      const { mongoDb } = await getCtx();
      const token = String(req.params.draftToken || '').trim();
      const now = new Date().toISOString();
      if (mongoDb) {
        await mongoDb.collection('applications').updateOne({ draftToken: token }, { $set: { lastActivityAt: now } });
      } else {
        const row = getEphemeralStore().applications.find((a) => a.draftToken === token);
        if (row) row.lastActivityAt = now;
      }
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to refresh session.' });
    }
  });

  const saveStepHandler = async (req: Request, res: any) => {
    try {
      const ip = getClientIp(req);
      if (!checkRateLimit(`step:${ip}`, 30, 60_000)) {
        return res.status(429).json({ error: 'Too many save requests. Please slow down.' });
      }
      const { mongoDb } = await getCtx();
      const token = String(req.params.draftToken || '').trim();
      const stepNum = Number(req.params.stepNum);
      const existing = mongoDb
        ? await mongoDb.collection('applications').findOne({ draftToken: token })
        : getEphemeralStore().applications.find((a) => a.draftToken === token);
      if (!existing) return res.status(404).json({ error: 'Application draft not found.' });
      if (existing.status === 'submitted_pending' || existing.status === 'verified') {
        return res.status(400).json({ error: 'Submitted applications cannot be edited.' });
      }

      const updateFields: Record<string, any> = {
        lastActivityAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      if (stepNum === 1) {
        const parsed = step1Schema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
        updateFields.jobPostId = parsed.data.jobPostId;
        updateFields.currentStep = 2;
        updateFields.maxStepReached = Math.max(existing.maxStepReached, 2);
      } else if (stepNum === 2) {
        const parsed = step2Schema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
        if (!verifyCaptchaChallenge(parsed.data.captchaId, parsed.data.captchaAnswer)) {
          return res.status(400).json({ error: 'Security verification answer is incorrect or expired.' });
        }
        Object.assign(updateFields, {
          fullName: parsed.data.fullName,
          fatherName: parsed.data.fatherName,
          motherName: parsed.data.motherName,
          dob: parsed.data.dob,
          nid: parsed.data.nid,
          mobile: parsed.data.mobile,
          email: parsed.data.email,
          district: parsed.data.district,
          presentAddress: parsed.data.presentAddress,
          expectedSalary: parsed.data.expectedSalary,
          currentStep: 3,
          maxStepReached: Math.max(existing.maxStepReached, 3),
        });
      } else if (stepNum === 3) {
        const parsed = step3Schema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
        updateFields.educationJson = JSON.stringify(parsed.data.education);
        updateFields.experienceJson = JSON.stringify(parsed.data.experience);
        updateFields.currentStep = 4;
        updateFields.maxStepReached = Math.max(existing.maxStepReached, 4);
      } else if (stepNum === 4) {
        const docs = mongoDb
          ? await mongoDb.collection('application_documents').find({ applicationId: existing.id }).toArray()
          : getEphemeralStore().documents.filter((d) => d.applicationId === existing.id);
        const uploaded = new Set(docs.map((d) => d.docType));
        const missing = ['photo', 'signature', 'cv'].filter((t) => !uploaded.has(t));
        if (!docs.some((d) => isAcademicCertificateDocType(String(d.docType || '')))) {
          missing.push('certificate');
        }
        if (!docs.some((d) => isReferenceLetterDocType(String(d.docType || '')))) {
          missing.push('reference_letter');
        }
        const hasLegacyNid = uploaded.has('nid');
        if (!hasLegacyNid) {
          if (!uploaded.has('nid_front')) missing.push('nid_front');
          if (!uploaded.has('nid_back')) missing.push('nid_back');
        }
        if (missing.length > 0) {
          return res.status(400).json({ error: `Please upload all required documents: ${missing.join(', ')}` });
        }
        const parsedDocsMeta = parseDocumentsJson(existing.documentsJson);
        const nextSkills = Array.isArray(req.body?.skills)
          ? sanitizeSkillsList(req.body.skills)
          : parsedDocsMeta.skills;
        const summaryMap: Record<string, { fileName: string; mimeType: string; fileSize: number }> = {};
        for (const d of docs) {
          summaryMap[d.docType] = {
            fileName: d.fileName,
            mimeType: d.mimeType,
            fileSize: d.fileSize,
          };
        }
        updateFields.documentsJson = serializeDocumentsJson(summaryMap, nextSkills, {
          waitingReason: parsedDocsMeta.waitingReason,
          waitingDuration: parsedDocsMeta.waitingDuration,
        });
        updateFields.currentStep = 5;
        updateFields.maxStepReached = Math.max(existing.maxStepReached, 5);
      } else {
        return res.status(400).json({ error: 'Unsupported step number.' });
      }

      if (mongoDb) {
        await mongoDb.collection('applications').updateOne({ id: existing.id }, { $set: updateFields });
        const { _id: _, ...clean } = { ...existing, ...updateFields };
        void runStandaloneAutoMirror(mongoDb, existing.tenantId, {
          skipBlobSnapshotWhenMongoActive: true,
        });
        return res.json({ application: clean });
      }
      Object.assign(existing, updateFields);
      await runStandaloneAutoMirror(mongoDb, existing.tenantId);
      res.json({ application: existing });
    } catch {
      res.status(500).json({ error: 'Failed to save step.' });
    }
  };
  app.put('/api/applications/:draftToken/step/:stepNum', saveStepHandler);
  app.patch('/api/applications/:draftToken/step/:stepNum', saveStepHandler);

  app.put('/api/applications/:draftToken/skills', async (req, res) => {
    try {
      const { mongoDb } = await getCtx();
      const token = String(req.params.draftToken || '').trim();
      const appRow = mongoDb
        ? await mongoDb.collection('applications').findOne({ draftToken: token })
        : getEphemeralStore().applications.find((a) => a.draftToken === token);
      if (!appRow) return res.status(404).json({ error: 'Draft not found.' });
      if (appRow.status === 'submitted_pending' || appRow.status === 'verified') {
        return res.status(400).json({ error: 'Cannot modify skills after submission.' });
      }
      const skills = sanitizeSkillsList(req.body?.skills);
      const { summaries, waitingReason, waitingDuration } = parseDocumentsJson(appRow.documentsJson);
      const nextDocumentsJson = serializeDocumentsJson(summaries, skills, {
        waitingReason,
        waitingDuration,
      });
      const now = new Date().toISOString();
      if (mongoDb) {
        await mongoDb.collection('applications').updateOne(
          { id: appRow.id },
          { $set: { documentsJson: nextDocumentsJson, lastActivityAt: now, updatedAt: now } }
        );
        void runStandaloneAutoMirror(mongoDb, appRow.tenantId, {
          skipBlobSnapshotWhenMongoActive: true,
        });
      } else {
        appRow.documentsJson = nextDocumentsJson;
        appRow.lastActivityAt = now;
        appRow.updatedAt = now;
        await runStandaloneAutoMirror(mongoDb, appRow.tenantId);
      }
      res.json({ skills, application: { ...appRow, documentsJson: nextDocumentsJson } });
    } catch {
      res.status(500).json({ error: 'Failed to save skills.' });
    }
  });

  app.post('/api/applications/:draftToken/documents', async (req, res) => {
    try {
      const { mongoDb } = await getCtx();
      const token = String(req.params.draftToken || '').trim();
      const { docType, fileName, mimeType, base64Data } = req.body || {};
      if (!isAllowedDocType(docType)) {
        return res.status(400).json({ error: 'Invalid document type.' });
      }
      const normalizedMime =
        String(mimeType || '').toLowerCase() === 'image/jpg'
          ? 'image/jpeg'
          : String(mimeType || '').toLowerCase();
      const isImg = docType === 'photo' || docType === 'signature';
      const allowed = isImg
        ? ['image/jpeg', 'image/png', 'image/webp']
        : ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
      if (!allowed.includes(normalizedMime)) {
        return res.status(400).json({ error: 'Unsupported file format.' });
      }
      const appRow = mongoDb
        ? await mongoDb.collection('applications').findOne({ draftToken: token })
        : getEphemeralStore().applications.find((a) => a.draftToken === token);
      if (!appRow) return res.status(404).json({ error: 'Draft not found.' });
      if (appRow.status === 'submitted_pending' || appRow.status === 'verified') {
        return res.status(400).json({ error: 'Cannot modify documents after submission.' });
      }

      const cleanBase64 = String(base64Data || '').replace(/^data:[^;]+;base64,/, '');
      const encrypted = encryptDocumentPayload(cleanBase64);
      const rawBytes = Math.floor((cleanBase64.length * 3) / 4);
      const record = {
        id: Math.floor(Math.random() * 1_000_000_000),
        applicationId: appRow.id,
        docType,
        fileName: String(fileName || docType).slice(0, 120),
        mimeType: normalizedMime,
        fileSize: rawBytes,
        encryptedData: encrypted,
        createdAt: new Date().toISOString(),
      };

      const parsedDocsMeta = parseDocumentsJson(appRow.documentsJson);
      const existingSkills = parsedDocsMeta.skills;
      const now = new Date().toISOString();

      if (mongoDb) {
        await mongoDb.collection('application_documents').deleteMany({ applicationId: appRow.id, docType });
        await mongoDb.collection('application_documents').insertOne(record);
        const summaryMap: Record<string, { fileName: string; mimeType: string; fileSize: number }> = {
          ...parsedDocsMeta.summaries,
          [docType]: { fileName: record.fileName, mimeType: record.mimeType, fileSize: record.fileSize },
        };
        await mongoDb.collection('applications').updateOne(
          { id: appRow.id },
          {
            $set: {
              documentsJson: serializeDocumentsJson(summaryMap, existingSkills, {
                waitingReason: parsedDocsMeta.waitingReason,
                waitingDuration: parsedDocsMeta.waitingDuration,
              }),
              lastActivityAt: now,
              updatedAt: now,
            },
          }
        );
        void runStandaloneAutoMirror(mongoDb, appRow.tenantId, {
          skipBlobSnapshotWhenMongoActive: true,
        });
      } else {
        const s = getEphemeralStore();
        s.documents = s.documents.filter((d) => !(d.applicationId === appRow.id && d.docType === docType));
        s.documents.push(record);
        const allDocs = s.documents.filter((d) => d.applicationId === appRow.id);
        const summaryMap: Record<string, { fileName: string; mimeType: string; fileSize: number }> = {};
        for (const d of allDocs) {
          summaryMap[d.docType] = { fileName: d.fileName, mimeType: d.mimeType, fileSize: d.fileSize };
        }
        appRow.documentsJson = serializeDocumentsJson(summaryMap, existingSkills, {
          waitingReason: parsedDocsMeta.waitingReason,
          waitingDuration: parsedDocsMeta.waitingDuration,
        });
        appRow.lastActivityAt = now;
        appRow.updatedAt = now;
        await runStandaloneAutoMirror(mongoDb, appRow.tenantId);
      }

      res.json({
        document: {
          id: record.id,
          docType: record.docType,
          fileName: record.fileName,
          mimeType: record.mimeType,
          fileSize: record.fileSize,
          dataUri: `data:${record.mimeType};base64,${cleanBase64}`,
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to encrypt and upload document.' });
    }
  });

  app.delete('/api/applications/:draftToken/documents/:docType', async (req, res) => {
    try {
      const { mongoDb } = await getCtx();
      const token = String(req.params.draftToken || '').trim();
      const docType = String(req.params.docType || '').trim();
      const appRow = mongoDb
        ? await mongoDb.collection('applications').findOne({ draftToken: token })
        : getEphemeralStore().applications.find((a) => a.draftToken === token);
      if (!appRow) return res.status(404).json({ error: 'Draft not found.' });
      if (appRow.status === 'submitted_pending' || appRow.status === 'verified') {
        return res.status(400).json({ error: 'Cannot modify documents after submission.' });
      }
      const parsedDocsMeta = parseDocumentsJson(appRow.documentsJson);
      const existingSkills = parsedDocsMeta.skills;
      const now = new Date().toISOString();
      if (mongoDb) {
        await mongoDb.collection('application_documents').deleteMany({ applicationId: appRow.id, docType });
        const summaryMap = { ...parsedDocsMeta.summaries };
        delete summaryMap[docType];
        await mongoDb.collection('applications').updateOne(
          { id: appRow.id },
          {
            $set: {
              documentsJson: serializeDocumentsJson(summaryMap, existingSkills, {
                waitingReason: parsedDocsMeta.waitingReason,
                waitingDuration: parsedDocsMeta.waitingDuration,
              }),
              lastActivityAt: now,
              updatedAt: now,
            },
          }
        );
        void runStandaloneAutoMirror(mongoDb, appRow.tenantId, {
          skipBlobSnapshotWhenMongoActive: true,
        });
      } else {
        const s = getEphemeralStore();
        s.documents = s.documents.filter((d) => !(d.applicationId === appRow.id && d.docType === docType));
        const summaryMap: Record<string, { fileName: string; mimeType: string; fileSize: number }> = {};
        for (const d of s.documents.filter((x) => x.applicationId === appRow.id)) {
          summaryMap[d.docType] = { fileName: d.fileName, mimeType: d.mimeType, fileSize: d.fileSize };
        }
        appRow.documentsJson = serializeDocumentsJson(summaryMap, existingSkills, {
          waitingReason: parsedDocsMeta.waitingReason,
          waitingDuration: parsedDocsMeta.waitingDuration,
        });
        appRow.lastActivityAt = now;
        appRow.updatedAt = now;
        await runStandaloneAutoMirror(mongoDb, appRow.tenantId);
      }
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete document.' });
    }
  });

  app.post('/api/applications/:draftToken/payment', async (req, res) => {
    try {
      const { mongoDb } = await getCtx();
      const token = String(req.params.draftToken || '').trim();
      const parsed = paymentSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
      const existing = mongoDb
        ? await mongoDb.collection('applications').findOne({ draftToken: token })
        : getEphemeralStore().applications.find((a) => a.draftToken === token);
      if (!existing) return res.status(404).json({ error: 'Application draft not found.' });

      const normalizedTrx = parsed.data.trxId.trim().toUpperCase();
      const allApps = await listApplications(mongoDb);
      const dup = allApps.some(
        (a) =>
          a.id !== existing.id &&
          a.status !== 'rejected' &&
          String(a.trxId || '').toUpperCase() === normalizedTrx
      );
      if (dup) {
        return res.status(409).json({
          error: 'Duplicate Transaction ID detected. This TrxID has already been used.',
        });
      }

      const patch = {
        paymentMethod: parsed.data.paymentMethod.trim(),
        senderNumber: parsed.data.senderNumber,
        trxId: normalizedTrx,
        paymentStatus: 'verifying',
        status: 'payment_verifying',
        currentStep: 6,
        maxStepReached: 6,
        lastActivityAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      if (mongoDb) {
        await mongoDb.collection('applications').updateOne({ id: existing.id }, { $set: patch });
        const updated = await mongoDb.collection('applications').findOne({ id: existing.id });
        const { _id: _, ...clean } = updated!;
        await runStandaloneAutoMirror(mongoDb, existing.tenantId);
        return res.json({ application: clean });
      }
      Object.assign(existing, patch);
      await runStandaloneAutoMirror(mongoDb, existing.tenantId);
      res.json({ application: existing });
    } catch {
      res.status(500).json({ error: 'Payment verification check failed.' });
    }
  });

  app.post('/api/applications/:draftToken/submit', async (req, res) => {
    try {
      const { mongoDb } = await getCtx();
      const token = String(req.params.draftToken || '').trim();
      const parsed = submitSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
      const existing = mongoDb
        ? await mongoDb.collection('applications').findOne({ draftToken: token })
        : getEphemeralStore().applications.find((a) => a.draftToken === token);
      if (!existing) return res.status(404).json({ error: 'Application not found.' });
      if (existing.successToken && existing.applicationCode) {
        return res.json({ successToken: existing.successToken, applicationCode: existing.applicationCode });
      }
      if (!existing.trxId) {
        return res.status(403).json({ error: 'Payment verification is incomplete.' });
      }

      const allTenants = await listTenants(mongoDb);
      const tenant = allTenants.find((t) => t.id === existing.tenantId);
      const nextSeq = Number(tenant?.appSequence || 100) + 1;
      const year = new Date().getFullYear();
      const applicationCode = `${tenant?.idPrefix || 'APP'}-${year}-${String(nextSeq).padStart(6, '0')}`;
      const successToken = crypto.randomBytes(24).toString('hex');
      const now = new Date().toISOString();

      if (mongoDb) {
        await mongoDb.collection('tenants').updateOne({ id: tenant!.id }, { $set: { appSequence: nextSeq } });
        await mongoDb.collection('applications').updateOne(
          { id: existing.id },
          {
            $set: {
              applicationCode,
              successToken,
              declarationAccepted: true,
              status: existing.paymentStatus === 'approved' ? 'verified' : 'submitted_pending',
              submittedAt: now,
              lastActivityAt: now,
              updatedAt: now,
            },
          }
        );
      } else {
        if (tenant) tenant.appSequence = nextSeq;
        Object.assign(existing, {
          applicationCode,
          successToken,
          declarationAccepted: true,
          status: existing.paymentStatus === 'approved' ? 'verified' : 'submitted_pending',
          submittedAt: now,
          lastActivityAt: now,
          updatedAt: now,
        });
      }

      await runStandaloneAutoMirror(mongoDb, existing.tenantId);

      res.json({ successToken, applicationCode });
    } catch {
      res.status(500).json({ error: 'Failed to finalize application.' });
    }
  });

  app.get('/api/applications/success/:token', async (req, res) => {
    try {
      const { mongoDb } = await getCtx();
      const token = String(req.params.token || '').trim();
      const appRow = mongoDb
        ? await mongoDb.collection('applications').findOne({ successToken: token })
        : getEphemeralStore().applications.find((a) => a.successToken === token);
      if (!appRow) return res.status(404).json({ error: 'Confirmation card not found.' });

      const allTenants = await listTenants(mongoDb);
      const tenant = allTenants.find((t) => t.id === appRow.tenantId);
      const jobs = await listJobs(mongoDb, appRow.tenantId);
      const job = jobs.find((j) => j.id === appRow.jobPostId) || null;
      const [photoDataUri, signatureDataUri] = await Promise.all([
        getDocDataUri(mongoDb, appRow.id, 'photo'),
        getDocDataUri(mongoDb, appRow.id, 'signature'),
      ]);

      const isFirstView = !appRow.successViewedAt;
      if (isFirstView) {
        const now = new Date().toISOString();
        if (mongoDb) {
          await mongoDb.collection('applications').updateOne({ id: appRow.id }, { $set: { successViewedAt: now } });
        } else {
          appRow.successViewedAt = now;
        }
      }

      res.json({
        isFirstView,
        application: {
          applicationCode: appRow.applicationCode,
          fullName: appRow.fullName,
          fatherName: appRow.fatherName,
          motherName: appRow.motherName,
          dob: appRow.dob,
          nid: appRow.nid,
          mobile: appRow.mobile,
          email: appRow.email,
          district: appRow.district,
          presentAddress: appRow.presentAddress,
          education: appRow.educationJson ? JSON.parse(appRow.educationJson) : [],
          experience: appRow.experienceJson ? JSON.parse(appRow.experienceJson) : [],
          paymentMethod: appRow.paymentMethod,
          trxId: appRow.trxId,
          paymentStatus: appRow.paymentStatus,
          status: appRow.status,
          examSeatPlan: appRow.examSeatPlan,
          submittedAt: appRow.submittedAt,
          updatedAt: appRow.updatedAt,
        },
        tenant: tenant ? sanitizeTenant(tenant) : null,
        job,
        photoDataUri,
        signatureDataUri,
      });
    } catch {
      res.status(500).json({ error: 'Failed to load confirmation card.' });
    }
  });

  app.get('/api/status', async (req, res) => {
    try {
      const { mongoDb } = await getCtx();
      const code = String(req.query.id || '').trim().toUpperCase();
      if (!code) return res.status(400).json({ error: 'Application ID is required.' });
      const escapedCode = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match = mongoDb
        ? await mongoDb
            .collection('applications')
            .findOne({ applicationCode: { $regex: `^${escapedCode}$`, $options: 'i' } })
        : getEphemeralStore().applications.find(
            (a) => String(a.applicationCode || '').toUpperCase() === code
          );
      if (!match) return res.status(404).json({ error: 'No application found with that ID.' });

      const [tenant, job, photoDataUri, signatureDataUri] = await Promise.all([
        mongoDb
          ? mongoDb.collection('tenants').findOne({ id: match.tenantId })
          : Promise.resolve(getEphemeralStore().tenants.find((t) => t.id === match.tenantId) || null),
        match.jobPostId
          ? mongoDb
            ? mongoDb.collection('job_posts').findOne({ id: match.jobPostId })
            : Promise.resolve(getEphemeralStore().jobPosts.find((j) => j.id === match.jobPostId) || null)
          : Promise.resolve(null),
        getDocDataUri(mongoDb, match.id, 'photo'),
        getDocDataUri(mongoDb, match.id, 'signature'),
      ]);

      const rawNid = String(match.nid || match.nidMasked || '');
      const maskedNid =
        match.nidMasked ||
        (rawNid.length > 4 ? `${'*'.repeat(rawNid.length - 4)}${rawNid.slice(-4)}` : rawNid);
      const parsedMeta = parseDocumentsJson(match.documentsJson);
      const waitingReason =
        (typeof match.waitingReason === 'string' && match.waitingReason.trim()) ||
        parsedMeta.waitingReason ||
        null;
      const waitingDuration =
        (typeof match.waitingDuration === 'string' && match.waitingDuration.trim()) ||
        parsedMeta.waitingDuration ||
        null;

      res.json({
        applicationCode: match.applicationCode,
        status: match.status,
        paymentStatus: match.paymentStatus,
        submittedAt: match.submittedAt,
        updatedAt: match.updatedAt,
        fullName: match.fullName,
        fatherName: match.fatherName,
        motherName: match.motherName,
        dob: match.dob,
        nid: maskedNid,
        mobile: match.mobile,
        email: match.email,
        district: match.district,
        presentAddress: match.presentAddress,
        paymentMethod: match.paymentMethod,
        trxId: match.trxId,
        examSeatPlan: match.examSeatPlan,
        adminNotes: match.adminNotes || null,
        waitingReason,
        waitingDuration,
        education: match.educationJson
          ? JSON.parse(match.educationJson)
          : Array.isArray(match.education)
          ? match.education
          : [],
        experience: match.experienceJson
          ? JSON.parse(match.experienceJson)
          : Array.isArray(match.experience)
          ? match.experience
          : [],
        photoDataUri,
        signatureDataUri,
        tenant: tenant ? sanitizeTenant(tenant) : null,
        job: job
          ? { titleBn: job.titleBn, titleEn: job.titleEn, code: job.code, deadlineDate: job.deadlineDate }
          : null,
      });
    } catch {
      res.status(500).json({ error: 'Failed to look up application status.' });
    }
  });

  // OTP Draft Recovery
  app.post('/api/otp/request', async (req, res) => {
    try {
      const { mongoDb } = await getCtx();
      const { tenantSlug, mobile } = req.body || {};
      const cleanMobile = String(mobile || '').trim();
      if (!/^01[3-9]\d{8}$/.test(cleanMobile)) {
        return res.status(400).json({ error: 'Enter a valid 11-digit BD mobile number.' });
      }
      const allTenants = await listTenants(mongoDb);
      const tenant = allTenants.find((t) => t.slug === String(tenantSlug || ''));
      if (!tenant) return res.status(404).json({ error: 'Recruitment portal not found.' });

      const apps = (await listApplications(mongoDb, tenant.id)).filter(
        (a) => a.mobile === cleanMobile && (a.status === 'draft' || a.status === 'payment_verifying')
      );
      if (apps.length === 0) {
        return res.status(404).json({ error: 'No saved draft found for this mobile number under this portal.' });
      }

      const otpCode = String(crypto.randomInt(100000, 999999));
      const otpEntry = {
        tenantId: tenant.id,
        mobile: cleanMobile,
        otpCodeHash: hashOtp(cleanMobile, otpCode),
        expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        attempts: 0,
      };
      if (mongoDb) {
        await mongoDb.collection('draft_otps').insertOne(otpEntry);
      } else {
        getEphemeralStore().otps.push(otpEntry);
      }
      res.json({ sent: true, expiresInMinutes: 10, demoOtpHint: otpCode });
    } catch {
      res.status(500).json({ error: 'Failed to generate recovery OTP.' });
    }
  });

  app.post('/api/otp/verify', async (req, res) => {
    try {
      const { mongoDb } = await getCtx();
      const { tenantSlug, mobile, otp } = req.body || {};
      const cleanMobile = String(mobile || '').trim();
      const cleanOtp = String(otp || '').trim();
      const allTenants = await listTenants(mongoDb);
      const tenant = allTenants.find((t) => t.slug === String(tenantSlug || ''));
      if (!tenant) return res.status(404).json({ error: 'Recruitment portal not found.' });

      const otpRow = mongoDb
        ? (
            await mongoDb
              .collection('draft_otps')
              .find({ tenantId: tenant.id, mobile: cleanMobile })
              .sort({ _id: -1 })
              .limit(1)
              .toArray()
          )[0]
        : [...getEphemeralStore().otps]
            .reverse()
            .find((o) => o.tenantId === tenant.id && o.mobile === cleanMobile);

      if (!otpRow || new Date(otpRow.expiresAt).getTime() < Date.now()) {
        return res.status(400).json({ error: 'OTP expired or not requested.' });
      }
      if (hashOtp(cleanMobile, cleanOtp) !== otpRow.otpCodeHash) {
        return res.status(400).json({ error: 'Invalid OTP code.' });
      }
      const drafts = (await listApplications(mongoDb, tenant.id)).filter(
        (a) => a.mobile === cleanMobile && (a.status === 'draft' || a.status === 'payment_verifying')
      );
      if (!drafts[0]) return res.status(404).json({ error: 'No active draft found.' });
      res.json({ draftToken: drafts[0].draftToken, drafts });
    } catch {
      res.status(500).json({ error: 'Failed to verify OTP.' });
    }
  });

  // Super Admin Tenants & Integrations
  app.get('/api/super-admin/tenants', requireAuth, requireAdmin, requireSuperAdmin, async (_req, res) => {
    try {
      const { mongoDb } = await getCtx();
      const [allTenants, allApps, allJobs] = await Promise.all([
        listTenants(mongoDb),
        listApplications(mongoDb),
        listJobs(mongoDb),
      ]);
      const today = new Date().toISOString().slice(0, 10);
      const in30Days = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
      const enriched: Array<Record<string, any>> = allTenants.map((t) => {
        const apps = allApps.filter((a) => a.tenantId === t.id);
        const verified = apps.filter((a) => a.status === 'verified').length;
        const pending = apps.filter(
          (a) => a.status === 'submitted_pending' || a.status === 'payment_verifying'
        ).length;
        const paidCount = apps.filter(
          (a) => a.paymentMethod && a.paymentStatus !== 'unpaid' && a.paymentStatus !== 'rejected'
        ).length;
        return {
          ...sanitizeTenant(t),
          applicantCount: apps.length,
          verifiedCount: verified,
          pendingCount: pending,
          activeJobCount: allJobs.filter((j) => j.tenantId === t.id && j.isActive).length,
          revenueBdt: paidCount * (t.feeAmount || 500),
        };
      });

      const platformStats = {
        totalOrgs: enriched.length,
        activeSubs: enriched.filter((t) => t.subscriptionStatus === 'Active' && t.subscriptionExpiry >= today).length,
        suspendedSubs: enriched.filter((t) => t.subscriptionStatus !== 'Active' || t.subscriptionExpiry < today).length,
        expiringSoonCount: enriched.filter(
          (t) => t.subscriptionStatus === 'Active' && t.subscriptionExpiry >= today && t.subscriptionExpiry <= in30Days
        ).length,
        totalApplicants: enriched.reduce((s, t) => s + t.applicantCount, 0),
        totalVerified: enriched.reduce((s, t) => s + t.verifiedCount, 0),
        totalPending: enriched.reduce((s, t) => s + t.pendingCount, 0),
        totalRevenueBdt: enriched.reduce((s, t) => s + t.revenueBdt, 0),
        totalActiveJobs: enriched.reduce((s, t) => s + t.activeJobCount, 0),
      };

      const tenantMap = new Map(allTenants.map((t) => [t.id, t]));
      const jobMap = new Map(allJobs.map((j) => [j.id, j]));
      const sortedFeedApps = [...allApps]
        .filter((a) => a.status !== 'draft')
        .sort((a, b) => {
          const ta = new Date(a.submittedAt || a.updatedAt || 0).getTime();
          const tb = new Date(b.submittedAt || b.updatedAt || 0).getTime();
          if (tb !== ta) return tb - ta;
          return (b.id || 0) - (a.id || 0);
        });

      const recentGlobalApps = sortedFeedApps
        .slice(0, 250)
        .map((a) => {
          const t = tenantMap.get(a.tenantId);
          const j = a.jobPostId ? jobMap.get(a.jobPostId) : null;
          const rawNid = String(a.nid || '');
          const maskedNid = rawNid.length > 4 ? `${'*'.repeat(rawNid.length - 4)}${rawNid.slice(-4)}` : rawNid;
          const parsedDocs = parseDocumentsJson(a.documentsJson);
          return {
            id: a.id,
            tenantId: a.tenantId,
            tenantNameEn: t?.nameEn || '',
            tenantPrefix: t?.idPrefix || '',
            applicationCode: a.applicationCode,
            fullName: a.fullName,
            nid: maskedNid,
            mobile: a.mobile,
            district: a.district,
            jobTitleEn: j?.titleEn || '',
            paymentMethod: a.paymentMethod,
            trxId: a.trxId,
            feeAmount: t?.feeAmount || 0,
            status: a.status,
            paymentStatus: a.paymentStatus,
            examSeatPlan: a.examSeatPlan || null,
            waitingReason: (a as any).waitingReason ?? parsedDocs.waitingReason ?? null,
            waitingDuration: (a as any).waitingDuration ?? parsedDocs.waitingDuration ?? null,
            submittedAt: a.submittedAt || a.updatedAt,
          };
        });

      res.json({ tenants: enriched, platformStats, recentGlobalApps });
    } catch {
      res.status(500).json({ error: 'Failed to load client organizations.' });
    }
  });

  app.get('/api/super-admin/tenants/:id/overview', requireAuth, requireAdmin, requireSuperAdmin, async (req, res) => {
    const { mongoDb } = await getCtx();
    const id = Number(req.params.id);
    const allTenants = await listTenants(mongoDb);
    const tenant = allTenants.find((t) => t.id === id);
    if (!tenant) return res.status(404).json({ error: 'Organization not found.' });
    const [jobs, apps] = await Promise.all([listJobs(mongoDb, id), listApplications(mongoDb, id)]);
    let gateways: PaymentChannel[] = [];
    try {
      gateways = JSON.parse(tenant.paymentConfigJson);
    } catch {
      gateways = [];
    }
    res.json({
      tenant: sanitizeTenant(tenant),
      jobs: jobs.map((j) => ({
        ...decorateJobWithStatus(j, tenant),
        applicantCount: apps.filter((a) => a.jobPostId === j.id).length,
      })),
      gateways,
      recentApps: apps.slice(0, 100).map((a) => ({
        id: a.id,
        applicationCode: a.applicationCode,
        fullName: a.fullName,
        nid: a.nid ? `${'*'.repeat(Math.max(0, a.nid.length - 4))}${a.nid.slice(-4)}` : '',
        mobile: a.mobile,
        district: a.district,
        paymentMethod: a.paymentMethod,
        trxId: a.trxId,
        status: a.status,
        paymentStatus: a.paymentStatus,
        examSeatPlan: a.examSeatPlan,
        submittedAt: a.submittedAt || a.updatedAt,
      })),
      summary: {
        totalApps: apps.length,
        verifiedApps: apps.filter((a) => a.status === 'verified').length,
        pendingApps: apps.filter((a) => a.status === 'submitted_pending' || a.status === 'payment_verifying').length,
        rejectedApps: apps.filter((a) => a.status === 'rejected').length,
      },
    });
  });

  app.post('/api/super-admin/tenants', requireAuth, requireAdmin, requireSuperAdmin, async (req, res) => {
    const { mongoDb } = await getCtx();
    const parsed = superAdminTenantSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    if (!parsed.data.adminPassword || parsed.data.adminPassword.length < 4) {
      return res.status(400).json({ error: 'Admin password required.' });
    }
    if (!isSafeAssetOrHttpUrl(parsed.data.logoUrl)) return res.status(400).json({ error: 'Invalid logo URL.' });
    const coverUrl = parsed.data.coverImageUrl || '/assets/aistudio/AB-Bank-Photo-.-1-768x512_360655f5.jpg';
    if (!isSafeAssetOrHttpUrl(coverUrl)) return res.status(400).json({ error: 'Invalid cover image URL.' });

    const { poweredByEnabled, poweredByText, ...tenantBaseData } = parsed.data;
    const newId = await nextSequence(mongoDb, 'tenants');
    const created = {
      id: newId,
      ...tenantBaseData,
      coverImageUrl: coverUrl,
      idPrefix: parsed.data.idPrefix.toUpperCase(),
      faviconUrl: parsed.data.logoUrl,
      retentionNoticeBn: 'AES-256 এনক্রিপ্টেড ভল্টে সংরক্ষিত।',
      retentionNoticeEn: 'Encrypted at rest via AES-256.',
      appSequence: 100,
      adminPasswordHash: hashPassword(parsed.data.adminPassword),
      paymentConfigJson: JSON.stringify([
        {
          id: 'gw-bkash',
          method: 'bKash',
          accountNumber: '01700-000000',
          accountType: 'Merchant (Payment)',
          badgeColor: '#E2136E',
          isActive: true,
          instructionsBn: 'বিকাশ পেমেন্টের মাধ্যমে ফি পরিশোধ করুন।',
          instructionsEn: 'Pay via bKash Merchant.',
        },
      ]),
      customFieldsJson: JSON.stringify({
        requireFatherName: true,
        requireMotherName: true,
        requireAddress: true,
        showExpectedSalary: false,
        requireExperience: false,
        poweredByEnabled: poweredByEnabled ?? true,
        poweredByText: poweredByText?.trim() || `Powered by ${parsed.data.nameEn}`,
      }),
      createdAt: new Date().toISOString(),
    };
    const defaultJob = {
      id: await nextSequence(mongoDb, 'job_posts'),
      tenantId: newId,
      code: `${created.idPrefix}-2026-01`,
      titleBn: 'ম্যানেজমেন্ট ট্রেইনি / অফিসার',
      titleEn: 'Management Trainee / Officer',
      departmentBn: 'সাধারণ ও কর্পোরেট বিভাগ',
      departmentEn: 'General & Corporate Operations',
      circularSummaryBn: `${created.nameBn}-এ দক্ষ ও উদ্যমী স্নাতকদের জন্য অফিশিয়াল নিয়োগ বিজ্ঞপ্তি।`,
      circularSummaryEn: `Official recruitment opening for graduates at ${created.nameEn}.`,
      educationReqBn: 'স্নাতক / স্নাতকোত্তর ডিগ্রি',
      educationReqEn: 'Bachelor or Master degree from a recognized university',
      experienceReqBn: 'অভিজ্ঞতা অগ্রাধিকারযোগ্য',
      experienceReqEn: 'Fresh graduates or experienced candidates encouraged',
      ageLimitBn: 'সর্বোচ্চ ৩০ বছর',
      ageLimitEn: 'Maximum 30 years',
      salaryRangeBn: 'প্রতিষ্ঠানের বেতন কাঠামো অনুযায়ী',
      salaryRangeEn: 'Competitive institutional package',
      vacancies: 25,
      deadlineDate: new Date(Date.now() + parsed.data.deadlineDays * 86400000).toISOString().slice(0, 10),
      isActive: true,
    };

    if (mongoDb) {
      if (created.isActivePublic) {
        await mongoDb.collection('tenants').updateMany({}, { $set: { isActivePublic: false } });
      }
      await mongoDb.collection('tenants').insertOne(created);
      await mongoDb.collection('job_posts').insertOne(defaultJob);
    } else {
      const s = getEphemeralStore();
      if (created.isActivePublic) s.tenants.forEach((t) => { t.isActivePublic = false; });
      s.tenants.push(created);
      s.jobPosts.push(defaultJob);
    }
    await runStandaloneAutoMirror(mongoDb, created.id);
    res.status(201).json({ tenant: sanitizeTenant(created) });
  });

  app.patch('/api/super-admin/tenants/:id', requireAuth, requireAdmin, requireSuperAdmin, async (req, res) => {
    const { mongoDb } = await getCtx();
    const id = Number(req.params.id);
    const parsed = superAdminTenantSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    if (!isSafeAssetOrHttpUrl(parsed.data.logoUrl)) return res.status(400).json({ error: 'Invalid logo URL.' });
    if (parsed.data.coverImageUrl && !isSafeAssetOrHttpUrl(parsed.data.coverImageUrl)) {
      return res.status(400).json({ error: 'Invalid cover image URL.' });
    }
    const { poweredByEnabled, poweredByText, ...tenantPatchData } = parsed.data;
    const patch: Record<string, any> = {
      ...tenantPatchData,
      idPrefix: parsed.data.idPrefix.toUpperCase(),
      faviconUrl: parsed.data.logoUrl,
    };
    if (parsed.data.adminPassword && parsed.data.adminPassword.length >= 4) {
      patch.adminPasswordHash = hashPassword(parsed.data.adminPassword);
    }
    delete patch.adminPassword;

    const existingList = await listTenants(mongoDb);
    const existingRow = existingList.find((t) => t.id === id);
    if (!existingRow) return res.status(404).json({ error: 'Organization not found.' });

    if (typeof poweredByEnabled === 'boolean' || typeof poweredByText === 'string') {
      const existingCf = getTenantCustomFields(existingRow);
      patch.customFieldsJson = JSON.stringify({
        ...existingCf,
        requireFatherName: Boolean(existingCf.requireFatherName ?? true),
        requireMotherName: Boolean(existingCf.requireMotherName ?? true),
        requireAddress: Boolean(existingCf.requireAddress ?? true),
        showExpectedSalary: Boolean(existingCf.showExpectedSalary ?? false),
        requireExperience: Boolean(existingCf.requireExperience ?? false),
        poweredByEnabled:
          typeof poweredByEnabled === 'boolean' ? poweredByEnabled : existingCf.poweredByEnabled !== false,
        poweredByText:
          typeof poweredByText === 'string' ? poweredByText.trim() : existingCf.poweredByText || '',
      });
    }

    if (mongoDb) {
      if (parsed.data.isActivePublic) {
        await mongoDb.collection('tenants').updateMany({}, { $set: { isActivePublic: false } });
      }
      await mongoDb.collection('tenants').updateOne({ id }, { $set: patch });
      const updated = await mongoDb.collection('tenants').findOne({ id });
      if (!updated) return res.status(404).json({ error: 'Organization not found.' });
      await runStandaloneAutoMirror(mongoDb, id);
      return res.json({ tenant: sanitizeTenant(updated) });
    }
    const s = getEphemeralStore();
    if (parsed.data.isActivePublic) s.tenants.forEach((t) => { t.isActivePublic = false; });
    const row = s.tenants.find((t) => t.id === id);
    if (!row) return res.status(404).json({ error: 'Organization not found.' });
    Object.assign(row, patch);
    await runStandaloneAutoMirror(mongoDb, id);
    res.json({ tenant: sanitizeTenant(row) });
  });

  app.patch('/api/super-admin/tenants/:id/subscription', requireAuth, requireAdmin, requireSuperAdmin, async (req, res) => {
    const { mongoDb } = await getCtx();
    const id = Number(req.params.id);
    const parsed = superAdminSubscriptionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    if (mongoDb) {
      await mongoDb.collection('tenants').updateOne({ id }, { $set: parsed.data });
      const updated = await mongoDb.collection('tenants').findOne({ id });
      await runStandaloneAutoMirror(mongoDb, id);
      return res.json({ tenant: sanitizeTenant(updated!) });
    }
    const t = getEphemeralStore().tenants.find((x) => x.id === id);
    if (!t) return res.status(404).json({ error: 'Organization not found.' });
    Object.assign(t, parsed.data);
    await runStandaloneAutoMirror(mongoDb, id);
    res.json({ tenant: sanitizeTenant(t) });
  });

  app.post('/api/super-admin/tenants/:id/activate', requireAuth, requireAdmin, requireSuperAdmin, async (req, res) => {
    try {
      const { mongoDb } = await getCtx();
      const id = Number(req.params.id);
      if (mongoDb) {
        await mongoDb.collection('tenants').updateMany({}, { $set: { isActivePublic: false } });
        await mongoDb.collection('tenants').updateOne({ id }, { $set: { isActivePublic: true } });
        const t = await mongoDb.collection('tenants').findOne({ id });
        if (!t) return res.status(404).json({ error: 'Organization not found.' });
        await runStandaloneAutoMirror(mongoDb, id);
        return res.json({ tenant: sanitizeTenant(t) });
      }
      const s = getEphemeralStore();
      s.tenants.forEach((t) => { t.isActivePublic = t.id === id; });
      const t = s.tenants.find((x) => x.id === id);
      if (!t) return res.status(404).json({ error: 'Organization not found.' });
      await runStandaloneAutoMirror(mongoDb, id);
      res.json({ tenant: sanitizeTenant(t) });
    } catch {
      res.status(500).json({ error: 'Failed to switch active portal.' });
    }
  });

  app.delete('/api/super-admin/tenants/:id', requireAuth, requireAdmin, requireSuperAdmin, async (req, res) => {
    const { mongoDb } = await getCtx();
    const id = Number(req.params.id);
    const all = await listTenants(mongoDb);
    if (all.length <= 1) return res.status(400).json({ error: 'At least one organization must remain.' });
    const target = all.find((t) => t.id === id);
    if (!target) return res.status(404).json({ error: 'Organization not found.' });

    if (mongoDb) {
      await mongoDb.collection('tenants').deleteOne({ id });
      if (target.isActivePublic) {
        const fallback = all.find((t) => t.id !== id);
        if (fallback) await mongoDb.collection('tenants').updateOne({ id: fallback.id }, { $set: { isActivePublic: true } });
      }
    } else {
      const s = getEphemeralStore();
      s.tenants = s.tenants.filter((t) => t.id !== id);
      if (target.isActivePublic && s.tenants[0]) s.tenants[0].isActivePublic = true;
      await persistEphemeralSnapshot();
    }
    res.json({ ok: true });
  });

  // Super Admin Circular CRUD (for any or all organizations)
  app.get('/api/super-admin/jobs', requireAuth, requireAdmin, requireSuperAdmin, async (_req, res) => {
    const { mongoDb } = await getCtx();
    const [allTenants, allJobs, allApps] = await Promise.all([
      listTenants(mongoDb),
      listJobs(mongoDb),
      listApplications(mongoDb),
    ]);
    const tenantMap = new Map(allTenants.map((t) => [t.id, t]));
    const jobs = allJobs.map((j) => {
      const t = tenantMap.get(j.tenantId);
      const applicantCount = allApps.filter(
        (a) => a.jobPostId === j.id && a.status !== 'draft'
      ).length;
      return {
        ...decorateJobWithStatus(j, t),
        tenantNameEn: t?.nameEn || 'Organization',
        tenantNameBn: t?.nameBn || 'প্রতিষ্ঠান',
        applicantCount,
      };
    });
    res.json({ jobs });
  });

  app.post('/api/super-admin/tenants/:id/jobs', requireAuth, requireAdmin, requireSuperAdmin, async (req, res) => {
    const { mongoDb } = await getCtx();
    const tenantId = Number(req.params.id);
    const parsed = jobPostSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const statusChoice: CircularStatus =
      parsed.data.circularStatus || (parsed.data.isActive === false ? 'paused' : 'active');
    const { circularStatus: _omitCs, ...jobFields } = parsed.data;
    const newId = await nextSequence(mongoDb, 'job_posts');
    const created = { id: newId, tenantId, ...jobFields, isActive: statusChoice === 'active' };
    if (mongoDb) {
      await mongoDb.collection('job_posts').insertOne(created);
    } else {
      getEphemeralStore().jobPosts.push(created);
    }
    await setTenantJobCircularStatus(mongoDb, tenantId, newId, statusChoice);
    await runStandaloneAutoMirror(mongoDb, tenantId);
    res.status(201).json({ job: { ...created, circularStatus: statusChoice } });
  });

  app.patch('/api/super-admin/jobs/:id', requireAuth, requireAdmin, requireSuperAdmin, async (req, res) => {
    const { mongoDb } = await getCtx();
    const id = Number(req.params.id);
    const parsed = jobPostUpdateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const allJobs = await listJobs(mongoDb);
    const existing = allJobs.find((j) => j.id === id);
    if (!existing) return res.status(404).json({ error: 'Circular not found.' });

    const { circularStatus, ...restPatch } = parsed.data;
    const nextPatch: Record<string, any> = { ...restPatch };
    let resolvedStatus: CircularStatus | undefined = circularStatus;
    if (circularStatus) {
      nextPatch.isActive = circularStatus === 'active';
    } else if (typeof parsed.data.isActive === 'boolean') {
      resolvedStatus = parsed.data.isActive ? 'active' : 'paused';
    }

    if (mongoDb) {
      await mongoDb.collection('job_posts').updateOne({ id }, { $set: nextPatch });
      if (resolvedStatus) await setTenantJobCircularStatus(mongoDb, existing.tenantId, id, resolvedStatus);
      const updated = await mongoDb.collection('job_posts').findOne({ id });
      const tenant = (await listTenants(mongoDb)).find((t) => t.id === existing.tenantId);
      await runStandaloneAutoMirror(mongoDb, existing.tenantId);
      return res.json({ job: decorateJobWithStatus(updated, tenant) });
    }
    Object.assign(existing, nextPatch);
    if (resolvedStatus) await setTenantJobCircularStatus(null, existing.tenantId, id, resolvedStatus);
    const tenant = getEphemeralStore().tenants.find((t) => t.id === existing.tenantId);
    await runStandaloneAutoMirror(null, existing.tenantId);
    res.json({ job: decorateJobWithStatus(existing, tenant) });
  });

  app.delete('/api/super-admin/jobs/:id', requireAuth, requireAdmin, requireSuperAdmin, async (req, res) => {
    const { mongoDb } = await getCtx();
    const id = Number(req.params.id);
    const force = String(req.query.force || '').toLowerCase() === 'true';
    const allJobs = await listJobs(mongoDb);
    const existing = allJobs.find((j) => j.id === id);
    if (!existing) return res.status(404).json({ error: 'Circular not found.' });
    const apps = await listApplications(mongoDb, existing.tenantId);
    const hasRefs = apps.some((a) => a.jobPostId === id);

    if (hasRefs && !force) {
      if (mongoDb) {
        await mongoDb.collection('job_posts').updateOne({ id }, { $set: { isActive: false } });
      } else {
        existing.isActive = false;
      }
      await setTenantJobCircularStatus(mongoDb, existing.tenantId, id, 'inactive');
      await runStandaloneAutoMirror(mongoDb, existing.tenantId);
      return res.json({ ok: true, archived: true });
    }

    if (mongoDb) {
      if (hasRefs) {
        await mongoDb.collection('applications').updateMany({ jobPostId: id }, { $set: { jobPostId: null } });
      }
      await mongoDb.collection('job_posts').deleteOne({ id });
    } else {
      const s = getEphemeralStore();
      if (hasRefs) {
        s.applications.forEach((a) => {
          if (a.jobPostId === id) a.jobPostId = null;
        });
      }
      s.jobPosts = s.jobPosts.filter((j) => j.id !== id);
    }
    await runStandaloneAutoMirror(mongoDb, existing.tenantId);
    res.json({ ok: true });
  });

  app.post('/api/super-admin/reset-demo', requireAuth, requireAdmin, requireSuperAdmin, async (_req, res) => {
    const { mongoDb } = await getCtx();
    const fresh = buildInitialSeedData();
    if (mongoDb) {
      await Promise.all([
        mongoDb.collection('tenants').deleteMany({}),
        mongoDb.collection('job_posts').deleteMany({}),
        mongoDb.collection('applications').deleteMany({}),
      ]);
      await mongoDb.collection('tenants').insertMany(fresh.tenants);
      await mongoDb.collection('job_posts').insertMany(fresh.jobPosts);
      await mongoDb.collection('applications').insertMany(fresh.applications);
      return res.json({ ok: true, tenants: fresh.tenants.map((t) => sanitizeTenant(t)) });
    }
    global._ephemeralStore = fresh;
    await persistEphemeralSnapshot();
    res.json({ ok: true, tenants: fresh.tenants.map((t) => sanitizeTenant(t)) });
  });

  // Super Admin MongoDB integration CRUD
  app.get('/api/super-admin/integrations/mongodb', requireAuth, requireAdmin, requireSuperAdmin, async (_req, res) => {
    const { mongoDb } = await getCtx();
    const row = await getStandaloneIntegrationRow(mongoDb, 'platform', null);
    res.json({ integration: buildStandaloneMongoStatus(row, 'platform', null, Boolean(mongoDb)) });
  });

  app.post('/api/super-admin/integrations/mongodb/test', requireAuth, requireAdmin, requireSuperAdmin, async (req, res) => {
    const { mongoDb } = await getCtx();
    const parsed = mongoConfigSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const row = await getStandaloneIntegrationRow(mongoDb, 'platform', null);
    const supplied = parsed.data.uri ? sanitizeMongoUriInput(parsed.data.uri) : '';
    const uri = supplied || tryDecryptDocumentPayload(row?.encryptedUri) || getEffectiveMongoUri();
    if (!uri) return res.status(400).json({ error: 'Enter your MongoDB Atlas URI first.' });
    const result = await testMongoConnection(uri, parsed.data.databaseName);
    if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
    res.json({ ok: true, latencyMs: result.latencyMs, collectionsCount: result.collectionsCount, maskedUri: maskMongoUri(uri) });
  });

  app.post('/api/super-admin/integrations/mongodb/save', requireAuth, requireAdmin, requireSuperAdmin, async (req, res) => {
    try {
      const { mongoDb } = await getCtx();
      const parsed = mongoConfigSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
      const row = await getStandaloneIntegrationRow(mongoDb, 'platform', null);
      const supplied = parsed.data.uri ? sanitizeMongoUriInput(parsed.data.uri) : '';
      const rawUri = supplied || tryDecryptDocumentPayload(row?.encryptedUri) || getEffectiveMongoUri();
      if (!rawUri) return res.status(400).json({ error: 'MongoDB Atlas connection URI is required.' });
      const uriCheck = validateMongoUri(rawUri);
      if (!uriCheck.ok) return res.status(400).json({ error: uriCheck.error });
      const uri = uriCheck.uri;
      const ping = await testMongoConnection(uri, parsed.data.databaseName);
      if (!ping.ok) return res.status(400).json({ error: ping.error });

      // Promote URI to active runtime database immediately so container serves live MongoDB without reset while active
      if (!getEnvMongoUri()) {
        global._runtimeUiMongoUri = uri;
        global._runtimeUiMongoDbName = parsed.data.databaseName;
      }

      const now = new Date().toISOString();
      let syncStats: any = null;
      if (parsed.data.syncNow) {
        const localMutated = Boolean(getEphemeralStore().userMutated);
        syncStats = await runStandaloneSyncToMongo({
          sourceMongoDb: mongoDb,
          uri,
          databaseName: parsed.data.databaseName,
          collectionPrefix: parsed.data.collectionPrefix,
          tenantId: null,
          preserveExistingIfTargetPopulated: !mongoDb && !localMutated,
        });
      }

      await savePersistedMongoConfigToBlobs({
        uri,
        maskedUri: maskMongoUri(uri),
        databaseName: parsed.data.databaseName,
        collectionPrefix: parsed.data.collectionPrefix,
        autoSync: parsed.data.autoSync,
        scope: 'platform',
        tenantId: null,
      });

      const savedDoc = {
        scope: 'platform',
        tenantId: null,
        encryptedUri: encryptDocumentPayload(uri),
        maskedUri: maskMongoUri(uri),
        databaseName: parsed.data.databaseName,
        collectionPrefix: parsed.data.collectionPrefix,
        autoSync: parsed.data.autoSync,
        status: 'connected',
        lastError: null,
        lastTestedAt: now,
        lastSyncedAt: syncStats ? now : row?.lastSyncedAt || null,
        lastSyncSummary: syncStats ? JSON.stringify(syncStats) : row?.lastSyncSummary || null,
        updatedAt: now,
      };
      const targetDb = await getMongoDb().catch(() => mongoDb);
      if (targetDb) {
        await targetDb.collection('mongo_integrations').updateOne({ scope: 'platform', tenantId: null }, { $set: savedDoc }, { upsert: true });
        await ensureMongoSeeded(targetDb);
        await persistMongoSnapshotToBlobs(targetDb);
      } else {
        const s = getEphemeralStore();
        s.mongoIntegrations = s.mongoIntegrations.filter((i) => !(i.scope === 'platform' && i.tenantId === null));
        s.mongoIntegrations.push(savedDoc);
        await persistEphemeralSnapshot();
      }
      res.json({ integration: buildStandaloneMongoStatus(savedDoc, 'platform', null, Boolean(targetDb)), latencyMs: ping.latencyMs, syncStats });
    } catch (error) {
      res.status(500).json({ error: formatMongoError(error) });
    }
  });

  app.post('/api/super-admin/integrations/mongodb/sync', requireAuth, requireAdmin, requireSuperAdmin, async (_req, res) => {
    try {
      const { mongoDb } = await getCtx();
      const row = await getStandaloneIntegrationRow(mongoDb, 'platform', null);
      const uri = tryDecryptDocumentPayload(row?.encryptedUri) || getEffectiveMongoUri();
      if (!uri) return res.status(400).json({ error: 'MongoDB is not connected yet. Configure URI first.' });
      const dbName = row?.databaseName || getMongoDbName();
      const syncStats = await runStandaloneSyncToMongo({
        sourceMongoDb: mongoDb,
        uri,
        databaseName: dbName,
        collectionPrefix: row?.collectionPrefix || '',
        tenantId: null,
      });
      await savePersistedMongoConfigToBlobs({
        uri,
        maskedUri: row?.maskedUri || maskMongoUri(uri),
        databaseName: dbName,
        collectionPrefix: row?.collectionPrefix || '',
        autoSync: row ? Boolean(row.autoSync) : true,
        scope: 'platform',
        tenantId: null,
      });
      const now = new Date().toISOString();
      const savedDoc = {
        scope: 'platform',
        tenantId: null,
        encryptedUri: row?.encryptedUri || encryptDocumentPayload(uri),
        maskedUri: row?.maskedUri || maskMongoUri(uri),
        databaseName: dbName,
        collectionPrefix: row?.collectionPrefix || '',
        autoSync: row ? Boolean(row.autoSync) : true,
        status: 'connected',
        lastError: null,
        lastTestedAt: row?.lastTestedAt || now,
        lastSyncedAt: now,
        lastSyncSummary: JSON.stringify(syncStats),
        updatedAt: now,
      };
      if (mongoDb) {
        await mongoDb.collection('mongo_integrations').updateOne(
          { scope: 'platform', tenantId: null },
          { $set: savedDoc },
          { upsert: true }
        );
      } else {
        const s = getEphemeralStore();
        s.mongoIntegrations = s.mongoIntegrations.filter((i) => !(i.scope === 'platform' && i.tenantId === null));
        s.mongoIntegrations.push(savedDoc);
        await persistEphemeralSnapshot();
      }
      res.json({ syncStats, integration: buildStandaloneMongoStatus(savedDoc, 'platform', null, Boolean(mongoDb)) });
    } catch (error) {
      res.status(500).json({ error: formatMongoError(error) });
    }
  });

  app.delete('/api/super-admin/integrations/mongodb', requireAuth, requireAdmin, requireSuperAdmin, async (_req, res) => {
    const { mongoDb } = await getCtx();
    global._runtimeUiMongoUri = undefined;
    global._runtimeUiMongoDbName = undefined;
    global._standaloneMongoUri = undefined;
    global._standaloneMongoClient = undefined;
    await clearPersistedMongoConfigFromBlobs();
    if (mongoDb) {
      await mongoDb.collection('mongo_integrations').deleteMany({ scope: 'platform', tenantId: null });
    } else {
      const s = getEphemeralStore();
      s.mongoIntegrations = s.mongoIntegrations.filter((i) => !(i.scope === 'platform' && i.tenantId === null));
      await persistEphemeralSnapshot();
    }
    res.json({ integration: buildStandaloneMongoStatus(null, 'platform', null, Boolean(getEnvMongoUri())) });
  });

  // Client Admin Profile & Core Routes
  app.get('/api/admin/me', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const { mongoDb } = await getCtx();
      const allTenants = await listTenants(mongoDb);
      const scopedTenant = req.adminUser?.tenantId
        ? allTenants.find((t) => t.id === req.adminUser!.tenantId) || null
        : allTenants.find((t) => t.isActivePublic) || allTenants[0] || null;
      res.json({
        user: req.adminUser,
        tenant: scopedTenant ? sanitizeTenant(scopedTenant) : null,
        tenants:
          req.adminUser?.role === 'super_admin'
            ? allTenants.map((t) => sanitizeTenant(t))
            : scopedTenant
            ? [sanitizeTenant(scopedTenant)]
            : [],
      });
    } catch {
      res.status(500).json({ error: 'Failed to load admin profile.' });
    }
  });

  app.get('/api/admin/tenants', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const { mongoDb } = await getCtx();
    const all = await listTenants(mongoDb);
    const list = req.adminUser?.tenantId ? all.filter((t) => t.id === req.adminUser!.tenantId) : all;
    res.json({ tenants: list.map((t) => sanitizeTenant(t)) });
  });

  app.get('/api/admin/dashboard', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const { mongoDb } = await getCtx();
      const tenantId = req.adminUser?.tenantId || Number(req.query.tenantId) || 1;
      const allTenants = await listTenants(mongoDb);
      const tenantFeeMap = new Map(allTenants.map((t) => [t.id, t.feeAmount]));
      const [allApps, scopedJobs] = await Promise.all([
        listApplications(mongoDb, tenantId),
        listJobs(mongoDb, tenantId),
      ]);

      const verified = allApps.filter((a) => a.status === 'verified').length;
      const pendingPayments = allApps.filter(
        (a) => a.paymentStatus === 'verifying' || a.status === 'payment_verifying'
      ).length;
      const submittedPending = allApps.filter((a) => a.status === 'submitted_pending').length;
      const rejected = allApps.filter((a) => a.status === 'rejected').length;

      const trxCounts = new Map<string, number>();
      for (const a of allApps) {
        if (a.trxId && a.status !== 'rejected') {
          const k = String(a.trxId).trim().toUpperCase();
          trxCounts.set(k, (trxCounts.get(k) || 0) + 1);
        }
      }
      const duplicateTrxIds = Array.from(trxCounts.entries())
        .filter(([, cnt]) => cnt > 1)
        .map(([trx]) => trx);

      let totalRevenueBdt = 0;
      let verifiedRevenueBdt = 0;
      const gatewayStats = new Map<string, { method: string; count: number; revenueBdt: number }>();
      for (const a of allApps) {
        if (!a.paymentMethod || a.paymentStatus === 'unpaid' || a.paymentStatus === 'rejected') continue;
        const fee = tenantFeeMap.get(a.tenantId) ?? 500;
        totalRevenueBdt += fee;
        if (a.paymentStatus === 'approved' || a.status === 'verified') verifiedRevenueBdt += fee;
        const key = String(a.paymentMethod).trim();
        const prev = gatewayStats.get(key) || { method: key, count: 0, revenueBdt: 0 };
        prev.count += 1;
        prev.revenueBdt += fee;
        gatewayStats.set(key, prev);
      }

      const eduBuckets = new Map<string, number>();
      for (const a of allApps) {
        if (!a.educationJson) continue;
        try {
          const list = JSON.parse(a.educationJson) as Array<{ degree?: string }>;
          const top = (list[0]?.degree || '').toLowerCase();
          const label = /(mba|msc|m\.sc|mss|ma|master)/i.test(top)
            ? 'Masters / MBA'
            : /(bsc|b\.sc|eng|cse|eee)/i.test(top)
            ? 'B.Sc / Engineering'
            : /(bba|bss|ba|b\.com|hon|bachelor)/i.test(top)
            ? 'BBA / Honours / Bachelor'
            : 'Other / Diploma';
          eduBuckets.set(label, (eduBuckets.get(label) || 0) + 1);
        } catch {}
      }

      const districtMap = new Map<string, number>();
      for (const a of allApps) {
        const d = (a.district || 'Unspecified').trim();
        districtMap.set(d, (districtMap.get(d) || 0) + 1);
      }

      const dailyMap = new Map<string, number>();
      for (let i = 6; i >= 0; i--) {
        dailyMap.set(new Date(Date.now() - i * 86400000).toISOString().slice(0, 10), 0);
      }
      for (const a of allApps) {
        if (a.createdAt) {
          const key = new Date(a.createdAt).toISOString().slice(0, 10);
          if (dailyMap.has(key)) dailyMap.set(key, (dailyMap.get(key) || 0) + 1);
        }
      }

      res.json({
        metrics: {
          total: allApps.length,
          pendingPayments,
          submittedPending,
          verified,
          rejected,
          duplicateTrxCount: duplicateTrxIds.length,
          totalRevenueBdt,
          verifiedRevenueBdt,
        },
        gatewayBreakdown: Array.from(gatewayStats.values()).sort((a, b) => b.revenueBdt - a.revenueBdt),
        educationBreakdown: Array.from(eduBuckets.entries())
          .map(([label, count]) => ({ label, count }))
          .sort((a, b) => b.count - a.count),
        districtBreakdown: Array.from(districtMap.entries())
          .map(([district, count]) => ({ district, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 8),
        positionBreakdown: scopedJobs.map((j) => {
          const jobApps = allApps.filter((a) => a.jobPostId === j.id);
          return {
            jobId: j.id,
            code: j.code,
            titleBn: j.titleBn,
            titleEn: j.titleEn,
            vacancies: j.vacancies,
            isActive: j.isActive,
            applicantCount: jobApps.length,
            verifiedCount: jobApps.filter((a) => a.status === 'verified').length,
          };
        }),
        duplicateTrxIds,
        funnel: [1, 2, 3, 4, 5, 6].map((step) => ({
          step,
          count: allApps.filter((a) => (a.maxStepReached || 0) >= step).length,
        })),
        daily: Array.from(dailyMap.entries()).map(([date, count]) => ({ date, count })),
      });
    } catch {
      res.status(500).json({ error: 'Failed to load dashboard metrics.' });
    }
  });

  app.get('/api/admin/applications', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const { mongoDb } = await getCtx();
      const tenantId = req.adminUser?.tenantId || (req.query.tenantId ? Number(req.query.tenantId) : undefined);
      const status = String(req.query.status || 'all');
      const jobFilter = req.query.jobPostId ? Number(req.query.jobPostId) : null;
      const districtFilter = String(req.query.district || '').trim();
      const gatewayFilter = String(req.query.paymentMethod || '').trim();
      const duplicatesOnly = req.query.duplicatesOnly === 'true';
      const q = String(req.query.q || '').trim().toLowerCase();

      const [rawApps, allTenants, allJobs] = await Promise.all([
        listApplications(mongoDb, tenantId),
        listTenants(mongoDb),
        listJobs(mongoDb, tenantId),
      ]);
      const tenantMap = new Map(allTenants.map((t) => [t.id, t]));
      const jobMap = new Map(allJobs.map((j) => [j.id, j]));

      const trxCounts = new Map<string, number>();
      for (const r of rawApps) {
        if (r.trxId && r.status !== 'rejected') {
          const k = String(r.trxId).trim().toUpperCase();
          trxCounts.set(k, (trxCounts.get(k) || 0) + 1);
        }
      }

      const availableDistricts = Array.from(new Set(rawApps.map((a) => (a.district || '').trim()).filter(Boolean))).sort();
      const availableGateways = Array.from(new Set(rawApps.map((a) => (a.paymentMethod || '').trim()).filter(Boolean))).sort();

      const enriched = rawApps
        .map(({ _id: _, ...r }) => {
          const t = tenantMap.get(r.tenantId);
          const j = r.jobPostId ? jobMap.get(r.jobPostId) : null;
          const trxKey = r.trxId ? String(r.trxId).trim().toUpperCase() : '';
          const parsedMeta = parseDocumentsJson(r.documentsJson);
          return {
            ...r,
            waitingReason:
              (typeof r.waitingReason === 'string' && r.waitingReason) || parsedMeta.waitingReason || null,
            waitingDuration:
              (typeof r.waitingDuration === 'string' && r.waitingDuration) || parsedMeta.waitingDuration || null,
            tenantNameBn: t?.nameBn || '',
            tenantNameEn: t?.nameEn || '',
            jobTitleBn: j?.titleBn || '',
            jobTitleEn: j?.titleEn || '',
            isDuplicateTrx: Boolean(trxKey && (trxCounts.get(trxKey) || 0) > 1),
          };
        })
        .filter((r) => (status === 'all' ? true : r.status === status))
        .filter((r) => (jobFilter ? r.jobPostId === jobFilter : true))
        .filter((r) => (districtFilter ? (r.district || '').toLowerCase() === districtFilter.toLowerCase() : true))
        .filter((r) => (gatewayFilter ? (r.paymentMethod || '').toLowerCase() === gatewayFilter.toLowerCase() : true))
        .filter((r) => (duplicatesOnly ? r.isDuplicateTrx : true))
        .filter((r) =>
          !q
            ? true
            : String(r.applicationCode || '').toLowerCase().includes(q) ||
              String(r.fullName || '').toLowerCase().includes(q) ||
              String(r.mobile || '').toLowerCase().includes(q) ||
              String(r.trxId || '').toLowerCase().includes(q) ||
              String(r.nid || '').toLowerCase().includes(q) ||
              String(r.district || '').toLowerCase().includes(q)
        );

      res.json({ applications: enriched, availableDistricts, availableGateways });
    } catch {
      res.status(500).json({ error: 'Failed to load applications.' });
    }
  });

  app.post('/api/admin/applications/bulk', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const { mongoDb } = await getCtx();
    const parsed = bulkApplicationUpdateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const patch: Record<string, any> = { updatedAt: new Date().toISOString() };
    if (parsed.data.status) patch.status = parsed.data.status;
    if (parsed.data.paymentStatus) patch.paymentStatus = parsed.data.paymentStatus;
    if (parsed.data.examSeatPlan) patch.examSeatPlan = parsed.data.examSeatPlan;
    if (parsed.data.adminNotes) patch.adminNotes = parsed.data.adminNotes;
    if (typeof parsed.data.waitingReason === 'string') {
      patch.waitingReason = parsed.data.waitingReason.trim().slice(0, 500) || null;
    }
    if (typeof parsed.data.waitingDuration === 'string') {
      patch.waitingDuration = parsed.data.waitingDuration.trim().slice(0, 120) || null;
    }
    const hasMetaPatch =
      typeof parsed.data.waitingReason === 'string' || typeof parsed.data.waitingDuration === 'string';
    if (mongoDb) {
      if (hasMetaPatch) {
        const matched = await mongoDb.collection('applications').find({ id: { $in: parsed.data.ids } }).toArray();
        for (const item of matched) {
          const meta = parseDocumentsJson(item.documentsJson);
          const nextReason =
            typeof parsed.data.waitingReason === 'string'
              ? parsed.data.waitingReason.trim().slice(0, 500)
              : meta.waitingReason;
          const nextDuration =
            typeof parsed.data.waitingDuration === 'string'
              ? parsed.data.waitingDuration.trim().slice(0, 120)
              : meta.waitingDuration;
          await mongoDb.collection('applications').updateOne(
            { id: item.id },
            {
              $set: {
                ...patch,
                waitingReason: nextReason || null,
                waitingDuration: nextDuration || null,
                documentsJson: serializeDocumentsJson(meta.summaries, meta.skills, {
                  waitingReason: nextReason,
                  waitingDuration: nextDuration,
                }),
              },
            }
          );
        }
        void runStandaloneAutoMirror(mongoDb, null, { skipBlobSnapshotWhenMongoActive: true });
        return res.json({ updatedCount: matched.length });
      }
      const r = await mongoDb.collection('applications').updateMany({ id: { $in: parsed.data.ids } }, { $set: patch });
      void runStandaloneAutoMirror(mongoDb, null, { skipBlobSnapshotWhenMongoActive: true });
      return res.json({ updatedCount: r.modifiedCount });
    }
    let count = 0;
    for (const a of getEphemeralStore().applications) {
      if (parsed.data.ids.includes(a.id)) {
        Object.assign(a, patch);
        if (hasMetaPatch) {
          const meta = parseDocumentsJson(a.documentsJson);
          const nextReason =
            typeof parsed.data.waitingReason === 'string'
              ? parsed.data.waitingReason.trim().slice(0, 500)
              : meta.waitingReason;
          const nextDuration =
            typeof parsed.data.waitingDuration === 'string'
              ? parsed.data.waitingDuration.trim().slice(0, 120)
              : meta.waitingDuration;
          a.waitingReason = nextReason || null;
          a.waitingDuration = nextDuration || null;
          a.documentsJson = serializeDocumentsJson(meta.summaries, meta.skills, {
            waitingReason: nextReason,
            waitingDuration: nextDuration,
          });
        }
        count++;
      }
    }
    await runStandaloneAutoMirror(mongoDb);
    res.json({ updatedCount: count });
  });

  app.get('/api/admin/applications/export/csv', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const { mongoDb } = await getCtx();
    const tenantId = req.adminUser?.tenantId || Number(req.query.tenantId) || 1;
    const rows = await listApplications(mongoDb, tenantId);
    const header = 'Application ID,Full Name,District,Mobile,Email,Payment Gateway,TrxID,Status';
    const lines = rows.map((r) =>
      [r.applicationCode, r.fullName, r.district, r.mobile, r.email, r.paymentMethod, r.trxId, r.status]
        .map(sanitizeCsvCell)
        .join(',')
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="applications.csv"');
    res.send('\uFEFF' + [header, ...lines].join('\n'));
  });

  app.get('/api/admin/applications/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const { mongoDb } = await getCtx();
    const id = Number(req.params.id);
    const appRow = mongoDb
      ? await mongoDb.collection('applications').findOne({ id })
      : getEphemeralStore().applications.find((a) => a.id === id);
    if (!appRow) return res.status(404).json({ error: 'Application not found.' });
    if (req.adminUser?.tenantId && appRow.tenantId !== req.adminUser.tenantId) {
      return res.status(403).json({ error: 'Forbidden for this organization.' });
    }
    const [docs, allTenants, orgJobs] = await Promise.all([
      mongoDb
        ? mongoDb.collection('application_documents').find({ applicationId: id }).toArray()
        : Promise.resolve(getEphemeralStore().documents.filter((d) => d.applicationId === id)),
      listTenants(mongoDb),
      listJobs(mongoDb, appRow.tenantId),
    ]);
    const tenantRow = allTenants.find((t) => t.id === appRow.tenantId);
    const jobRow = appRow.jobPostId ? orgJobs.find((j) => j.id === appRow.jobPostId) : null;
    const decryptedDocs = docs.map((d) => {
      let dataUri = '';
      try {
        dataUri = `data:${d.mimeType};base64,${decryptDocumentPayload(d.encryptedData)}`;
      } catch {
        dataUri = '';
      }
      return { id: d.id, docType: d.docType, fileName: d.fileName, mimeType: d.mimeType, fileSize: d.fileSize, dataUri };
    });
    const { _id: _, ...clean } = appRow;
    const parsedMeta = parseDocumentsJson(appRow.documentsJson);
    res.json({
      application: {
        ...clean,
        waitingReason:
          (typeof clean.waitingReason === 'string' && clean.waitingReason) || parsedMeta.waitingReason || null,
        waitingDuration:
          (typeof clean.waitingDuration === 'string' && clean.waitingDuration) ||
          parsedMeta.waitingDuration ||
          null,
        tenantNameEn: tenantRow?.nameEn || '',
        tenantNameBn: tenantRow?.nameBn || '',
        jobTitleEn: jobRow?.titleEn || '',
        jobTitleBn: jobRow?.titleBn || '',
        jobCode: jobRow?.code || '',
      },
      documents: decryptedDocs,
    });
  });

  app.patch('/api/admin/applications/:id/status', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const { mongoDb } = await getCtx();
    const id = Number(req.params.id);
    const { status: rawStatus, paymentStatus, adminNotes, examSeatPlan, waitingReason, waitingDuration } =
      req.body || {};
    const status = rawStatus === 'waiting' ? 'submitted_pending' : rawStatus;

    const validStatuses = ['draft', 'payment_verifying', 'submitted_pending', 'verified', 'rejected'];
    const validPayStatuses = ['unpaid', 'verifying', 'approved', 'rejected'];
    if (status && !validStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid status value.' });
    }
    if (paymentStatus && !validPayStatuses.includes(paymentStatus)) {
      return res.status(400).json({ error: 'Invalid payment status value.' });
    }

    const existing = mongoDb
      ? await mongoDb.collection('applications').findOne({ id })
      : getEphemeralStore().applications.find((a) => a.id === id);
    if (!existing) return res.status(404).json({ error: 'Application not found.' });
    if (req.adminUser?.tenantId && existing.tenantId !== req.adminUser.tenantId) {
      return res.status(403).json({ error: 'Forbidden for this organization.' });
    }

    const existingMeta = parseDocumentsJson(existing.documentsJson);
    const nextWaitingReason =
      typeof waitingReason === 'string'
        ? waitingReason.trim().slice(0, 500)
        : (typeof existing.waitingReason === 'string' ? existing.waitingReason : existingMeta.waitingReason);
    const nextWaitingDuration =
      typeof waitingDuration === 'string'
        ? waitingDuration.trim().slice(0, 120)
        : (typeof existing.waitingDuration === 'string'
            ? existing.waitingDuration
            : existingMeta.waitingDuration);

    const nowIso = new Date().toISOString();
    const patch: Record<string, any> = {
      ...(status ? { status } : {}),
      ...(paymentStatus ? { paymentStatus } : {}),
      ...(paymentStatus === 'approved' ? { paymentVerifiedAt: nowIso } : {}),
      ...(typeof adminNotes === 'string' ? { adminNotes: adminNotes.slice(0, 600) } : {}),
      ...(typeof examSeatPlan === 'string'
        ? { examSeatPlan: examSeatPlan.trim().slice(0, 400) || null }
        : {}),
      waitingReason: nextWaitingReason || null,
      waitingDuration: nextWaitingDuration || null,
      documentsJson: serializeDocumentsJson(existingMeta.summaries, existingMeta.skills, {
        waitingReason: nextWaitingReason,
        waitingDuration: nextWaitingDuration,
      }),
      updatedAt: nowIso,
    };
    if (mongoDb) {
      await mongoDb.collection('applications').updateOne({ id }, { $set: patch });
      const { _id: _, ...clean } = { ...existing, ...patch };
      void runStandaloneAutoMirror(mongoDb, existing.tenantId, {
        skipBlobSnapshotWhenMongoActive: true,
      });
      return res.json({ application: clean });
    }
    Object.assign(existing, patch);
    await runStandaloneAutoMirror(mongoDb, existing.tenantId);
    res.json({ application: existing });
  });

  const updateTenantSettingsHandler = async (req: AuthRequest, res: any) => {
    const { mongoDb } = await getCtx();
    const id = Number(req.params.id);
    if (req.adminUser?.tenantId && id !== req.adminUser.tenantId) return res.status(403).json({ error: 'Forbidden.' });
    const parsed = tenantSettingsSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    if (!isSafeAssetOrHttpUrl(parsed.data.logoUrl)) return res.status(400).json({ error: 'Invalid logo URL.' });
    if (parsed.data.coverImageUrl && !isSafeAssetOrHttpUrl(parsed.data.coverImageUrl)) {
      return res.status(400).json({ error: 'Invalid cover image URL.' });
    }

    const existingTenant = (await listTenants(mongoDb)).find((x) => x.id === id);
    const prevCf = getTenantCustomFields(existingTenant);
    const mergedCf = {
      ...prevCf,
      ...parsed.data.customFields,
      jobStatuses: parsed.data.customFields.jobStatuses || prevCf.jobStatuses || {},
    };

    const patch: Record<string, any> = {
      nameBn: parsed.data.nameBn,
      nameEn: parsed.data.nameEn,
      taglineBn: parsed.data.taglineBn,
      taglineEn: parsed.data.taglineEn,
      logoUrl: parsed.data.logoUrl,
      faviconUrl: parsed.data.logoUrl,
      primaryColor: parsed.data.primaryColor,
      navyColor: parsed.data.navyColor,
      idPrefix: parsed.data.idPrefix.toUpperCase(),
      feeAmount: parsed.data.feeAmount,
      deadlineDays: parsed.data.deadlineDays,
      contactWindowBn: parsed.data.contactWindowBn,
      contactWindowEn: parsed.data.contactWindowEn,
      paymentConfigJson: JSON.stringify(parsed.data.paymentConfig),
      customFieldsJson: JSON.stringify(mergedCf),
    };
    if (parsed.data.coverImageUrl) patch.coverImageUrl = parsed.data.coverImageUrl;
    if (parsed.data.helplinePhone) patch.helplinePhone = parsed.data.helplinePhone;
    if (parsed.data.helplineEmail) patch.helplineEmail = parsed.data.helplineEmail;
    if (parsed.data.address) patch.address = parsed.data.address;

    if (mongoDb) {
      await mongoDb.collection('tenants').updateOne({ id }, { $set: patch });
      const updated = await mongoDb.collection('tenants').findOne({ id });
      await runStandaloneAutoMirror(mongoDb, id);
      return res.json({ tenant: sanitizeTenant(updated!) });
    }
    const t = getEphemeralStore().tenants.find((x) => x.id === id);
    if (!t) return res.status(404).json({ error: 'Tenant not found.' });
    Object.assign(t, patch);
    await runStandaloneAutoMirror(mongoDb, id);
    res.json({ tenant: sanitizeTenant(t) });
  };
  app.patch('/api/admin/tenants/:id', requireAuth, requireAdmin, updateTenantSettingsHandler);
  app.patch('/api/admin/tenants/:id/settings', requireAuth, requireAdmin, updateTenantSettingsHandler);

  app.get('/api/admin/tenants/:id/jobs', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const { mongoDb } = await getCtx();
    const id = Number(req.params.id);
    if (req.adminUser?.tenantId && id !== req.adminUser.tenantId) return res.status(403).json({ error: 'Forbidden.' });
    const [jobs, allTenants] = await Promise.all([listJobs(mongoDb, id), listTenants(mongoDb)]);
    const tenant = allTenants.find((t) => t.id === id);
    res.json({ jobs: jobs.map((j) => decorateJobWithStatus(j, tenant)) });
  });

  app.post('/api/admin/tenants/:id/jobs', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const { mongoDb } = await getCtx();
    const id = Number(req.params.id);
    if (req.adminUser?.tenantId && id !== req.adminUser.tenantId) return res.status(403).json({ error: 'Forbidden.' });
    const parsed = jobPostSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const statusChoice: CircularStatus =
      parsed.data.circularStatus || (parsed.data.isActive === false ? 'paused' : 'active');
    const { circularStatus: _omitCs, ...jobFields } = parsed.data;
    const newId = await nextSequence(mongoDb, 'job_posts');
    const created = { id: newId, tenantId: id, ...jobFields, isActive: statusChoice === 'active' };
    if (mongoDb) {
      await mongoDb.collection('job_posts').insertOne(created);
    } else {
      getEphemeralStore().jobPosts.push(created);
    }
    await setTenantJobCircularStatus(mongoDb, id, newId, statusChoice);
    await runStandaloneAutoMirror(mongoDb, id);
    res.status(201).json({ job: { ...created, circularStatus: statusChoice } });
  });

  app.patch('/api/admin/jobs/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const { mongoDb } = await getCtx();
    const id = Number(req.params.id);
    const parsed = jobPostUpdateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const allJobs = await listJobs(mongoDb);
    const existing = allJobs.find((j) => j.id === id);
    if (!existing) return res.status(404).json({ error: 'Job not found.' });
    if (req.adminUser?.tenantId && existing.tenantId !== req.adminUser.tenantId) {
      return res.status(403).json({ error: 'Forbidden.' });
    }

    const { circularStatus, ...restPatch } = parsed.data;
    const nextPatch: Record<string, any> = { ...restPatch };
    let resolvedStatus: CircularStatus | undefined = circularStatus;
    if (circularStatus) {
      nextPatch.isActive = circularStatus === 'active';
    } else if (typeof parsed.data.isActive === 'boolean') {
      resolvedStatus = parsed.data.isActive ? 'active' : 'paused';
    }

    if (mongoDb) {
      await mongoDb.collection('job_posts').updateOne({ id }, { $set: nextPatch });
      if (resolvedStatus) await setTenantJobCircularStatus(mongoDb, existing.tenantId, id, resolvedStatus);
      const updated = await mongoDb.collection('job_posts').findOne({ id });
      const tenant = (await listTenants(mongoDb)).find((t) => t.id === existing.tenantId);
      await runStandaloneAutoMirror(mongoDb, existing.tenantId);
      return res.json({ job: decorateJobWithStatus(updated, tenant) });
    }
    Object.assign(existing, nextPatch);
    if (resolvedStatus) await setTenantJobCircularStatus(null, existing.tenantId, id, resolvedStatus);
    const tenant = getEphemeralStore().tenants.find((t) => t.id === existing.tenantId);
    await runStandaloneAutoMirror(null, existing.tenantId);
    res.json({ job: decorateJobWithStatus(existing, tenant) });
  });

  app.delete('/api/admin/jobs/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const { mongoDb } = await getCtx();
    const id = Number(req.params.id);
    const force = String(req.query.force || '').toLowerCase() === 'true';
    const allJobs = await listJobs(mongoDb);
    const existing = allJobs.find((j) => j.id === id);
    if (!existing) return res.status(404).json({ error: 'Job not found.' });
    if (req.adminUser?.tenantId && existing.tenantId !== req.adminUser.tenantId) {
      return res.status(403).json({ error: 'Forbidden.' });
    }
    const apps = await listApplications(mongoDb, existing.tenantId);
    const hasRefs = apps.some((a) => a.jobPostId === id);

    if (hasRefs && !force) {
      if (mongoDb) {
        await mongoDb.collection('job_posts').updateOne({ id }, { $set: { isActive: false } });
      } else {
        existing.isActive = false;
      }
      await setTenantJobCircularStatus(mongoDb, existing.tenantId, id, 'inactive');
      await runStandaloneAutoMirror(mongoDb, existing.tenantId);
      return res.json({ ok: true, archived: true });
    }

    if (mongoDb) {
      if (hasRefs) {
        await mongoDb.collection('applications').updateMany({ jobPostId: id }, { $set: { jobPostId: null } });
      }
      await mongoDb.collection('job_posts').deleteOne({ id });
    } else {
      const s = getEphemeralStore();
      if (hasRefs) {
        s.applications.forEach((a) => {
          if (a.jobPostId === id) a.jobPostId = null;
        });
      }
      s.jobPosts = s.jobPosts.filter((j) => j.id !== id);
    }
    await runStandaloneAutoMirror(mongoDb, existing.tenantId);
    res.json({ ok: true });
  });

  // Client Admin MongoDB integration CRUD
  app.get('/api/admin/integrations/mongodb', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const tenantId = resolveScopedTenantIdForMongo(req);
    if (!tenantId) return res.status(403).json({ error: 'Organization scope required.' });
    const { mongoDb } = await getCtx();
    const row = await getStandaloneIntegrationRow(mongoDb, 'tenant', tenantId);
    res.json({ integration: buildStandaloneMongoStatus(row, 'tenant', tenantId, Boolean(mongoDb)) });
  });

  app.post('/api/admin/integrations/mongodb/test', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const tenantId = resolveScopedTenantIdForMongo(req);
    if (!tenantId) return res.status(403).json({ error: 'Organization scope required or forbidden.' });
    const { mongoDb } = await getCtx();
    const parsed = mongoConfigSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const row = await getStandaloneIntegrationRow(mongoDb, 'tenant', tenantId);
    const supplied = parsed.data.uri ? sanitizeMongoUriInput(parsed.data.uri) : '';
    const uri = supplied || tryDecryptDocumentPayload(row?.encryptedUri) || getEffectiveMongoUri();
    if (!uri) return res.status(400).json({ error: 'Enter your MongoDB Atlas URI first.' });
    const result = await testMongoConnection(uri, parsed.data.databaseName);
    if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
    res.json({ ok: true, latencyMs: result.latencyMs, collectionsCount: result.collectionsCount, maskedUri: maskMongoUri(uri) });
  });

  app.post('/api/admin/integrations/mongodb/save', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const tenantId = resolveScopedTenantIdForMongo(req);
      if (!tenantId) return res.status(403).json({ error: 'Organization scope required or forbidden.' });
      const { mongoDb } = await getCtx();
      const parsed = mongoConfigSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
      const row = await getStandaloneIntegrationRow(mongoDb, 'tenant', tenantId);
      const supplied = parsed.data.uri ? sanitizeMongoUriInput(parsed.data.uri) : '';
      const rawUri = supplied || tryDecryptDocumentPayload(row?.encryptedUri) || getEffectiveMongoUri();
      if (!rawUri) return res.status(400).json({ error: 'MongoDB Atlas connection URI is required.' });
      const uriCheck = validateMongoUri(rawUri);
      if (!uriCheck.ok) return res.status(400).json({ error: uriCheck.error });
      const uri = uriCheck.uri;
      const ping = await testMongoConnection(uri, parsed.data.databaseName);
      if (!ping.ok) return res.status(400).json({ error: ping.error });

      if (!getEnvMongoUri()) {
        global._runtimeUiMongoUri = uri;
        global._runtimeUiMongoDbName = parsed.data.databaseName;
      }

      const now = new Date().toISOString();
      let syncStats: any = null;
      if (parsed.data.syncNow) {
        const localMutated = Boolean(getEphemeralStore().userMutated);
        syncStats = await runStandaloneSyncToMongo({
          sourceMongoDb: mongoDb,
          uri,
          databaseName: parsed.data.databaseName,
          collectionPrefix: parsed.data.collectionPrefix,
          tenantId,
          preserveExistingIfTargetPopulated: !mongoDb && !localMutated,
        });
      }

      await savePersistedMongoConfigToBlobs({
        uri,
        maskedUri: maskMongoUri(uri),
        databaseName: parsed.data.databaseName,
        collectionPrefix: parsed.data.collectionPrefix,
        autoSync: parsed.data.autoSync,
        scope: 'tenant',
        tenantId,
      });

      const savedDoc = {
        scope: 'tenant',
        tenantId,
        encryptedUri: encryptDocumentPayload(uri),
        maskedUri: maskMongoUri(uri),
        databaseName: parsed.data.databaseName,
        collectionPrefix: parsed.data.collectionPrefix,
        autoSync: parsed.data.autoSync,
        status: 'connected',
        lastError: null,
        lastTestedAt: now,
        lastSyncedAt: syncStats ? now : row?.lastSyncedAt || null,
        lastSyncSummary: syncStats ? JSON.stringify(syncStats) : row?.lastSyncSummary || null,
        updatedAt: now,
      };
      const targetDb = await getMongoDb().catch(() => mongoDb);
      if (targetDb) {
        await targetDb.collection('mongo_integrations').updateOne({ scope: 'tenant', tenantId }, { $set: savedDoc }, { upsert: true });
        await ensureMongoSeeded(targetDb);
        await persistMongoSnapshotToBlobs(targetDb);
      } else {
        const s = getEphemeralStore();
        s.mongoIntegrations = s.mongoIntegrations.filter((i) => !(i.scope === 'tenant' && i.tenantId === tenantId));
        s.mongoIntegrations.push(savedDoc);
        await persistEphemeralSnapshot();
      }
      res.json({ integration: buildStandaloneMongoStatus(savedDoc, 'tenant', tenantId, Boolean(targetDb)), latencyMs: ping.latencyMs, syncStats });
    } catch (error) {
      res.status(500).json({ error: formatMongoError(error) });
    }
  });

  app.post('/api/admin/integrations/mongodb/sync', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const tenantId = resolveScopedTenantIdForMongo(req);
      if (!tenantId) return res.status(403).json({ error: 'Organization scope required or forbidden.' });
      const { mongoDb } = await getCtx();
      const row = await getStandaloneIntegrationRow(mongoDb, 'tenant', tenantId);
      const uri = tryDecryptDocumentPayload(row?.encryptedUri) || getEffectiveMongoUri();
      if (!uri) return res.status(400).json({ error: 'Organization MongoDB is not configured yet.' });
      const dbName = row?.databaseName || getMongoDbName();
      const syncStats = await runStandaloneSyncToMongo({
        sourceMongoDb: mongoDb,
        uri,
        databaseName: dbName,
        collectionPrefix: row?.collectionPrefix || '',
        tenantId,
      });
      await savePersistedMongoConfigToBlobs({
        uri,
        maskedUri: row?.maskedUri || maskMongoUri(uri),
        databaseName: dbName,
        collectionPrefix: row?.collectionPrefix || '',
        autoSync: row ? Boolean(row.autoSync) : true,
        scope: 'tenant',
        tenantId,
      });
      const now = new Date().toISOString();
      const savedDoc = {
        scope: 'tenant',
        tenantId,
        encryptedUri: row?.encryptedUri || encryptDocumentPayload(uri),
        maskedUri: row?.maskedUri || maskMongoUri(uri),
        databaseName: dbName,
        collectionPrefix: row?.collectionPrefix || '',
        autoSync: row ? Boolean(row.autoSync) : true,
        status: 'connected',
        lastError: null,
        lastTestedAt: row?.lastTestedAt || now,
        lastSyncedAt: now,
        lastSyncSummary: JSON.stringify(syncStats),
        updatedAt: now,
      };
      if (mongoDb) {
        await mongoDb.collection('mongo_integrations').updateOne(
          { scope: 'tenant', tenantId },
          { $set: savedDoc },
          { upsert: true }
        );
      } else {
        const s = getEphemeralStore();
        s.mongoIntegrations = s.mongoIntegrations.filter((i) => !(i.scope === 'tenant' && i.tenantId === tenantId));
        s.mongoIntegrations.push(savedDoc);
        await persistEphemeralSnapshot();
      }
      res.json({ syncStats, integration: buildStandaloneMongoStatus(savedDoc, 'tenant', tenantId, Boolean(mongoDb)) });
    } catch (error) {
      res.status(500).json({ error: formatMongoError(error) });
    }
  });

  app.delete('/api/admin/integrations/mongodb', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const tenantId = resolveScopedTenantIdForMongo(req);
    if (!tenantId) return res.status(403).json({ error: 'Organization scope required or forbidden.' });
    const { mongoDb } = await getCtx();
    global._runtimeUiMongoUri = undefined;
    global._runtimeUiMongoDbName = undefined;
    global._standaloneMongoUri = undefined;
    global._standaloneMongoClient = undefined;
    await clearPersistedMongoConfigFromBlobs();
    if (mongoDb) {
      await mongoDb.collection('mongo_integrations').deleteMany({ scope: 'tenant', tenantId });
    } else {
      const s = getEphemeralStore();
      s.mongoIntegrations = s.mongoIntegrations.filter((i) => !(i.scope === 'tenant' && i.tenantId === tenantId));
      await persistEphemeralSnapshot();
    }
    res.json({ integration: buildStandaloneMongoStatus(null, 'tenant', tenantId, Boolean(getEnvMongoUri())) });
  });

  // Safety catch-all for any unmatched API route in standalone mode so it returns JSON, never HTML
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });
}
