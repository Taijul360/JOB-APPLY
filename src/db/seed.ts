import crypto from 'crypto';
import { count, eq } from 'drizzle-orm';
import { hashPassword } from '../lib/crypto.ts';
import { db } from './index.ts';
import { applications, jobPosts, tenants, users } from './schema.ts';

let seedPromise: Promise<void> | null = null;

async function insertSeedData(): Promise<void> {
  const superPassword = process.env.SUPER_ADMIN_PASSWORD || 'super123';
  const superHash = hashPassword(superPassword);

  await db
    .insert(users)
    .values({
      uid: 'local-superadmin',
      email: 'superadmin@banglabank.saas',
      displayName: 'Platform Super Admin',
      role: 'super_admin',
      tenantId: null,
      passwordHash: superHash,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: {
        role: 'super_admin',
        passwordHash: superHash,
      },
    });

  const [bengalTenant, bankAsiaTenant, bracTenant] = await db
    .insert(tenants)
    .values([
      {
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
        navyColor: '#0B1F3A',
        helplinePhone: '+880 9612-004500',
        helplineEmail: 'careers@abbl.com',
        address: 'The Glass House, 38 Gulshan Avenue, Dhaka-1212',
        idPrefix: 'BJ',
        feeAmount: 500,
        deadlineDays: 21,
        contactWindowBn:
          'আবেদন শেষের ১৫ কার্যদিবসের মধ্যে SMS ও ইমেইলে লিখিত পরীক্ষার প্রবেশপত্র জানানো হবে',
        contactWindowEn:
          'Written exam admit card updates will be sent via SMS & email within 15 working days after deadline',
        retentionNoticeBn:
          'আপনার NID, পাসপোর্ট ছবি, স্বাক্ষর ও সনদপত্রসমূহ AES-256 এনক্রিপ্টেড ভল্টে সংরক্ষিত থাকে এবং নিয়োগ প্রক্রিয়া শেষে ৯০ দিন পর স্বয়ংক্রিয়ভাবে মুছে ফেলা হয়।',
        retentionNoticeEn:
          'Your NID, portrait photo, signature, and certificates are stored in AES-256 encrypted storage and automatically purged 90 days after recruitment closure.',
        appSequence: 422,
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
            badgeColor: '#E2136E',
            isActive: true,
            instructionsBn:
              'বিকাশ অ্যাপের Payment অপশন থেকে ০১৭১১-০০৪৫০০ নম্বরে ফি পাঠান এবং রেফারেন্সে আপনার মোবাইল নম্বর লিখুন।',
            instructionsEn:
              'Send fee via bKash Payment to 01711-004500 using your mobile number as reference.',
          },
          {
            id: 'gw-nagad',
            method: 'Nagad',
            accountNumber: '01811-004500',
            accountType: 'Merchant (Payment)',
            badgeColor: '#F26522',
            isActive: true,
            instructionsBn:
              'নগদ অ্যাপের Merchant Pay অপশন থেকে ফি পরিশোধ করে TrxID সংরক্ষণ করুন।',
            instructionsEn:
              'Pay via Nagad Merchant Pay to 01811-004500 and save the TrxID.',
          },
          {
            id: 'gw-bank',
            method: 'Bank Transfer',
            accountNumber: 'A/C 104-110-0089421 (Gulshan Br.)',
            accountType: 'BEFTN / NPSB Transfer',
            badgeColor: '#0B1F3A',
            isActive: true,
            instructionsBn:
              'এবি ব্যাংক পিএলসি গুলশান কর্পোরেট শাখায় ফি ট্রান্সফার করে ট্রানজেকশন রেফারেন্স নম্বর দিন।',
            instructionsEn:
              'Transfer fee to AB Bank PLC Gulshan Corporate Branch A/C and enter the BEFTN/NPSB reference ID.',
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
        }),
      },
      {
        slug: 'bank-asia-recruitment',
        subdomain: 'careers.bankasia-bd.com',
        nameBn: 'ব্যাংক এশিয়া রিক্রুটমেন্ট পোর্টাল',
        nameEn: 'Bank Asia Recruitment Portal',
        taglineBn: 'রিটেইল, ডিজিটাল এজেন্ট ব্যাংকিং ও কর্পোরেট শাখায় ক্যারিয়ার গড়ুন',
        taglineEn: 'Corporate, SME & Digital Agent Banking Talent Hub',
        logoUrl: '/src/assets/images/bank_logo_padma_1796766579317.jpg',
        coverImageUrl: '/assets/aistudio/AB-Bank-Photo-.-1-768x512_360655f5.jpg',
        faviconUrl: '/src/assets/images/bank_logo_padma_1796766579317.jpg',
        primaryColor: '#1D4ED8',
        navyColor: '#0B1F3A',
        helplinePhone: '+880 9617-016205',
        helplineEmail: 'hr@bankasia-careers.com.bd',
        address: 'Bank Asia Tower, 32 & 34 Kazi Nazrul Islam Ave, Dhaka-1215',
        idPrefix: 'BA',
        feeAmount: 600,
        deadlineDays: 30,
        contactWindowBn:
          'আবেদন যাচাই শেষে ২০ কার্যদিবসের মধ্যে শর্টলিস্টেড প্রার্থীদের সাথে যোগাযোগ করা হবে',
        contactWindowEn:
          'Shortlisted candidates will be contacted within 20 working days following verification',
        retentionNoticeBn:
          'আবেদনকারীর সকল ব্যক্তিগত নথি এনক্রিপ্টেড সার্ভার স্টোরেজে সুরক্ষিত থাকে।',
        retentionNoticeEn:
          'All applicant identity documents remain encrypted at rest under strict access controls.',
        appSequence: 118,
        isActivePublic: false,
        subscriptionStatus: 'Active',
        subscriptionExpiry: '2027-08-31',
        adminUsername: 'bankasia',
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
            instructionsEn:
              'Complete payment via bKash Merchant and provide your 10-character TrxID.',
          },
          {
            id: 'gw-rocket',
            method: 'Rocket',
            accountNumber: '01611-228800-4',
            accountType: 'Merchant',
            badgeColor: '#8C3494',
            isActive: true,
            instructionsBn: 'রকেট অ্যাপের Bill Pay থেকে ফি পরিশোধ করুন।',
            instructionsEn: 'Pay BDT 600 via Rocket Merchant Bill Pay.',
          },
        ]),
        customFieldsJson: JSON.stringify({
          requireFatherName: true,
          requireMotherName: true,
          requireAddress: true,
          showExpectedSalary: true,
          requireExperience: true,
        }),
      },
      {
        slug: 'brac-ngo-careers',
        subdomain: 'careers.brac-ngo.org',
        nameBn: 'ব্র্যাক (BRAC) ডেভেলপমেন্ট ক্যারিয়ার্স',
        nameEn: 'BRAC Development Careers',
        taglineBn: 'সামাজিক উন্নয়ন, ক্ষুদ্রঋণ ও শিক্ষা কর্মসূচিতে দক্ষ কর্মী নিয়োগ',
        taglineEn: 'Social Impact, Microfinance & Field Operations Recruitment',
        logoUrl: '/src/assets/images/bank_logo_bengal_1796766578804.jpg',
        coverImageUrl: '/src/assets/images/hero_bank_headquarters_1796766580363.jpg',
        faviconUrl: '/src/assets/images/bank_logo_bengal_1796766578804.jpg',
        primaryColor: '#D91B5C',
        navyColor: '#1E293B',
        helplinePhone: '+880 2-222281265',
        helplineEmail: 'talent@brac-ngo.org',
        address: 'BRAC Centre, 75 Mohakhali, Dhaka-1212',
        idPrefix: 'BR',
        feeAmount: 300,
        deadlineDays: 25,
        contactWindowBn: 'আঞ্চলিক লিখিত পরীক্ষার তারিখ মোবাইল SMS-এ পাঠানো হবে',
        contactWindowEn: 'Regional written assessment schedule will be shared via SMS',
        retentionNoticeBn: 'সকল প্রার্থী তথ্য AES-256 এনক্রিপ্টেড ভল্টে সংরক্ষিত থাকে।',
        retentionNoticeEn: 'All candidate files are encrypted at rest with strict retention.',
        appSequence: 84,
        isActivePublic: false,
        subscriptionStatus: 'Active',
        subscriptionExpiry: '2027-06-30',
        adminUsername: 'brac',
        adminPasswordHash: hashPassword('brac123'),
        paymentConfigJson: JSON.stringify([
          {
            id: 'gw-bkash',
            method: 'bKash',
            accountNumber: '01730-334455',
            accountType: 'Merchant (Payment)',
            badgeColor: '#E2136E',
            isActive: true,
            instructionsBn: 'বিকাশ পেমেন্টে ৩০০ টাকা পরিশোধ করে TrxID দিন।',
            instructionsEn: 'Pay BDT 300 via bKash Merchant to 01730-334455.',
          },
          {
            id: 'gw-upay',
            method: 'Upay',
            accountNumber: '01844-334455',
            accountType: 'Merchant',
            badgeColor: '#0072BC',
            isActive: true,
            instructionsBn: 'উপায় অ্যাপ থেকে ফি পরিশোধ করে TrxID দিন।',
            instructionsEn: 'Pay via Upay Merchant Pay and provide your TrxID.',
          },
        ]),
        customFieldsJson: JSON.stringify({
          requireFatherName: true,
          requireMotherName: false,
          requireAddress: true,
          showExpectedSalary: true,
          requireExperience: false,
        }),
      },
    ])
    .returning();

  const now = new Date();
  const formatFuture = (days: number) => {
    const d = new Date(now.getTime() + days * 86400000);
    return d.toISOString().slice(0, 10);
  };
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86400000);

  const insertedJobs = await db
    .insert(jobPosts)
    .values([
      {
        tenantId: bengalTenant.id,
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
        deadlineDate: formatFuture(21),
        isActive: true,
      },
      {
        tenantId: bengalTenant.id,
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
        deadlineDate: formatFuture(18),
        isActive: true,
      },
      {
        tenantId: bengalTenant.id,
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
        deadlineDate: formatFuture(25),
        isActive: true,
      },
      {
        tenantId: bankAsiaTenant.id,
        code: 'BA-RM-2026',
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
        deadlineDate: formatFuture(30),
        isActive: true,
      },
      {
        tenantId: bracTenant.id,
        code: 'BR-PO-2026',
        titleBn: 'প্রোগ্রাম অর্গানাইজার — মাইক্রোফাইন্যান্স',
        titleEn: 'Programme Organiser — Microfinance',
        departmentBn: 'ফিল্ড অপারেশনস ও গ্রামীণ অর্থনীতি',
        departmentEn: 'Field Operations & Microfinance',
        circularSummaryBn:
          'জেলা ও উপজেলা পর্যায়ের ক্ষুদ্রঋণ ও নারী উদ্যোক্তা উন্নয়ন কর্মসূচি পরিচালনার জন্য উদ্যমী কর্মী নিয়োগ।',
        circularSummaryEn:
          'Lead district-level microfinance and women entrepreneurship field operations across Bangladesh.',
        educationReqBn: 'যেকোনো বিষয়ে স্নাতক / স্নাতকোত্তর',
        educationReqEn: 'Bachelor or Master degree in any discipline',
        experienceReqBn: 'ফিল্ড অপারেশনসে আগ্রহী স্নাতকরা আবেদন করতে পারবেন',
        experienceReqEn: 'Fresh graduates willing to work at district level encouraged',
        ageLimitBn: 'সর্বোচ্চ ৩৫ বছর',
        ageLimitEn: 'Maximum 35 years',
        salaryRangeBn: 'মাসিক ৩৪,০০০ – ৪২,০০০ টাকা + ভাতা',
        salaryRangeEn: 'BDT 34,000 – 42,000 monthly + field allowance',
        vacancies: 120,
        deadlineDate: formatFuture(25),
        isActive: true,
      },
    ])
    .returning();

  const mtoJob = insertedJobs[0];
  const poJob = insertedJobs[1];
  const itJob = insertedJobs[2];
  const baJob = insertedJobs[3];

  await db.insert(applications).values([
    {
      tenantId: bengalTenant.id,
      jobPostId: mtoJob.id,
      draftToken: crypto.randomUUID(),
      successToken: crypto.randomBytes(16).toString('hex'),
      applicationCode: 'BJ-2026-000417',
      currentStep: 6,
      maxStepReached: 6,
      status: 'verified',
      fullName: 'তানভীর আহমেদ চৌধুরী',
      fatherName: 'মোঃ রফিকুল ইসলাম চৌধুরী',
      motherName: 'সালমা আক্তার বেগম',
      dob: '1999-04-14',
      nid: '5541209876',
      mobile: '01712345678',
      email: 'tanvir.chy@example.com',
      district: 'Dhaka',
      presentAddress: 'বাড়ি ১২, রোড ৪, ধানমন্ডি, ঢাকা-১২০৫',
      educationJson: JSON.stringify([
        {
          id: 'e1',
          degree: 'MBA (Finance)',
          institution: 'University of Dhaka (IBA)',
          subject: 'Finance & Banking',
          passingYear: '2024',
          result: 'CGPA 3.72 / 4.00',
        },
      ]),
      experienceJson: JSON.stringify([]),
      documentsJson: JSON.stringify({
        photo: { fileName: 'tanvir_photo.jpg', mimeType: 'image/jpeg', fileSize: 128400 },
        signature: { fileName: 'tanvir_sign.png', mimeType: 'image/png', fileSize: 24500 },
        nid: { fileName: 'tanvir_nid.pdf', mimeType: 'application/pdf', fileSize: 412000 },
        certificate: { fileName: 'iba_transcript.pdf', mimeType: 'application/pdf', fileSize: 520100 },
        cv: { fileName: 'tanvir_cv.pdf', mimeType: 'application/pdf', fileSize: 318000 },
      }),
      paymentMethod: 'bKash',
      senderNumber: '01712345678',
      trxId: 'BKS9A42K81',
      paymentStatus: 'approved',
      paymentVerifiedAt: daysAgo(4),
      declarationAccepted: true,
      adminNotes: 'Verified bKash settlement & academic credentials.',
      examSeatPlan: 'Room 402, BIAM Foundation, New Eskaton, Dhaka · 24 May 2026, 10:00 AM',
      submittedAt: daysAgo(5),
      createdAt: daysAgo(5),
      updatedAt: daysAgo(4),
    },
    {
      tenantId: bengalTenant.id,
      jobPostId: poJob.id,
      draftToken: crypto.randomUUID(),
      successToken: crypto.randomBytes(16).toString('hex'),
      applicationCode: 'BJ-2026-000418',
      currentStep: 6,
      maxStepReached: 6,
      status: 'submitted_pending',
      fullName: 'নুসরাত জাহান মিম',
      fatherName: 'আব্দুল মান্নান',
      motherName: 'রোকেয়া বেগম',
      dob: '1998-09-22',
      nid: '6892341120',
      mobile: '01819223344',
      email: 'nusrat.mim@example.com',
      district: 'Gazipur',
      presentAddress: 'সেক্টর ৭, উত্তরা, ঢাকা-১২৩০',
      educationJson: JSON.stringify([
        {
          id: 'e1',
          degree: 'BBA (Accounting)',
          institution: 'Jahangirnagar University',
          subject: 'Accounting & Information Systems',
          passingYear: '2023',
          result: 'CGPA 3.65 / 4.00',
        },
      ]),
      experienceJson: JSON.stringify([
        {
          id: 'x1',
          organization: 'Delta SME Finance Ltd',
          designation: 'Junior Credit Officer',
          startDate: '2024-02',
          endDate: 'Present',
          responsibilities: 'SME loan file preparation and KYC screening',
        },
      ]),
      documentsJson: JSON.stringify({
        photo: { fileName: 'nusrat_portrait.jpg', mimeType: 'image/jpeg', fileSize: 112000 },
        signature: { fileName: 'nusrat_sign.png', mimeType: 'image/png', fileSize: 19200 },
        nid: { fileName: 'nid_nusrat.jpg', mimeType: 'image/jpeg', fileSize: 280000 },
        certificate: { fileName: 'ju_cert.pdf', mimeType: 'application/pdf', fileSize: 450000 },
        cv: { fileName: 'nusrat_cv.pdf', mimeType: 'application/pdf', fileSize: 215000 },
      }),
      paymentMethod: 'Nagad',
      senderNumber: '01819223344',
      trxId: 'NGD7731902',
      paymentStatus: 'verifying',
      declarationAccepted: true,
      submittedAt: daysAgo(2),
      createdAt: daysAgo(2),
      updatedAt: daysAgo(2),
    },
    {
      tenantId: bengalTenant.id,
      jobPostId: itJob.id,
      draftToken: crypto.randomUUID(),
      successToken: crypto.randomBytes(16).toString('hex'),
      applicationCode: 'BJ-2026-000419',
      currentStep: 6,
      maxStepReached: 6,
      status: 'verified',
      fullName: 'মাহমুদুল হাসান সাকিব',
      fatherName: 'মোঃ নজরুল ইসলাম',
      motherName: 'ফাতেমা খাতুন',
      dob: '1997-11-05',
      nid: '4412398765',
      mobile: '01911445566',
      email: 'sakib.sec@example.com',
      district: 'Dhaka',
      presentAddress: 'মিরপুর ডিওএইচএস, ঢাকা-১২১৬',
      educationJson: JSON.stringify([
        {
          id: 'e1',
          degree: 'B.Sc in CSE',
          institution: 'BUET',
          subject: 'Computer Science & Engineering',
          passingYear: '2021',
          result: 'CGPA 3.58 / 4.00',
        },
      ]),
      experienceJson: JSON.stringify([
        {
          id: 'x1',
          organization: 'ShieldPay Bangladesh',
          designation: 'SOC Analyst',
          startDate: '2022-01',
          endDate: 'Present',
          responsibilities: 'SIEM monitoring, vulnerability triage, ISO 27001 audits',
        },
      ]),
      documentsJson: JSON.stringify({
        photo: { fileName: 'sakib.jpg', mimeType: 'image/jpeg', fileSize: 98000 },
        signature: { fileName: 'sakib_sign.png', mimeType: 'image/png', fileSize: 18400 },
        nid: { fileName: 'sakib_nid.pdf', mimeType: 'application/pdf', fileSize: 310000 },
        certificate: { fileName: 'buet_cert.pdf', mimeType: 'application/pdf', fileSize: 410000 },
        cv: { fileName: 'sakib_cv.pdf', mimeType: 'application/pdf', fileSize: 280000 },
      }),
      paymentMethod: 'Bank Transfer',
      senderNumber: '01911445566',
      trxId: 'BNK5520183',
      paymentStatus: 'approved',
      paymentVerifiedAt: daysAgo(1),
      declarationAccepted: true,
      examSeatPlan: 'IT Lab 2, AB Bank Head Office, Gulshan · 26 May 2026, 02:30 PM',
      submittedAt: daysAgo(1),
      createdAt: daysAgo(1),
      updatedAt: daysAgo(1),
    },
    {
      tenantId: bengalTenant.id,
      jobPostId: mtoJob.id,
      draftToken: crypto.randomUUID(),
      successToken: crypto.randomBytes(16).toString('hex'),
      applicationCode: 'BJ-2026-000420',
      currentStep: 6,
      maxStepReached: 6,
      status: 'rejected',
      fullName: 'রাশেদুল করিম',
      fatherName: 'জহিরুল করিম',
      motherName: 'নাজমা বেগম',
      dob: '1993-02-10',
      nid: '8213490123',
      mobile: '01671234567',
      email: 'rashed.k@example.com',
      district: 'Chattogram',
      presentAddress: 'চট্টগ্রাম-৪০০০',
      educationJson: JSON.stringify([
        {
          id: 'e1',
          degree: 'BBA',
          institution: 'Chittagong University',
          subject: 'Marketing',
          passingYear: '2018',
          result: 'CGPA 2.85 / 4.00',
        },
      ]),
      experienceJson: JSON.stringify([]),
      documentsJson: JSON.stringify({}),
      paymentMethod: 'bKash',
      senderNumber: '01671234567',
      trxId: 'BKS1100229',
      paymentStatus: 'rejected',
      declarationAccepted: true,
      adminNotes: 'Age exceeds circular cutoff & CGPA below 3.00 threshold.',
      submittedAt: daysAgo(3),
      createdAt: daysAgo(3),
      updatedAt: daysAgo(2),
    },
    {
      tenantId: bengalTenant.id,
      jobPostId: poJob.id,
      draftToken: crypto.randomUUID(),
      currentStep: 4,
      maxStepReached: 4,
      status: 'draft',
      fullName: 'ফারহানা ইয়াসমিন',
      dob: '2000-06-18',
      nid: '7745123890',
      mobile: '01755889900',
      email: 'farhana.y@example.com',
      district: 'Rajshahi',
      educationJson: JSON.stringify([
        {
          id: 'e1',
          degree: 'BSS in Economics',
          institution: 'Rajshahi University',
          subject: 'Economics',
          passingYear: '2024',
          result: 'CGPA 3.48 / 4.00',
        },
      ]),
      experienceJson: JSON.stringify([]),
      paymentStatus: 'unpaid',
      createdAt: daysAgo(1),
      updatedAt: daysAgo(1),
    },
    {
      tenantId: bengalTenant.id,
      jobPostId: mtoJob.id,
      draftToken: crypto.randomUUID(),
      currentStep: 3,
      maxStepReached: 3,
      status: 'draft',
      fullName: 'সাদমান সাকিব',
      dob: '2001-01-20',
      nid: '3312456789',
      mobile: '01511223344',
      email: 'sadman@example.com',
      district: 'Sylhet',
      paymentStatus: 'unpaid',
      createdAt: now,
      updatedAt: now,
    },
    {
      tenantId: bankAsiaTenant.id,
      jobPostId: baJob.id,
      draftToken: crypto.randomUUID(),
      successToken: crypto.randomBytes(16).toString('hex'),
      applicationCode: 'BA-2026-000118',
      currentStep: 6,
      maxStepReached: 6,
      status: 'verified',
      fullName: 'আরিফুল ইসলাম খান',
      fatherName: 'হাবিবুর রহমান খান',
      motherName: 'শাহানা পারভীন',
      dob: '1994-08-12',
      nid: '9912345670',
      mobile: '01733998877',
      email: 'ariful.khan@example.com',
      district: 'Dhaka',
      presentAddress: 'বনানী, ঢাকা-১২১৩',
      expectedSalary: '110,000 BDT',
      educationJson: JSON.stringify([
        {
          id: 'e1',
          degree: 'MBA (Finance)',
          institution: 'North South University',
          subject: 'Corporate Finance',
          passingYear: '2019',
          result: 'CGPA 3.78 / 4.00',
        },
      ]),
      experienceJson: JSON.stringify([
        {
          id: 'x1',
          organization: 'Eastern Commercial Bank',
          designation: 'Senior Officer — Corporate',
          startDate: '2020-03',
          endDate: 'Present',
          responsibilities: 'Syndicated loan structuring and LC portfolio management',
        },
      ]),
      documentsJson: JSON.stringify({}),
      paymentMethod: 'bKash',
      senderNumber: '01733998877',
      trxId: 'BAB4401928',
      paymentStatus: 'approved',
      paymentVerifiedAt: daysAgo(2),
      declarationAccepted: true,
      adminNotes: 'Shortlisted for corporate panel interview.',
      examSeatPlan: 'Board Room 7, Bank Asia Tower, Karwan Bazar · 28 May 2026, 11:30 AM',
      submittedAt: daysAgo(2),
      createdAt: daysAgo(3),
      updatedAt: daysAgo(2),
    },
  ]);
}

async function backfillExistingData(): Promise<void> {
  // Ensure Super Admin account exists with hashed password
  const superPassword = process.env.SUPER_ADMIN_PASSWORD || 'super123';
  const existingSuper = await db
    .select()
    .from(users)
    .where(eq(users.uid, 'local-superadmin'));

  if (!existingSuper[0] || !existingSuper[0].passwordHash) {
    const superHash = hashPassword(superPassword);
    await db
      .insert(users)
      .values({
        uid: 'local-superadmin',
        email: 'superadmin@banglabank.saas',
        displayName: 'Platform Super Admin',
        role: 'super_admin',
        tenantId: null,
        passwordHash: superHash,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          role: 'super_admin',
          passwordHash: superHash,
        },
      });
  }

  // Ensure strictly one active public tenant, migrate legacy demo brand to AB Bank PLC, & backfill adminPasswordHash
  const allTenants = await db.select().from(tenants).orderBy(tenants.id);
  const activeTenants = allTenants.filter((t) => t.isActivePublic);
  const primaryActive =
    activeTenants.find((t) => t.slug === 'ab-bank-plc' || t.slug === 'bengal-janata') ||
    activeTenants[0] ||
    allTenants.find((t) => t.slug === 'ab-bank-plc' || t.slug === 'bengal-janata') ||
    allTenants[0];

  for (let i = 0; i < allTenants.length; i++) {
    const t = allTenants[i];
    const updates: Partial<typeof tenants.$inferInsert> = {};
    const isLegacyPrimary =
      t.slug === 'bengal-janata' ||
      t.nameEn === 'Bengal Janata Bank PLC' ||
      t.logoUrl.includes('bank_logo_bengal_');
    if (isLegacyPrimary) {
      updates.slug = 'ab-bank-plc';
      updates.subdomain = 'careers.abbl.com';
      updates.nameBn = 'এবি ব্যাংক পিএলসি';
      updates.nameEn = 'AB Bank PLC';
      updates.logoUrl = '/assets/aistudio/AB_Bank_logo_5403eb8a.png';
      updates.coverImageUrl = '/assets/aistudio/AB-Bank-Photo-.-1-768x512_360655f5.jpg';
      updates.faviconUrl = '/assets/aistudio/AB_Bank_logo_5403eb8a.png';
      updates.primaryColor = '#D9232E';
      updates.helplineEmail = 'careers@abbl.com';
      updates.address = 'The Glass House, 38 Gulshan Avenue, Dhaka-1212';
      if (t.paymentConfigJson.includes('বেঙ্গল জনতা')) {
        updates.paymentConfigJson = t.paymentConfigJson.replace(/বেঙ্গল জনতা ব্যাংক/g, 'এবি ব্যাংক পিএলসি');
      }
    }
    try {
      const cf = JSON.parse(updates.customFieldsJson || t.customFieldsJson || '{}');
      if (typeof cf.poweredByEnabled !== 'boolean' || !cf.poweredByText) {
        const effectiveNameEn = updates.nameEn || t.nameEn;
        const defaultBadgeText = effectiveNameEn.toLowerCase().includes('ab bank')
          ? 'Powered by AB Bank'
          : `Powered by ${effectiveNameEn}`;
        updates.customFieldsJson = JSON.stringify({
          requireFatherName: Boolean(cf.requireFatherName ?? true),
          requireMotherName: Boolean(cf.requireMotherName ?? true),
          requireAddress: Boolean(cf.requireAddress ?? true),
          showExpectedSalary: Boolean(cf.showExpectedSalary ?? false),
          requireExperience: Boolean(cf.requireExperience ?? false),
          poweredByEnabled: cf.poweredByEnabled !== false,
          poweredByText: cf.poweredByText || defaultBadgeText,
        });
      }
    } catch {
      // ignore parse errors
    }
    const shouldBeActive = primaryActive ? t.id === primaryActive.id : false;
    if (t.isActivePublic !== shouldBeActive) {
      updates.isActivePublic = shouldBeActive;
    }
    if (!t.adminPasswordHash) {
      if (t.slug === 'ab-bank-plc' || t.slug === 'bengal-janata') {
        updates.adminUsername = 'admin';
        updates.adminPasswordHash = hashPassword('admin123');
      } else {
        updates.adminUsername = t.adminUsername || t.slug.split('-')[0] || `admin${t.id}`;
        updates.adminPasswordHash = hashPassword('bank123');
      }
    }
    if (Object.keys(updates).length > 0) {
      await db.update(tenants).set(updates).where(eq(tenants.id, t.id));
    }
  }

  // Backfill district & examSeatPlan on sample applications if missing
  const allApps = await db.select().from(applications);
  const districtPool = ['Dhaka', 'Chattogram', 'Gazipur', 'Rajshahi', 'Sylhet'];
  for (let i = 0; i < allApps.length; i++) {
    const a = allApps[i];
    const updates: Partial<typeof applications.$inferInsert> = {};
    if (!a.district) {
      updates.district = districtPool[i % districtPool.length];
    }
    if (a.applicationCode === 'BJ-2026-000417' && !a.examSeatPlan) {
      updates.examSeatPlan = 'Room 402, BIAM Foundation, New Eskaton, Dhaka · 24 May 2026, 10:00 AM';
    }
    if (Object.keys(updates).length > 0) {
      await db.update(applications).set(updates).where(eq(applications.id, a.id));
    }
  }
}

export async function ensureSeeded(): Promise<void> {
  if (seedPromise) {
    return seedPromise;
  }

  seedPromise = (async () => {
    try {
      const existing = await db.select({ total: count() }).from(tenants);
      if (Number(existing[0]?.total ?? 0) > 0) {
        await backfillExistingData();
        return;
      }
      await insertSeedData();
    } catch (err) {
      seedPromise = null;
      throw err;
    }
  })();

  return seedPromise;
}

export async function resetDemoData(): Promise<void> {
  await db.delete(applications);
  await db.delete(jobPosts);
  await db.delete(tenants);
  seedPromise = null;
  await insertSeedData();
}
