import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Briefcase,
  Building2,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  Clock,
  CreditCard,
  Database,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  SlidersHorizontal,
  Trash2,
  Upload,
  Users,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import { copy } from '../shared/i18n';
import type {
  ApplicationRecord,
  CircularStatus,
  DocumentMeta,
  JobPost,
  Lang,
  MongoIntegrationStatus,
  PaymentChannel,
  Tenant,
} from '../shared/types';
import {
  type EducationEntry,
  type ExperienceEntry,
  isAcademicCertificateDocType,
  isReferenceLetterDocType,
  isSkillCertificateDocType,
  parseDocumentsJson,
} from '../shared/validation';
import { MongoConnectDialog } from './MongoConnectDialog';

interface SuperAdminConsoleProps {
  lang: Lang;
  token: string;
  onOpenTenantAdmin: (tenantId: number) => void;
  onPreviewPublicPortal: () => void;
  onPublicPortalChanged: () => Promise<void> | void;
  onSignOut: () => void;
  onSessionExpired?: () => void;
}

interface PlatformStats {
  totalOrgs: number;
  activeSubs: number;
  suspendedSubs: number;
  expiringSoonCount: number;
  totalApplicants: number;
  totalVerified: number;
  totalPending: number;
  totalRevenueBdt: number;
  totalActiveJobs: number;
}

interface GlobalFeedApp {
  id: number;
  tenantId: number;
  tenantNameEn: string;
  tenantPrefix: string;
  applicationCode: string | null;
  fullName: string | null;
  nid: string;
  mobile: string | null;
  district: string | null;
  jobTitleEn: string;
  paymentMethod: string | null;
  trxId: string | null;
  feeAmount: number;
  status: string;
  paymentStatus: string;
  examSeatPlan?: string | null;
  waitingReason?: string | null;
  waitingDuration?: string | null;
  submittedAt: string | null;
}

interface TenantOverviewData {
  tenant: Tenant;
  jobs: Array<JobPost & { applicantCount: number }>;
  gateways: PaymentChannel[];
  recentApps: Array<{
    id: number;
    applicationCode: string | null;
    fullName: string | null;
    nid: string;
    mobile: string | null;
    district: string | null;
    paymentMethod: string | null;
    trxId: string | null;
    status: string;
    paymentStatus: string;
    examSeatPlan: string | null;
    submittedAt: string | null;
  }>;
  summary: {
    totalApps: number;
    verifiedApps: number;
    pendingApps: number;
    rejectedApps: number;
  };
}

interface OrgFormState {
  id?: number;
  slug: string;
  subdomain: string;
  nameBn: string;
  nameEn: string;
  taglineBn: string;
  taglineEn: string;
  logoUrl: string;
  coverImageUrl: string;
  primaryColor: string;
  navyColor: string;
  helplinePhone: string;
  helplineEmail: string;
  address: string;
  idPrefix: string;
  feeAmount: number;
  deadlineDays: number;
  contactWindowBn: string;
  contactWindowEn: string;
  isActivePublic: boolean;
  subscriptionStatus: 'Active' | 'Suspended';
  subscriptionExpiry: string;
  adminUsername: string;
  adminPassword: string;
  poweredByEnabled: boolean;
  poweredByText: string;
}

const DEFAULT_FORM: OrgFormState = {
  slug: '',
  subdomain: '',
  nameBn: '',
  nameEn: '',
  taglineBn: 'অফিশিয়াল অনলাইন নিয়োগ পোর্টাল',
  taglineEn: 'Official Online Recruitment Portal',
  logoUrl: '/assets/aistudio/AB_Bank_logo_5403eb8a.png',
  coverImageUrl: '/assets/aistudio/AB-Bank-Photo-.-1-768x512_360655f5.jpg',
  primaryColor: '#D9232E',
  navyColor: '#0B1F3A',
  helplinePhone: '+880 9612-004500',
  helplineEmail: 'careers@organization.com.bd',
  address: 'Motijheel C/A, Dhaka-1000',
  idPrefix: 'ORG',
  feeAmount: 500,
  deadlineDays: 21,
  contactWindowBn: 'আবেদন শেষের ১৫ কার্যদিবসের মধ্যে SMS ও ইমেইলে জানানো হবে',
  contactWindowEn: 'Shortlisted candidates will be notified via SMS & email within 15 working days',
  isActivePublic: false,
  subscriptionStatus: 'Active',
  subscriptionExpiry: '2027-12-31',
  adminUsername: '',
  adminPassword: '',
  poweredByEnabled: true,
  poweredByText: '',
};

function addDaysToIso(baseDate: string, days: number): string {
  const parsed = new Date(`${baseDate}T00:00:00Z`);
  const anchor = Number.isNaN(parsed.getTime()) || parsed.getTime() < Date.now()
    ? new Date()
    : parsed;
  const target = new Date(anchor.getTime() + days * 86400000);
  return target.toISOString().slice(0, 10);
}

function daysUntil(expiry: string): number {
  const target = new Date(`${expiry}T23:59:59Z`).getTime();
  if (Number.isNaN(target)) return 0;
  return Math.ceil((target - Date.now()) / 86400000);
}

function statusTextColor(status: string): string {
  if (status === 'verified') return 'text-[var(--status-success)]';
  if (status === 'rejected') return 'text-[var(--status-danger)]';
  if (status === 'submitted_pending' || status === 'payment_verifying') {
    return 'text-[var(--status-warning)]';
  }
  return 'text-[var(--text-muted)]';
}

export const SuperAdminConsole: React.FC<SuperAdminConsoleProps> = ({
  lang,
  token,
  onOpenTenantAdmin,
  onPreviewPublicPortal,
  onPublicPortalChanged,
  onSignOut,
  onSessionExpired,
}) => {
  const t = copy[lang];
  const [activeTab, setActiveTab] = useState<'orgs' | 'circulars' | 'feed' | 'licensing'>('orgs');
  const [orgs, setOrgs] = useState<Tenant[]>([]);
  const [globalJobs, setGlobalJobs] = useState<
    Array<JobPost & { tenantNameEn?: string; tenantNameBn?: string; applicantCount?: number }>
  >([]);
  const [platformStats, setPlatformStats] = useState<PlatformStats | null>(null);
  const [recentGlobalApps, setRecentGlobalApps] = useState<GlobalFeedApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Filters
  const [orgSearch, setOrgSearch] = useState('');
  const [orgFilter, setOrgFilter] = useState<'all' | 'active' | 'suspended' | 'expiring'>('all');
  const [jobSearch, setJobSearch] = useState('');
  const [jobTenantFilter, setJobTenantFilter] = useState<string>('all');
  const [jobStatusFilter, setJobStatusFilter] = useState<'all' | CircularStatus>('all');
  const [confirmDeleteJobId, setConfirmDeleteJobId] = useState<number | null>(null);
  const [feedSearch, setFeedSearch] = useState('');
  const [feedTenantFilter, setFeedTenantFilter] = useState<string>('all');
  const [feedStatusFilter, setFeedStatusFilter] = useState<string>('all');

  // Modals
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<OrgFormState>(DEFAULT_FORM);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [inspectorData, setInspectorData] = useState<TenantOverviewData | null>(null);
  const [inspectorLoading, setInspectorLoading] = useState(false);
  const [mongoDialogOpen, setMongoDialogOpen] = useState(false);
  const [mongoStatus, setMongoStatus] = useState<MongoIntegrationStatus | null>(null);
  const [mongoSyncBusy, setMongoSyncBusy] = useState(false);

  // Applicant Detail & Review Modal (Super Admin)
  const [detailApp, setDetailApp] = useState<{
    application: ApplicationRecord;
    documents: DocumentMeta[];
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailActionBusy, setDetailActionBusy] = useState(false);
  const [adminNotesInput, setAdminNotesInput] = useState('');
  const [examSeatPlanInput, setExamSeatPlanInput] = useState('');
  const [waitingReasonInput, setWaitingReasonInput] = useState('');
  const [waitingDurationInput, setWaitingDurationInput] = useState('');
  const [previewDoc, setPreviewDoc] = useState<{
    label: string;
    mimeType: string;
    dataUri: string;
    fileName: string;
  } | null>(null);

  // Super Admin Circular Modal inside Organization Inspector
  const [orgJobModalOpen, setOrgJobModalOpen] = useState(false);
  const [orgJobTenantId, setOrgJobTenantId] = useState<number | null>(null);
  const [orgJobError, setOrgJobError] = useState<string | null>(null);
  const [orgJobForm, setOrgJobForm] = useState<{
    id?: number;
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
    circularStatus: CircularStatus;
  }>({
    code: '',
    titleBn: '',
    titleEn: '',
    departmentBn: '',
    departmentEn: '',
    circularSummaryBn: '',
    circularSummaryEn: '',
    educationReqBn: '',
    educationReqEn: '',
    experienceReqBn: '',
    experienceReqEn: '',
    ageLimitBn: 'সর্বোচ্চ ৩০ বছর',
    ageLimitEn: 'Maximum 30 years',
    salaryRangeBn: 'আলোচনা সাপেক্ষে',
    salaryRangeEn: 'Negotiable',
    vacancies: 10,
    deadlineDate: new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10),
    circularStatus: 'active',
  });

  const loadOrgs = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [res, jobsRes, mongoRes] = await Promise.all([
        fetch('/api/super-admin/tenants', {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch('/api/super-admin/jobs', {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch('/api/super-admin/integrations/mongodb', {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);
      if (res.status === 401) {
        onSessionExpired?.();
        return;
      }
      if (res.ok) {
        const data = await res.json();
        setOrgs(data.tenants || []);
        setPlatformStats(data.platformStats || null);
        setRecentGlobalApps(data.recentGlobalApps || []);
      }
      if (jobsRes.ok) {
        const jData = await jobsRes.json();
        setGlobalJobs(jData.jobs || []);
      }
      if (mongoRes.ok) {
        const mData = await mongoRes.json();
        setMongoStatus(mData.integration || null);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [token, onSessionExpired]);

  useEffect(() => {
    loadOrgs();
  }, [loadOrgs]);

  // Live 15s polling while viewing Global Applications Feed so new applications appear automatically
  useEffect(() => {
    if (activeTab !== 'feed') return;
    const timer = window.setInterval(() => {
      void loadOrgs(true);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [activeTab, loadOrgs]);

  const today = new Date().toISOString().slice(0, 10);
  const in30Days = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

  const filteredOrgs = useMemo(() => {
    const q = orgSearch.trim().toLowerCase();
    return orgs.filter((org) => {
      if (orgFilter === 'active') {
        if (org.subscriptionStatus !== 'Active' || org.subscriptionExpiry < today) return false;
      } else if (orgFilter === 'suspended') {
        if (org.subscriptionStatus === 'Active' && org.subscriptionExpiry >= today) return false;
      } else if (orgFilter === 'expiring') {
        if (
          org.subscriptionStatus !== 'Active' ||
          org.subscriptionExpiry < today ||
          org.subscriptionExpiry > in30Days
        ) {
          return false;
        }
      }

      if (!q) return true;
      return (
        org.nameEn.toLowerCase().includes(q) ||
        org.nameBn.toLowerCase().includes(q) ||
        org.slug.toLowerCase().includes(q) ||
        org.subdomain.toLowerCase().includes(q) ||
        org.idPrefix.toLowerCase().includes(q) ||
        (org.adminUsername || '').toLowerCase().includes(q)
      );
    });
  }, [orgs, orgSearch, orgFilter, today, in30Days]);

  const filteredFeed = useMemo(() => {
    const q = feedSearch.trim().toLowerCase();
    return recentGlobalApps.filter((item) => {
      if (feedTenantFilter !== 'all' && String(item.tenantId) !== feedTenantFilter) return false;
      if (feedStatusFilter !== 'all' && item.status !== feedStatusFilter) return false;
      if (!q) return true;
      return (
        (item.applicationCode || '').toLowerCase().includes(q) ||
        (item.fullName || '').toLowerCase().includes(q) ||
        (item.trxId || '').toLowerCase().includes(q) ||
        (item.mobile || '').toLowerCase().includes(q) ||
        item.tenantNameEn.toLowerCase().includes(q) ||
        item.jobTitleEn.toLowerCase().includes(q)
      );
    });
  }, [recentGlobalApps, feedSearch, feedTenantFilter, feedStatusFilter]);

  const filteredGlobalJobs = useMemo(() => {
    const q = jobSearch.trim().toLowerCase();
    return globalJobs.filter((j) => {
      if (jobTenantFilter !== 'all' && String(j.tenantId) !== jobTenantFilter) return false;
      const cStatus: CircularStatus = j.circularStatus || (j.isActive ? 'active' : 'paused');
      if (jobStatusFilter !== 'all' && cStatus !== jobStatusFilter) return false;
      if (!q) return true;
      return (
        j.code.toLowerCase().includes(q) ||
        j.titleEn.toLowerCase().includes(q) ||
        j.titleBn.toLowerCase().includes(q) ||
        j.departmentEn.toLowerCase().includes(q) ||
        (j.tenantNameEn || '').toLowerCase().includes(q)
      );
    });
  }, [globalJobs, jobSearch, jobTenantFilter, jobStatusFilter]);

  const handleImageUpload = (field: 'logoUrl' | 'coverImageUrl', file: File) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setFeedback({ type: 'err', text: 'Only JPG, PNG, or WebP images are allowed.' });
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setFeedback({ type: 'err', text: 'Image must be 2 MB or smaller.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      setForm((prev) => ({ ...prev, [field]: dataUrl }));
    };
    reader.readAsDataURL(file);
  };

  const openCreateModal = () => {
    setForm({
      ...DEFAULT_FORM,
      subscriptionExpiry: new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10),
    });
    setModalOpen(true);
  };

  const openEditModal = (org: Tenant) => {
    let parsedCf: Record<string, any> = {};
    try {
      parsedCf = JSON.parse(org.customFieldsJson || '{}');
    } catch {
      parsedCf = {};
    }
    const defaultPoweredText = org.nameEn.toLowerCase().includes('ab bank')
      ? 'Powered by AB Bank'
      : `Powered by ${org.nameEn}`;
    setForm({
      id: org.id,
      slug: org.slug,
      subdomain: org.subdomain,
      nameBn: org.nameBn,
      nameEn: org.nameEn,
      taglineBn: org.taglineBn,
      taglineEn: org.taglineEn,
      logoUrl: org.logoUrl,
      coverImageUrl: org.coverImageUrl,
      primaryColor: org.primaryColor,
      navyColor: org.navyColor,
      helplinePhone: org.helplinePhone,
      helplineEmail: org.helplineEmail,
      address: org.address,
      idPrefix: org.idPrefix,
      feeAmount: org.feeAmount,
      deadlineDays: org.deadlineDays,
      contactWindowBn: org.contactWindowBn,
      contactWindowEn: org.contactWindowEn,
      isActivePublic: org.isActivePublic,
      subscriptionStatus: org.subscriptionStatus === 'Suspended' ? 'Suspended' : 'Active',
      subscriptionExpiry: org.subscriptionExpiry,
      adminUsername: org.adminUsername || 'admin',
      adminPassword: '',
      poweredByEnabled: parsedCf.poweredByEnabled !== false,
      poweredByText:
        typeof parsedCf.poweredByText === 'string' && parsedCf.poweredByText.trim()
          ? parsedCf.poweredByText
          : defaultPoweredText,
    });
    setModalOpen(true);
  };

  const openInspector = async (orgId: number) => {
    setInspectorLoading(true);
    setInspectorData(null);
    try {
      const res = await fetch(`/api/super-admin/tenants/${orgId}/overview`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setInspectorData(data);
      } else {
        const err = await res.json();
        setFeedback({ type: 'err', text: err.error || 'Failed to inspect organization.' });
      }
    } finally {
      setInspectorLoading(false);
    }
  };

  const handleSaveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const isEdit = Boolean(form.id);
      const url = isEdit
        ? `/api/super-admin/tenants/${form.id}`
        : '/api/super-admin/tenants';
      const payload: Record<string, any> = {
        ...form,
        feeAmount: Number(form.feeAmount),
        deadlineDays: Number(form.deadlineDays),
      };
      if (!form.adminPassword) delete payload.adminPassword;

      const res = await fetch(url, {
        method: isEdit ? 'PATCH' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Failed to save organization.' });
      } else {
        setModalOpen(false);
        setFeedback({
          type: 'ok',
          text: isEdit ? 'Organization settings & licensing updated.' : 'New organization provisioned.',
        });
        await loadOrgs();
        await onPublicPortalChanged();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSetActivePublic = async (orgId: number) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/super-admin/tenants/${orgId}/activate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Failed to switch active portal.' });
      } else {
        setFeedback({
          type: 'ok',
          text: `${data.tenant.nameEn} is now serving visitors on the public homepage.`,
        });
        await loadOrgs();
        await onPublicPortalChanged();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleQuickSubscription = async (
    orgId: number,
    updates: { subscriptionStatus?: 'Active' | 'Suspended'; subscriptionExpiry?: string },
    successLabel: string
  ) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/super-admin/tenants/${orgId}/subscription`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(updates),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Failed to update subscription.' });
      } else {
        setFeedback({ type: 'ok', text: successLabel });
        await loadOrgs();
        await onPublicPortalChanged();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteOrg = async (orgId: number) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/super-admin/tenants/${orgId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Failed to delete organization.' });
      } else {
        setConfirmDeleteId(null);
        setFeedback({ type: 'ok', text: 'Organization removed.' });
        await loadOrgs();
        await onPublicPortalChanged();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResetDemo = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/super-admin/reset-demo', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setConfirmReset(false);
        setFeedback({ type: 'ok', text: 'Demo SaaS organizations and applicants reset.' });
        await loadOrgs();
        await onPublicPortalChanged();
      } else {
        const d = await res.json();
        setFeedback({ type: 'err', text: d.error || 'Reset failed.' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleQuickSyncMongo = async () => {
    setMongoSyncBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/super-admin/integrations/mongodb/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'MongoDB sync failed.' });
      } else {
        if (data.integration) setMongoStatus(data.integration);
        const s = data.syncStats;
        setFeedback({
          type: 'ok',
          text:
            lang === 'bn'
              ? `MongoDB সিঙ্ক সম্পন্ন (${s?.tenantsSynced ?? 0} প্রতিষ্ঠান, ${s?.jobsSynced ?? 0} সার্কুলার, ${s?.applicationsSynced ?? 0} আবেদন)।`
              : `Synced to MongoDB (${s?.tenantsSynced ?? 0} orgs, ${s?.jobsSynced ?? 0} circulars, ${s?.applicationsSynced ?? 0} applications).`,
        });
      }
    } finally {
      setMongoSyncBusy(false);
    }
  };

  const openCreateOrgJob = (tenantId: number) => {
    setOrgJobTenantId(tenantId);
    setOrgJobError(null);
    setOrgJobForm({
      code: '',
      titleBn: '',
      titleEn: '',
      departmentBn: '',
      departmentEn: '',
      circularSummaryBn: '',
      circularSummaryEn: '',
      educationReqBn: '',
      educationReqEn: '',
      experienceReqBn: '',
      experienceReqEn: '',
      ageLimitBn: 'সর্বোচ্চ ৩০ বছর',
      ageLimitEn: 'Maximum 30 years',
      salaryRangeBn: 'আলোচনা সাপেক্ষে',
      salaryRangeEn: 'Negotiable',
      vacancies: 10,
      deadlineDate: new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10),
      circularStatus: 'active',
    });
    setOrgJobModalOpen(true);
  };

  const openEditOrgJob = (tenantId: number, job: JobPost) => {
    setOrgJobTenantId(tenantId);
    setOrgJobError(null);
    setOrgJobForm({
      id: job.id,
      code: job.code,
      titleBn: job.titleBn,
      titleEn: job.titleEn,
      departmentBn: job.departmentBn,
      departmentEn: job.departmentEn,
      circularSummaryBn: job.circularSummaryBn,
      circularSummaryEn: job.circularSummaryEn,
      educationReqBn: job.educationReqBn,
      educationReqEn: job.educationReqEn,
      experienceReqBn: job.experienceReqBn,
      experienceReqEn: job.experienceReqEn,
      ageLimitBn: job.ageLimitBn,
      ageLimitEn: job.ageLimitEn,
      salaryRangeBn: job.salaryRangeBn,
      salaryRangeEn: job.salaryRangeEn,
      vacancies: job.vacancies,
      deadlineDate: job.deadlineDate,
      circularStatus: job.circularStatus || (job.isActive ? 'active' : 'paused'),
    });
    setOrgJobModalOpen(true);
  };

  const handleSaveOrgJob = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetTenantId = orgJobTenantId || orgs[0]?.id;
    if (!targetTenantId) return;
    setBusy(true);
    setOrgJobError(null);
    try {
      const isEdit = Boolean(orgJobForm.id);
      const url = isEdit
        ? `/api/super-admin/jobs/${orgJobForm.id}`
        : `/api/super-admin/tenants/${targetTenantId}/jobs`;
      const res = await fetch(url, {
        method: isEdit ? 'PATCH' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...orgJobForm,
          vacancies: Number(orgJobForm.vacancies),
          circularStatus: orgJobForm.circularStatus,
          isActive: orgJobForm.circularStatus === 'active',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setOrgJobError(data.error || 'Failed to save circular.');
      } else {
        setOrgJobModalOpen(false);
        setFeedback({
          type: 'ok',
          text: isEdit
            ? `Circular ${orgJobForm.code} updated and saved.`
            : `Circular ${orgJobForm.code} published and saved.`,
        });
        if (inspectorData?.tenant.id === targetTenantId) {
          await openInspector(targetTenantId);
        }
        await loadOrgs();
        await onPublicPortalChanged();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleOrgJobStatusChange = async (
    tenantId: number,
    jobId: number,
    status: CircularStatus
  ) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/super-admin/jobs/${jobId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          circularStatus: status,
          isActive: status === 'active',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setFeedback({
          type: 'ok',
          text: `Circular status updated to ${status === 'inactive' ? 'Deactivated' : status === 'paused' ? 'Paused' : 'Active'}.`,
        });
        if (inspectorData?.tenant.id === tenantId) {
          await openInspector(tenantId);
        }
        await loadOrgs();
        await onPublicPortalChanged();
      } else {
        setFeedback({ type: 'err', text: data.error || 'Failed to update circular status.' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteOrgJob = async (tenantId: number, jobId: number, force = false) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/super-admin/jobs/${jobId}${force ? '?force=true' : ''}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setConfirmDeleteJobId(null);
        setFeedback({
          type: 'ok',
          text: data.archived
            ? 'Circular had existing applicants so it was Deactivated cleanly to preserve applicant records.'
            : 'Circular deleted permanently.',
        });
        if (inspectorData?.tenant.id === tenantId) {
          await openInspector(tenantId);
        }
        await loadOrgs();
        await onPublicPortalChanged();
      } else {
        setFeedback({ type: 'err', text: data.error || 'Failed to delete circular.' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleOpenAppDetail = async (appId: number) => {
    setDetailLoading(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/applications/${appId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onSessionExpired?.();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.application) {
        setFeedback({ type: 'err', text: data.error || 'Failed to load application details.' });
        return;
      }
      setDetailApp(data);
      setAdminNotesInput(data.application.adminNotes || '');
      setExamSeatPlanInput(data.application.examSeatPlan || '');
      setWaitingReasonInput(data.application.waitingReason || '');
      setWaitingDurationInput(data.application.waitingDuration || '');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleUpdateAppStatus = async (
    appId: number,
    status?: 'submitted_pending' | 'verified' | 'rejected',
    paymentStatus?: 'verifying' | 'approved' | 'rejected',
    options?: { fromModal?: boolean }
  ) => {
    setDetailActionBusy(true);
    setFeedback(null);
    try {
      const payload: Record<string, any> = {};
      if (status) payload.status = status;
      if (paymentStatus) payload.paymentStatus = paymentStatus;
      if (options?.fromModal) {
        payload.adminNotes = adminNotesInput;
        payload.examSeatPlan = examSeatPlanInput;
        payload.waitingReason = waitingReasonInput;
        payload.waitingDuration = waitingDurationInput;
      }

      const res = await fetch(`/api/admin/applications/${appId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      if (res.status === 401) {
        onSessionExpired?.();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Failed to update applicant status.' });
        return;
      }

      const statusLabel =
        status === 'verified'
          ? 'Approved / Verified'
          : status === 'submitted_pending'
          ? 'Moved to Waiting / Pending'
          : status === 'rejected'
          ? 'Rejected'
          : 'Seat & Notes Saved';

      setFeedback({
        type: 'ok',
        text: `${data.application?.applicationCode || `Application #${appId}`}: ${statusLabel} (Synced).`,
      });

      if (options?.fromModal) {
        setDetailApp(null);
      }
      if (inspectorData) {
        void openInspector(inspectorData.tenant.id);
      }
      await loadOrgs(true);
    } finally {
      setDetailActionBusy(false);
    }
  };

  const parsedDetailEducation: EducationEntry[] = useMemo(() => {
    if (!detailApp?.application.educationJson) return [];
    try {
      return JSON.parse(detailApp.application.educationJson) as EducationEntry[];
    } catch {
      return [];
    }
  }, [detailApp]);

  const parsedDetailExperience: ExperienceEntry[] = useMemo(() => {
    if (!detailApp?.application.experienceJson) return [];
    try {
      return JSON.parse(detailApp.application.experienceJson) as ExperienceEntry[];
    } catch {
      return [];
    }
  }, [detailApp]);

  const parsedDetailSkills: string[] = useMemo(() => {
    if (!detailApp?.application.documentsJson) return [];
    return parseDocumentsJson(detailApp.application.documentsJson).skills;
  }, [detailApp]);

  return (
    <div className="mx-auto max-w-[1360px] space-y-6 px-4 py-8 sm:px-6">
      {/* Header Bar */}
      <div className="card-surface flex flex-wrap items-center justify-between gap-4 p-6">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--brand-navy)] text-white">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-[var(--text-primary)]">{t.superAdminTitle}</h1>
            <p className="text-xs text-[var(--text-muted)]">
              Multi-Tenant SaaS Control Center · Active Public Portal Switching · Licensing & Platform Telemetry
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {mongoStatus?.configured && (
            <button
              type="button"
              disabled={mongoSyncBusy}
              onClick={handleQuickSyncMongo}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-[10px] border border-[#00684A] px-3.5 text-xs font-bold text-[#00684A] hover:bg-[#00684A]/10 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${mongoSyncBusy ? 'animate-spin' : ''}`} />
              <span>{lang === 'bn' ? '১-ক্লিক সিঙ্ক' : 'Sync MongoDB'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setMongoDialogOpen(true)}
            className={`inline-flex min-h-[42px] items-center gap-2 rounded-[10px] border px-4 text-xs font-semibold whitespace-nowrap ${
              mongoStatus?.configured && mongoStatus.status === 'connected'
                ? mongoStatus.persistent === false
                  ? 'border-amber-500/50 bg-amber-500/10 text-amber-800 hover:bg-amber-500/15'
                  : 'border-[#00684A]/40 bg-[#00684A]/10 text-[#00684A] hover:bg-[#00684A]/15'
                : 'border-[var(--border-hairline)] text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]'
            }`}
          >
            <Database className="h-3.5 w-3.5" />
            <span>
              {mongoStatus?.configured && mongoStatus.status === 'connected'
                ? mongoStatus.persistent === false
                  ? 'MongoDB Session Only'
                  : 'MongoDB Connected'
                : 'Connect MongoDB'}
            </span>
          </button>

          <button
            type="button"
            onClick={onPreviewPublicPortal}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-[10px] border border-[var(--border-hairline)] px-4 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] whitespace-nowrap"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Preview Live Portal</span>
          </button>

          {confirmReset ? (
            <div className="flex items-center gap-2 rounded-lg border border-[var(--status-danger)]/30 bg-[var(--status-danger)]/5 px-3 py-1.5 text-xs">
              <span className="font-medium text-[var(--status-danger)]">Reset all demo data?</span>
              <button
                type="button"
                disabled={busy}
                onClick={handleResetDemo}
                className="font-bold text-[var(--status-danger)] underline"
              >
                Confirm
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="text-[var(--text-muted)]"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-[10px] border border-[var(--border-hairline)] px-4 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset Demo Data</span>
            </button>
          )}

          <button
            type="button"
            onClick={openCreateModal}
            className="btn-primary inline-flex min-h-[42px] items-center gap-2 px-4 text-xs whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>Add Client Organization</span>
          </button>

          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-[10px] border border-[var(--border-hairline)] px-4 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>{t.signOut}</span>
          </button>
        </div>
      </div>

      {/* Netlify Ephemeral Persistence Alert */}
      {mongoStatus && mongoStatus.persistent === false && (
        <div className="card-surface flex flex-wrap items-center justify-between gap-3 border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-950">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-bold text-amber-900">
                {lang === 'bn'
                  ? 'Netlify অস্থায়ী সেশন সতর্কতা: ৫–১০ মিনিট পর রিসেট বন্ধ করতে Netlify-তে MONGODB_URI সেট করুন'
                  : 'Serverless Ephemeral Mode: Set MONGODB_URI in Netlify Environment Variables to make edits permanent'}
              </p>
              <p className="mt-0.5 text-amber-900/90">
                {lang === 'bn'
                  ? 'এখন সেভ করলে সরাসরি MongoDB-তে যাবে, তবে Netlify কনটেইনার ৫–১০ মিনিট পর রিস্টার্ট হলে URI আবার চাওয়া বন্ধ করতে Netlify → Environment variables-এ MONGODB_URI যোগ করে Redeploy করুন।'
                  : 'Edits save directly while active, but adding Key: MONGODB_URI in Netlify Site Configuration → Environment Variables and redeploying makes every organization, circular, and applicant permanent across server restarts.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMongoDialogOpen(true)}
            className="min-h-[36px] rounded-lg border border-amber-700/40 bg-white px-3 text-xs font-bold text-amber-900 hover:bg-amber-50"
          >
            {lang === 'bn' ? 'সেটআপ ও কপি গাইড' : 'Open Setup & Copy URI'}
          </button>
        </div>
      )}

      {/* Platform Executive KPI Row */}
      {platformStats && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="card-surface p-5">
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-muted)]">
              <span>Organizations</span>
              <Building2 className="h-4 w-4 text-[var(--brand-primary)]" />
            </div>
            <p className="mt-2 font-mono-tabular text-2xl font-bold text-[var(--text-primary)]">
              {platformStats.totalOrgs}
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              <span className="font-semibold text-[var(--status-success)]">
                {platformStats.activeSubs} Active
              </span>{' '}
              · {platformStats.suspendedSubs} Suspended
            </p>
          </div>

          <div className="card-surface p-5">
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-muted)]">
              <span>Platform Applicants</span>
              <Users className="h-4 w-4 text-[var(--brand-navy)]" />
            </div>
            <p className="mt-2 font-mono-tabular text-2xl font-bold text-[var(--text-primary)]">
              {platformStats.totalApplicants}
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              <span className="font-semibold text-[var(--status-success)]">
                {platformStats.totalVerified} Verified
              </span>{' '}
              · {platformStats.totalPending} Pending
            </p>
          </div>

          <div className="card-surface p-5">
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-muted)]">
              <span>Active Circulars</span>
              <Briefcase className="h-4 w-4 text-[var(--brand-primary)]" />
            </div>
            <p className="mt-2 font-mono-tabular text-2xl font-bold text-[var(--text-primary)]">
              {platformStats.totalActiveJobs}
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Across all client portals
            </p>
          </div>

          <div className="card-surface p-5">
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-muted)]">
              <span>Platform Fee Volume</span>
              <CreditCard className="h-4 w-4 text-[var(--status-success)]" />
            </div>
            <p className="mt-2 font-mono-tabular text-2xl font-bold text-[var(--text-primary)]">
              ৳{platformStats.totalRevenueBdt.toLocaleString()}
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Submitted & verified payments
            </p>
          </div>

          <div className="card-surface p-5">
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-muted)]">
              <span>Expiring ≤ 30 Days</span>
              <Activity className="h-4 w-4 text-[var(--status-warning)]" />
            </div>
            <p
              className={`mt-2 font-mono-tabular text-2xl font-bold ${
                platformStats.expiringSoonCount > 0
                  ? 'text-[var(--status-warning)]'
                  : 'text-[var(--text-primary)]'
              }`}
            >
              {platformStats.expiringSoonCount}
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Licenses needing renewal
            </p>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="card-surface flex flex-wrap items-center justify-between gap-3 p-2">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('orgs')}
            className={`min-h-[40px] rounded-lg px-4 text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'orgs'
                ? 'bg-[var(--brand-navy)] text-white'
                : 'text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]'
            }`}
          >
            Organizations & Portals ({orgs.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('circulars')}
            className={`min-h-[40px] rounded-lg px-4 text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'circulars'
                ? 'bg-[var(--brand-navy)] text-white'
                : 'text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]'
            }`}
          >
            Circulars Management ({globalJobs.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('feed')}
            className={`min-h-[40px] rounded-lg px-4 text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'feed'
                ? 'bg-[var(--brand-navy)] text-white'
                : 'text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]'
            }`}
          >
            Global Applications Feed ({recentGlobalApps.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('licensing')}
            className={`min-h-[40px] rounded-lg px-4 text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'licensing'
                ? 'bg-[var(--brand-navy)] text-white'
                : 'text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]'
            }`}
          >
            Subscription & Licensing Ledger
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`card-surface px-5 py-3.5 text-sm font-medium ${
            feedback.type === 'ok'
              ? 'border-[var(--status-success)]/30 text-[var(--status-success)]'
              : 'border-[var(--status-danger)]/30 text-[var(--status-danger)]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <div className="card-surface h-48 animate-pulse p-8" />
      ) : (
        <>
          {/* TAB 1: ORGANIZATIONS & PORTALS */}
          {activeTab === 'orgs' && (
            <div className="space-y-5">
              {/* Search & Status Filter */}
              <div className="card-surface flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="relative min-w-[240px] flex-1 max-w-md">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    type="text"
                    value={orgSearch}
                    onChange={(e) => setOrgSearch(e.target.value)}
                    placeholder="Search name, slug, subdomain, prefix, or admin..."
                    className="min-h-[40px] w-full rounded-lg border border-[var(--border-hairline)] pl-9 pr-3 text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'active', label: 'Active' },
                      { id: 'suspended', label: 'Suspended / Expired' },
                      { id: 'expiring', label: 'Expiring ≤ 30d' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setOrgFilter(f.id)}
                      className={`min-h-[38px] rounded-lg px-3.5 text-xs font-semibold whitespace-nowrap ${
                        orgFilter === f.id
                          ? 'bg-[var(--brand-primary)] text-white'
                          : 'border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredOrgs.length === 0 ? (
                <div className="card-surface p-10 text-center text-sm text-[var(--text-muted)]">
                  No organizations match the current search or filter.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
                  {filteredOrgs.map((org) => {
                    const isExpired = org.subscriptionExpiry < today;
                    const licenseOk = org.subscriptionStatus === 'Active' && !isExpired;
                    return (
                      <div
                        key={org.id}
                        className={`card-surface flex flex-col justify-between p-6 ${
                          org.isActivePublic ? 'ring-2 ring-[var(--brand-primary)]' : ''
                        }`}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-center gap-3">
                              <img
                                src={org.logoUrl}
                                alt={org.nameEn}
                                className="h-12 w-12 rounded-xl border border-[var(--border-hairline)] bg-white object-contain p-1"
                              />
                              <div>
                                <p className="text-sm font-bold text-[var(--text-primary)]">{org.nameEn}</p>
                                <p className="text-xs text-[var(--text-muted)]">{org.nameBn}</p>
                                <p className="mt-0.5 font-mono-tabular text-[11px] text-[var(--text-muted)]">
                                  /{org.slug} · {org.subdomain}
                                </p>
                              </div>
                            </div>
                          </div>

                          <div className="mt-4 space-y-2 border-t border-[var(--border-hairline)] pt-4 text-xs">
                            <div className="flex justify-between">
                              <span className="text-[var(--text-muted)]">Public Status:</span>
                              {org.isActivePublic ? (
                                <span className="inline-flex items-center gap-1 font-bold text-[var(--brand-primary)]">
                                  <Globe className="h-3.5 w-3.5" />
                                  Active Public Portal
                                </span>
                              ) : (
                                <span className="text-[var(--text-muted)]">Standby</span>
                              )}
                            </div>
                            <div className="flex justify-between">
                              <span className="text-[var(--text-muted)]">License:</span>
                              <span
                                className={`font-semibold ${
                                  licenseOk ? 'text-[var(--status-success)]' : 'text-[var(--status-danger)]'
                                }`}
                              >
                                {org.subscriptionStatus} · Exp {org.subscriptionExpiry}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-[var(--text-muted)]">Applicants:</span>
                              <span className="font-mono-tabular text-[var(--text-primary)]">
                                <span className="font-bold">{org.applicantCount ?? 0}</span> total ·{' '}
                                {org.verifiedCount ?? 0} verified · {org.pendingCount ?? 0} pending
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-[var(--text-muted)]">Circulars / Fee Volume:</span>
                              <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                                {org.activeJobCount ?? 0} open · ৳{(org.revenueBdt ?? 0).toLocaleString()}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-[var(--text-muted)]">ID Prefix / Fee:</span>
                              <span className="font-mono-tabular text-[var(--text-primary)]">
                                {org.idPrefix} · ৳{org.feeAmount}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-[var(--text-muted)]">Admin / Helpline:</span>
                              <span className="font-mono-tabular text-[var(--text-primary)]">
                                {org.adminUsername || 'admin'} · {org.helplinePhone}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="mt-5 space-y-2 border-t border-[var(--border-hairline)] pt-4">
                          {!org.isActivePublic ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleSetActivePublic(org.id)}
                              className="btn-primary flex w-full items-center justify-center gap-2 px-4 text-xs"
                            >
                              <CheckCircle2 className="h-4 w-4" />
                              <span>Set as Active Public Portal</span>
                            </button>
                          ) : (
                            <div className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-[10px] bg-[var(--brand-primary)]/10 text-xs font-bold text-[var(--brand-primary)]">
                              <Globe className="h-4 w-4" />
                              <span>Currently Serving Public Visitors</span>
                            </div>
                          )}

                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => openInspector(org.id)}
                              className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-[var(--border-hairline)] text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              <span>Inspect</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenTenantAdmin(org.id)}
                              className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-[var(--border-hairline)] text-xs font-semibold text-[var(--brand-navy)] hover:bg-[var(--surface-subtle)]"
                            >
                              <SlidersHorizontal className="h-3.5 w-3.5" />
                              <span>Org Admin</span>
                            </button>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openEditModal(org)}
                              className="flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-hairline)] text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              <span>Edit Settings & License</span>
                            </button>

                            {orgs.length > 1 && (
                              confirmDeleteId === org.id ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleDeleteOrg(org.id)}
                                  className="min-h-[38px] rounded-lg bg-[var(--status-danger)] px-3 text-xs font-bold text-white"
                                >
                                  Confirm
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(org.id)}
                                  className="min-h-[38px] rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-semibold text-[var(--status-danger)] hover:bg-[var(--status-danger)]/10"
                                  aria-label={`Delete ${org.nameEn}`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: GLOBAL APPLICATIONS FEED */}
          {activeTab === 'feed' && (
            <div className="space-y-4">
              <div className="card-surface flex flex-wrap items-center gap-3 p-4">
                <div className="relative min-w-[220px] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    type="text"
                    value={feedSearch}
                    onChange={(e) => setFeedSearch(e.target.value)}
                    placeholder="Filter by App ID, Name, TrxID, Mobile, or Position..."
                    className="min-h-[40px] w-full rounded-lg border border-[var(--border-hairline)] pl-9 pr-3 text-xs"
                  />
                </div>
                <select
                  value={feedTenantFilter}
                  onChange={(e) => setFeedTenantFilter(e.target.value)}
                  className="min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 text-xs font-medium"
                >
                  <option value="all">All Organizations</option>
                  {orgs.map((o) => (
                    <option key={o.id} value={String(o.id)}>
                      {o.nameEn}
                    </option>
                  ))}
                </select>
                <select
                  value={feedStatusFilter}
                  onChange={(e) => setFeedStatusFilter(e.target.value)}
                  className="min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 text-xs font-medium"
                >
                  <option value="all">All Statuses</option>
                  <option value="submitted_pending">Waiting / Pending</option>
                  <option value="payment_verifying">Payment Verifying</option>
                  <option value="verified">Approved / Verified</option>
                  <option value="rejected">Rejected</option>
                </select>
                <span className="font-mono-tabular text-xs font-medium text-[var(--text-muted)]">
                  {filteredFeed.length} / {recentGlobalApps.length}
                </span>
                <button
                  type="button"
                  onClick={() => void loadOrgs(true)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Refresh Live</span>
                </button>
              </div>

              <div className="card-surface overflow-x-auto">
                <table className="w-full min-w-[1060px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-subtle)] text-[var(--text-muted)]">
                      <th className="px-4 py-3 font-semibold">Application ID</th>
                      <th className="px-4 py-3 font-semibold">Organization</th>
                      <th className="px-4 py-3 font-semibold">Candidate (Masked NID)</th>
                      <th className="px-4 py-3 font-semibold">Circular</th>
                      <th className="px-4 py-3 font-semibold">Payment & Fee</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                      <th className="px-4 py-3 font-semibold text-right">Review & Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {filteredFeed.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-[var(--text-muted)]">
                          No submitted applications match these filters.
                        </td>
                      </tr>
                    ) : (
                      filteredFeed.map((app) => (
                        <tr key={app.id} className="hover:bg-[var(--surface-subtle)]/60">
                          <td className="px-4 py-3 font-mono-tabular font-bold text-[var(--text-primary)]">
                            {app.applicationCode || `#${app.id}`}
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-[var(--text-primary)]">{app.tenantNameEn}</p>
                            <p className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                              Prefix: {app.tenantPrefix}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-[var(--text-primary)]">{app.fullName || '—'}</p>
                            <p className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                              NID {app.nid || '—'} · {app.mobile || '—'}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-[var(--text-secondary)]">
                            {app.jobTitleEn || '—'}
                          </td>
                          <td className="px-4 py-3 font-mono-tabular">
                            <p className="font-semibold text-[var(--text-primary)]">
                              {app.paymentMethod || '—'} · ৳{app.feeAmount}
                            </p>
                            <p className="text-[11px] text-[var(--text-muted)]">
                              Trx: {app.trxId || '—'}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <span className={`font-bold uppercase ${statusTextColor(app.status)}`}>
                              {app.status === 'submitted_pending'
                                ? 'WAITING / PENDING'
                                : app.status === 'verified'
                                ? 'APPROVED / VERIFIED'
                                : app.status.replace('_', ' ')}
                            </span>
                            <p className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                              {app.submittedAt ? String(app.submittedAt).slice(0, 10) : '—'}
                            </p>
                            {(app.status === 'submitted_pending' || app.status === 'payment_verifying') &&
                              (app.waitingReason || app.waitingDuration) && (
                                <p className="mt-0.5 max-w-[180px] truncate text-[10px] font-medium text-amber-800">
                                  {[app.waitingReason, app.waitingDuration].filter(Boolean).join(' · ')}
                                </p>
                              )}
                            {app.examSeatPlan && (
                              <p className="mt-0.5 max-w-[170px] truncate text-[10px] font-medium text-[var(--brand-primary)]">
                                Seat: {app.examSeatPlan}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                disabled={detailLoading}
                                onClick={() => void handleOpenAppDetail(app.id)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--brand-primary)]/40 bg-[var(--brand-primary)]/5 px-2.5 text-[11px] font-bold text-[var(--brand-primary)] hover:bg-[var(--brand-primary)]/10 whitespace-nowrap shrink-0"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                <span>Details</span>
                              </button>
                              <button
                                type="button"
                                disabled={detailActionBusy || app.status === 'verified'}
                                onClick={() => void handleUpdateAppStatus(app.id, 'verified', 'approved')}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--status-success)]/40 px-2.5 text-[11px] font-semibold text-[var(--status-success)] hover:bg-[var(--status-success)]/10 disabled:opacity-45 whitespace-nowrap shrink-0"
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                <span>Approve</span>
                              </button>
                              <button
                                type="button"
                                disabled={detailActionBusy || app.status === 'submitted_pending'}
                                onClick={() =>
                                  void handleUpdateAppStatus(app.id, 'submitted_pending', 'verifying')
                                }
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-amber-500/40 px-2.5 text-[11px] font-semibold text-amber-700 hover:bg-amber-500/10 disabled:opacity-45 whitespace-nowrap shrink-0"
                              >
                                <Clock className="h-3 w-3" />
                                <span>Waiting</span>
                              </button>
                              <button
                                type="button"
                                disabled={detailActionBusy || app.status === 'rejected'}
                                onClick={() => void handleUpdateAppStatus(app.id, 'rejected', 'rejected')}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--status-danger)]/40 px-2.5 text-[11px] font-semibold text-[var(--status-danger)] hover:bg-[var(--status-danger)]/10 disabled:opacity-45 whitespace-nowrap shrink-0"
                              >
                                <XCircle className="h-3 w-3" />
                                <span>Reject</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onOpenTenantAdmin(app.tenantId)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 text-[11px] font-semibold text-[var(--brand-navy)] hover:bg-[var(--surface-subtle)] whitespace-nowrap shrink-0"
                              >
                                <SlidersHorizontal className="h-3 w-3" />
                                <span>Org Admin</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: SUBSCRIPTION & LICENSING LEDGER */}
          {activeTab === 'licensing' && (
            <div className="card-surface overflow-x-auto">
              <table className="w-full min-w-[920px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-subtle)] text-[var(--text-muted)]">
                    <th className="px-4 py-3 font-semibold">Organization</th>
                    <th className="px-4 py-3 font-semibold">License Status</th>
                    <th className="px-4 py-3 font-semibold">Expiry Date</th>
                    <th className="px-4 py-3 font-semibold">Countdown</th>
                    <th className="px-4 py-3 font-semibold">Usage & Fee Volume</th>
                    <th className="px-4 py-3 font-semibold text-right">Quick License Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {orgs.map((org) => {
                    const remaining = daysUntil(org.subscriptionExpiry);
                    const isActive = org.subscriptionStatus === 'Active';
                    return (
                      <tr key={org.id} className="hover:bg-[var(--surface-subtle)]/60">
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-2.5">
                            <img
                              src={org.logoUrl}
                              alt={org.nameEn}
                              className="h-8 w-8 rounded-lg border border-[var(--border-hairline)] bg-white object-contain p-0.5"
                            />
                            <div>
                              <p className="font-bold text-[var(--text-primary)]">{org.nameEn}</p>
                              <p className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                                {org.adminUsername || 'admin'} · /{org.slug}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`font-bold ${
                              isActive && remaining >= 0
                                ? 'text-[var(--status-success)]'
                                : 'text-[var(--status-danger)]'
                            }`}
                          >
                            {org.subscriptionStatus}
                          </span>
                          {org.isActivePublic && (
                            <p className="text-[11px] font-semibold text-[var(--brand-primary)]">
                              Active Public Portal
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3.5 font-mono-tabular font-semibold text-[var(--text-primary)]">
                          {org.subscriptionExpiry}
                        </td>
                        <td className="px-4 py-3.5 font-mono-tabular">
                          <span
                            className={`font-semibold ${
                              remaining < 0
                                ? 'text-[var(--status-danger)]'
                                : remaining <= 30
                                ? 'text-[var(--status-warning)]'
                                : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            {remaining < 0 ? `Expired ${Math.abs(remaining)}d ago` : `${remaining} days left`}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 font-mono-tabular text-[var(--text-secondary)]">
                          {org.applicantCount ?? 0} apps · {org.activeJobCount ?? 0} circulars · ৳
                          {(org.revenueBdt ?? 0).toLocaleString()}
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                handleQuickSubscription(
                                  org.id,
                                  { subscriptionStatus: isActive ? 'Suspended' : 'Active' },
                                  `${org.nameEn} subscription ${isActive ? 'suspended' : 'reactivated'}.`
                                )
                              }
                              className={`min-h-[34px] rounded-lg border px-2.5 text-[11px] font-semibold whitespace-nowrap ${
                                isActive
                                  ? 'border-[var(--status-danger)]/40 text-[var(--status-danger)] hover:bg-[var(--status-danger)]/10'
                                  : 'border-[var(--status-success)]/40 text-[var(--status-success)] hover:bg-[var(--status-success)]/10'
                              }`}
                            >
                              {isActive ? 'Suspend' : 'Activate'}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                const nextExpiry = addDaysToIso(org.subscriptionExpiry, 30);
                                handleQuickSubscription(
                                  org.id,
                                  { subscriptionStatus: 'Active', subscriptionExpiry: nextExpiry },
                                  `${org.nameEn} extended +30 days to ${nextExpiry}.`
                                );
                              }}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] whitespace-nowrap"
                            >
                              <CalendarPlus className="h-3 w-3" />
                              <span>+30d</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                const nextExpiry = addDaysToIso(org.subscriptionExpiry, 365);
                                handleQuickSubscription(
                                  org.id,
                                  { subscriptionStatus: 'Active', subscriptionExpiry: nextExpiry },
                                  `${org.nameEn} renewed +1 year to ${nextExpiry}.`
                                );
                              }}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 text-[11px] font-semibold text-[var(--brand-primary)] hover:bg-[var(--surface-subtle)] whitespace-nowrap"
                            >
                              <CalendarPlus className="h-3 w-3" />
                              <span>+1 Yr</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(org)}
                              className="min-h-[34px] rounded-lg border border-[var(--border-hairline)] px-2.5 text-[11px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]"
                            >
                              Edit
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* TAB 4: GLOBAL CIRCULARS MANAGEMENT (UNLIMITED) */}
          {activeTab === 'circulars' && (
            <div className="space-y-4">
              <div className="card-surface flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex flex-wrap flex-1 items-center gap-3">
                  <div className="relative min-w-[220px] flex-1 max-w-sm">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                    <input
                      type="text"
                      value={jobSearch}
                      onChange={(e) => setJobSearch(e.target.value)}
                      placeholder="Search code, position, department..."
                      className="min-h-[40px] w-full rounded-lg border border-[var(--border-hairline)] pl-9 pr-3 text-xs"
                    />
                  </div>
                  <select
                    value={jobTenantFilter}
                    onChange={(e) => setJobTenantFilter(e.target.value)}
                    className="min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 text-xs font-medium"
                  >
                    <option value="all">All Organizations</option>
                    {orgs.map((o) => (
                      <option key={o.id} value={String(o.id)}>
                        {o.nameEn}
                      </option>
                    ))}
                  </select>
                  <select
                    value={jobStatusFilter}
                    onChange={(e) => setJobStatusFilter(e.target.value as 'all' | CircularStatus)}
                    className="min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 text-xs font-medium"
                  >
                    <option value="all">All Statuses</option>
                    <option value="active">Active (Live)</option>
                    <option value="paused">Paused</option>
                    <option value="inactive">Deactivated</option>
                  </select>
                </div>

                {orgs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const defaultTenantId =
                        jobTenantFilter !== 'all'
                          ? Number(jobTenantFilter)
                          : orgs.find((o) => o.isActivePublic)?.id || orgs[0].id;
                      openCreateOrgJob(defaultTenantId);
                    }}
                    className="btn-primary inline-flex min-h-[40px] items-center gap-2 px-4 text-xs whitespace-nowrap"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Add New Circular</span>
                  </button>
                )}
              </div>

              <div className="card-surface overflow-x-auto">
                <table className="w-full min-w-[960px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-subtle)] text-[var(--text-muted)]">
                      <th className="px-4 py-3 font-semibold">Code</th>
                      <th className="px-4 py-3 font-semibold">Organization</th>
                      <th className="px-4 py-3 font-semibold">Position & Department</th>
                      <th className="px-4 py-3 font-semibold">Vacancies / Apps</th>
                      <th className="px-4 py-3 font-semibold">Deadline</th>
                      <th className="px-4 py-3 font-semibold">Circular State</th>
                      <th className="px-4 py-3 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {filteredGlobalJobs.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-10 text-center text-[var(--text-muted)]">
                          No job circulars match the current filter.
                        </td>
                      </tr>
                    ) : (
                      filteredGlobalJobs.map((j) => {
                        const cStatus: CircularStatus =
                          j.circularStatus || (j.isActive ? 'active' : 'paused');
                        return (
                          <tr key={j.id}>
                            <td className="px-4 py-3 font-mono-tabular font-bold text-[var(--brand-primary)]">
                              {j.code}
                            </td>
                            <td className="px-4 py-3 font-medium text-[var(--text-secondary)]">
                              {j.tenantNameEn || `Org #${j.tenantId}`}
                            </td>
                            <td className="px-4 py-3">
                              <p className="font-bold text-[var(--text-primary)]">{j.titleEn}</p>
                              <p className="text-[11px] text-[var(--text-muted)]">{j.departmentEn}</p>
                            </td>
                            <td className="px-4 py-3 font-mono-tabular">
                              <span className="font-semibold">{j.vacancies}</span> seats ·{' '}
                              <span className="font-bold text-[var(--text-primary)]">
                                {j.applicantCount ?? 0}
                              </span>{' '}
                              apps
                            </td>
                            <td className="px-4 py-3 font-mono-tabular">{j.deadlineDate}</td>
                            <td className="px-4 py-3">
                              <div className="inline-flex overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-0.5">
                                {(
                                  [
                                    { id: 'active', label: 'Active', activeCls: 'bg-[var(--status-success)] text-white' },
                                    { id: 'paused', label: 'Paused', activeCls: 'bg-amber-600 text-white' },
                                    { id: 'inactive', label: 'Deactivated', activeCls: 'bg-slate-600 text-white' },
                                  ] as const
                                ).map((st) => (
                                  <button
                                    key={st.id}
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleOrgJobStatusChange(j.tenantId, j.id, st.id)}
                                    className={`min-h-[30px] rounded-md px-2.5 text-[11px] font-semibold transition-colors ${
                                      cStatus === st.id
                                        ? st.activeCls
                                        : 'text-[var(--text-secondary)] hover:bg-[var(--surface-card)]'
                                    }`}
                                  >
                                    {st.label}
                                  </button>
                                ))}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditOrgJob(j.tenantId, j)}
                                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
                                >
                                  <Edit3 className="h-3 w-3" />
                                  <span>Edit</span>
                                </button>
                                {confirmDeleteJobId === j.id ? (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handleDeleteOrgJob(j.tenantId, j.id, true)}
                                      className="min-h-[32px] rounded-lg bg-[var(--status-danger)] px-2.5 text-[11px] font-bold text-white"
                                    >
                                      Confirm
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteJobId(null)}
                                      className="min-h-[32px] rounded-lg border border-[var(--border-hairline)] px-2 text-[11px]"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => setConfirmDeleteJobId(j.id)}
                                    className="min-h-[32px] rounded-lg border border-[var(--border-hairline)] px-2.5 text-[11px] text-[var(--status-danger)] hover:bg-[var(--status-danger)]/10"
                                    aria-label={`Delete ${j.code}`}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Organization Inspector Modal */}
      {(inspectorLoading || inspectorData) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="card-surface max-h-[90vh] w-full max-w-4xl overflow-y-auto p-6">
            {inspectorLoading && !inspectorData ? (
              <div className="py-12 text-center text-sm text-[var(--text-muted)]">
                Loading organization overview...
              </div>
            ) : (
              inspectorData && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-4">
                    <div className="flex items-center gap-3">
                      <img
                        src={inspectorData.tenant.logoUrl}
                        alt={inspectorData.tenant.nameEn}
                        className="h-12 w-12 rounded-xl border border-[var(--border-hairline)] bg-white object-contain p-1"
                      />
                      <div>
                        <h2 className="text-lg font-bold text-[var(--text-primary)]">
                          {inspectorData.tenant.nameEn}
                        </h2>
                        <p className="text-xs text-[var(--text-muted)]">
                          {inspectorData.tenant.nameBn} · /{inspectorData.tenant.slug} ·{' '}
                          {inspectorData.tenant.subdomain}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const tid = inspectorData.tenant.id;
                          setInspectorData(null);
                          onOpenTenantAdmin(tid);
                        }}
                        className="btn-primary inline-flex min-h-[40px] items-center gap-1.5 px-4 text-xs"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        <span>Open Org Admin Console</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setInspectorData(null)}
                        className="min-h-[40px] min-w-[40px] rounded-lg p-2 text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]"
                      >
                        <X className="h-5 w-5" />
                      </button>
                    </div>
                  </div>

                  {/* Summary Stats */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                      <p className="text-[11px] font-semibold text-[var(--text-muted)]">Total Apps</p>
                      <p className="mt-1 font-mono-tabular text-xl font-bold">
                        {inspectorData.summary.totalApps}
                      </p>
                    </div>
                    <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                      <p className="text-[11px] font-semibold text-[var(--text-muted)]">Verified</p>
                      <p className="mt-1 font-mono-tabular text-xl font-bold text-[var(--status-success)]">
                        {inspectorData.summary.verifiedApps}
                      </p>
                    </div>
                    <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                      <p className="text-[11px] font-semibold text-[var(--text-muted)]">Pending Review</p>
                      <p className="mt-1 font-mono-tabular text-xl font-bold text-[var(--status-warning)]">
                        {inspectorData.summary.pendingApps}
                      </p>
                    </div>
                    <div className="rounded-lg border border-[var(--border-hairline)] p-3">
                      <p className="text-[11px] font-semibold text-[var(--text-muted)]">Rejected</p>
                      <p className="mt-1 font-mono-tabular text-xl font-bold text-[var(--status-danger)]">
                        {inspectorData.summary.rejectedApps}
                      </p>
                    </div>
                  </div>

                  {/* Payment Gateways */}
                  <div>
                    <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      Configured Payment Gateways ({inspectorData.gateways.length})
                    </h3>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {inspectorData.gateways.map((gw, idx) => (
                        <div
                          key={gw.id || idx}
                          className="flex items-center justify-between rounded-lg border border-[var(--border-hairline)] px-3.5 py-2.5 text-xs"
                        >
                          <div>
                            <p className="font-bold text-[var(--text-primary)]">{gw.method}</p>
                            <p className="text-[11px] text-[var(--text-muted)]">{gw.accountType}</p>
                          </div>
                          <div className="text-right font-mono-tabular">
                            <p className="font-semibold text-[var(--text-primary)]">{gw.accountNumber}</p>
                            <p
                              className={`text-[11px] font-semibold ${
                                gw.isActive !== false
                                  ? 'text-[var(--status-success)]'
                                  : 'text-[var(--text-muted)]'
                              }`}
                            >
                              {gw.isActive !== false ? 'Active' : 'Disabled'}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Job Circulars (Unlimited + 3-State Status Controls) */}
                  <div>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        Circulars ({inspectorData.jobs.length}) · Unlimited
                      </h3>
                      <button
                        type="button"
                        onClick={() => openCreateOrgJob(inspectorData.tenant.id)}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[var(--brand-primary)] px-3 text-xs font-bold text-white hover:opacity-95"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Add Circular</span>
                      </button>
                    </div>
                    <div className="overflow-x-auto rounded-lg border border-[var(--border-hairline)]">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-subtle)] text-[var(--text-muted)]">
                            <th className="px-3 py-2 font-semibold">Code</th>
                            <th className="px-3 py-2 font-semibold">Position</th>
                            <th className="px-3 py-2 font-semibold">Vacancies</th>
                            <th className="px-3 py-2 font-semibold">Applicants</th>
                            <th className="px-3 py-2 font-semibold">Deadline</th>
                            <th className="px-3 py-2 font-semibold">Status</th>
                            <th className="px-3 py-2 font-semibold text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-hairline)]">
                          {inspectorData.jobs.map((j) => {
                            const cStatus: CircularStatus =
                              j.circularStatus || (j.isActive ? 'active' : 'paused');
                            return (
                              <tr key={j.id}>
                                <td className="px-3 py-2 font-mono-tabular font-semibold">{j.code}</td>
                                <td className="px-3 py-2 font-medium">{j.titleEn}</td>
                                <td className="px-3 py-2 font-mono-tabular">{j.vacancies}</td>
                                <td className="px-3 py-2 font-mono-tabular font-bold">{j.applicantCount}</td>
                                <td className="px-3 py-2 font-mono-tabular">{j.deadlineDate}</td>
                                <td className="px-3 py-2">
                                  <select
                                    disabled={busy}
                                    value={cStatus}
                                    onChange={(e) =>
                                      handleOrgJobStatusChange(
                                        inspectorData.tenant.id,
                                        j.id,
                                        e.target.value as CircularStatus
                                      )
                                    }
                                    className={`min-h-[30px] rounded border px-2 text-[11px] font-bold ${
                                      cStatus === 'active'
                                        ? 'border-[var(--status-success)]/40 bg-[var(--status-success)]/10 text-[var(--status-success)]'
                                        : cStatus === 'paused'
                                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-800'
                                        : 'border-slate-400/40 bg-slate-100 text-slate-600'
                                    }`}
                                  >
                                    <option value="active">Active</option>
                                    <option value="paused">Paused</option>
                                    <option value="inactive">Deactivated</option>
                                  </select>
                                </td>
                                <td className="px-3 py-2 text-right">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => openEditOrgJob(inspectorData.tenant.id, j)}
                                      className="min-h-[30px] rounded border border-[var(--border-hairline)] px-2 text-[11px] font-semibold hover:bg-[var(--surface-subtle)]"
                                    >
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handleDeleteOrgJob(inspectorData.tenant.id, j.id)}
                                      className="min-h-[30px] rounded border border-[var(--border-hairline)] px-2 text-[11px] text-[var(--status-danger)] hover:bg-[var(--status-danger)]/10"
                                      aria-label={`Delete ${j.code}`}
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Recent Applicants */}
                  <div>
                    <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      Recent Applicants ({inspectorData.recentApps.length})
                    </h3>
                    <div className="overflow-x-auto rounded-lg border border-[var(--border-hairline)]">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-[var(--border-hairline)] bg-[var(--surface-subtle)] text-[var(--text-muted)]">
                            <th className="px-3 py-2 font-semibold">App ID</th>
                            <th className="px-3 py-2 font-semibold">Name</th>
                            <th className="px-3 py-2 font-semibold">Masked NID</th>
                            <th className="px-3 py-2 font-semibold">Payment / TrxID</th>
                            <th className="px-3 py-2 font-semibold">Status</th>
                            <th className="px-3 py-2 text-right font-semibold">Review</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-hairline)]">
                          {inspectorData.recentApps.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="px-3 py-4 text-center text-[var(--text-muted)]">
                                No applications yet.
                              </td>
                            </tr>
                          ) : (
                            inspectorData.recentApps.map((a) => (
                              <tr key={a.id}>
                                <td className="px-3 py-2 font-mono-tabular font-semibold">
                                  {a.applicationCode || `Draft #${a.id}`}
                                </td>
                                <td className="px-3 py-2">{a.fullName || '—'}</td>
                                <td className="px-3 py-2 font-mono-tabular">{a.nid || '—'}</td>
                                <td className="px-3 py-2 font-mono-tabular">
                                  {a.paymentMethod || '—'} {a.trxId ? `· ${a.trxId}` : ''}
                                </td>
                                <td className={`px-3 py-2 font-bold uppercase ${statusTextColor(a.status)}`}>
                                  {a.status.replace('_', ' ')}
                                </td>
                                <td className="px-3 py-2 text-right">
                                  <button
                                    type="button"
                                    disabled={detailLoading}
                                    onClick={() => void handleOpenAppDetail(a.id)}
                                    className="inline-flex min-h-[30px] items-center gap-1 rounded border border-[var(--border-hairline)] px-2.5 text-[11px] font-semibold text-[var(--brand-primary)] hover:bg-[var(--surface-subtle)] whitespace-nowrap"
                                  >
                                    <Eye className="h-3 w-3" />
                                    <span>Details</span>
                                  </button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )
            )}
          </div>
        </div>
      )}

      {/* Create / Edit Client Organization Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="card-surface max-h-[92vh] w-full max-w-3xl overflow-y-auto p-6">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <div className="flex items-center gap-2">
                <Building2 className="h-5 w-5 text-[var(--brand-primary)]" />
                <h2 className="text-lg font-bold text-[var(--text-primary)]">
                  {form.id ? 'Edit Client Organization & License' : 'Provision New Client Organization'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-h-[40px] min-w-[40px] rounded-lg p-2 text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveOrg} className="mt-4 space-y-5">
              {/* Section 1: Identity & Routing */}
              <div className="space-y-3">
                <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  1. Identity & Routing
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Name (English) *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.nameEn}
                      onChange={(e) => setForm({ ...form, nameEn: e.target.value })}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Name (বাংলা) *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.nameBn}
                      onChange={(e) => setForm({ ...form, nameBn: e.target.value })}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      URL Slug (e.g. xyz-corp) *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.slug}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''),
                        })
                      }
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Subdomain *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.subdomain}
                      onChange={(e) => setForm({ ...form, subdomain: e.target.value })}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Tagline (English) *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.taglineEn}
                      onChange={(e) => setForm({ ...form, taglineEn: e.target.value })}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Tagline (বাংলা) *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.taglineBn}
                      onChange={(e) => setForm({ ...form, taglineBn: e.target.value })}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                    />
                  </div>
                </div>
              </div>

              {/* Section 2: Branding, Assets & Theme */}
              <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
                <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  2. Branding, Visual Assets & Theme Colors
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Organization Logo
                    </label>
                    <div className="flex items-center gap-3">
                      <img
                        src={form.logoUrl}
                        alt="Logo"
                        className="h-11 w-11 rounded-lg border border-[var(--border-hairline)] object-contain"
                      />
                      <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-semibold hover:bg-[var(--surface-subtle)]">
                        <Upload className="h-3.5 w-3.5" />
                        <span>Upload Logo</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleImageUpload('logoUrl', f);
                          }}
                          className="sr-only"
                        />
                      </label>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Hero Cover Image
                    </label>
                    <div className="flex items-center gap-3">
                      <img
                        src={form.coverImageUrl}
                        alt="Cover"
                        className="h-11 w-16 rounded-lg border border-[var(--border-hairline)] object-cover"
                      />
                      <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-semibold hover:bg-[var(--surface-subtle)]">
                        <Upload className="h-3.5 w-3.5" />
                        <span>Upload Cover</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleImageUpload('coverImageUrl', f);
                          }}
                          className="sr-only"
                        />
                      </label>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Primary Accent Color
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={form.primaryColor}
                        onChange={(e) => setForm({ ...form, primaryColor: e.target.value })}
                        className="h-[42px] w-14 cursor-pointer rounded-lg border border-[var(--border-hairline)] p-1"
                      />
                      <input
                        type="text"
                        value={form.primaryColor}
                        onChange={(e) => setForm({ ...form, primaryColor: e.target.value })}
                        className="min-h-[42px] flex-1 rounded-lg border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Secondary Navy / Dark Color
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={form.navyColor}
                        onChange={(e) => setForm({ ...form, navyColor: e.target.value })}
                        className="h-[42px] w-14 cursor-pointer rounded-lg border border-[var(--border-hairline)] p-1"
                      />
                      <input
                        type="text"
                        value={form.navyColor}
                        onChange={(e) => setForm({ ...form, navyColor: e.target.value })}
                        className="min-h-[42px] flex-1 rounded-lg border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 3: Contact & Recruitment Defaults */}
              <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
                <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  3. Helpline & Recruitment Parameters
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Helpline Phone *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.helplinePhone}
                      onChange={(e) => setForm({ ...form, helplinePhone: e.target.value })}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Helpline Email *
                    </label>
                    <input
                      type="email"
                      required
                      value={form.helplineEmail}
                      onChange={(e) => setForm({ ...form, helplineEmail: e.target.value })}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Default Deadline Days *
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={180}
                      required
                      value={form.deadlineDays}
                      onChange={(e) => setForm({ ...form, deadlineDays: Number(e.target.value) })}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Head Office Address *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.address}
                      onChange={(e) => setForm({ ...form, address: e.target.value })}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      ID Prefix & Fee (BDT)
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        required
                        maxLength={6}
                        value={form.idPrefix}
                        onChange={(e) =>
                          setForm({ ...form, idPrefix: e.target.value.toUpperCase() })
                        }
                        className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-2 font-mono-tabular text-sm uppercase"
                      />
                      <input
                        type="number"
                        required
                        value={form.feeAmount}
                        onChange={(e) =>
                          setForm({ ...form, feeAmount: Number(e.target.value) })
                        }
                        className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-2 font-mono-tabular text-sm"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Contact Window Notice (English) *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.contactWindowEn}
                      onChange={(e) => setForm({ ...form, contactWindowEn: e.target.value })}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Contact Window Notice (বাংলা) *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.contactWindowBn}
                      onChange={(e) => setForm({ ...form, contactWindowBn: e.target.value })}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                    />
                  </div>
                </div>
              </div>

              {/* Section 4: Subscription & Client Admin Credentials */}
              <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
                <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  4. Subscription Licensing & Client Admin Credentials
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Subscription Status
                    </label>
                    <select
                      value={form.subscriptionStatus}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          subscriptionStatus: e.target.value as 'Active' | 'Suspended',
                        })
                      }
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 text-sm"
                    >
                      <option value="Active">Active</option>
                      <option value="Suspended">Suspended</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Subscription Expiry Date *
                    </label>
                    <input
                      type="date"
                      required
                      value={form.subscriptionExpiry}
                      onChange={(e) => setForm({ ...form, subscriptionExpiry: e.target.value })}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Client Admin Username *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.adminUsername}
                      onChange={(e) => setForm({ ...form, adminUsername: e.target.value })}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      {form.id ? 'Reset Admin Password (optional)' : 'Client Admin Password *'}
                    </label>
                    <input
                      type="password"
                      required={!form.id}
                      placeholder={form.id ? 'Leave blank to keep existing' : 'Min 4 characters'}
                      value={form.adminPassword}
                      onChange={(e) => setForm({ ...form, adminPassword: e.target.value })}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                    />
                  </div>
                </div>

                <label className="flex min-h-[42px] cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={form.isActivePublic}
                    onChange={(e) => setForm({ ...form, isActivePublic: e.target.checked })}
                    className="h-4 w-4 accent-[var(--brand-primary)]"
                  />
                  <span>Set immediately as Active Public Portal on homepage (/)</span>
                </label>

                <div className="grid grid-cols-1 gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-3 sm:grid-cols-2">
                  <label className="flex min-h-[40px] cursor-pointer items-center gap-2.5 text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={form.poweredByEnabled}
                      onChange={(e) => setForm({ ...form, poweredByEnabled: e.target.checked })}
                      className="h-4 w-4 accent-[var(--brand-primary)]"
                    />
                    <span>Show Sticky Trust Badge (Bottom-Right)</span>
                  </label>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[var(--text-muted)]">
                      Sticky Trust Badge Label (e.g. Powered by AB Bank)
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={form.poweredByText}
                      onChange={(e) => setForm({ ...form, poweredByText: e.target.value })}
                      placeholder={form.nameEn ? `Powered by ${form.nameEn}` : 'Powered by AB Bank'}
                      className="min-h-[38px] w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 text-xs font-semibold"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-[var(--border-hairline)] pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-4 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button type="submit" disabled={busy} className="btn-primary px-6 text-xs">
                  {busy ? 'Saving...' : form.id ? 'Update Organization' : 'Create Organization'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Super Admin Create / Edit Circular Modal */}
      {orgJobModalOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/65 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="card-surface max-h-[92vh] w-full max-w-2xl overflow-y-auto p-6">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <h3 className="text-lg font-bold text-[var(--text-primary)]">
                {orgJobForm.id ? 'Edit Organization Circular' : 'Publish New Organization Circular'}
              </h3>
              <button
                type="button"
                onClick={() => setOrgJobModalOpen(false)}
                className="min-h-[38px] min-w-[38px] rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveOrgJob} className="mt-4 space-y-4">
              {orgJobError && (
                <p className="rounded-lg bg-[var(--status-danger)]/10 p-3 text-xs font-semibold text-[var(--status-danger)]">
                  {orgJobError}
                </p>
              )}
              {!orgJobForm.id && orgs.length > 0 && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                    Target Organization Portal
                  </label>
                  <select
                    value={orgJobTenantId || orgs[0]?.id}
                    onChange={(e) => setOrgJobTenantId(Number(e.target.value))}
                    className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 text-sm font-semibold"
                  >
                    {orgs.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.nameEn} ({o.idPrefix})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <input
                  type="text"
                  required
                  placeholder="Code (e.g. AB-2026-04)"
                  value={orgJobForm.code}
                  onChange={(e) => setOrgJobForm({ ...orgJobForm, code: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                />
                <input
                  type="number"
                  required
                  min={1}
                  placeholder="Vacancies"
                  value={orgJobForm.vacancies}
                  onChange={(e) => setOrgJobForm({ ...orgJobForm, vacancies: Number(e.target.value) })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                />
                <input
                  type="date"
                  required
                  value={orgJobForm.deadlineDate}
                  onChange={(e) => setOrgJobForm({ ...orgJobForm, deadlineDate: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                />
                <select
                  value={orgJobForm.circularStatus}
                  onChange={(e) =>
                    setOrgJobForm({ ...orgJobForm, circularStatus: e.target.value as CircularStatus })
                  }
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 text-sm font-semibold"
                >
                  <option value="active">Status: Active</option>
                  <option value="paused">Status: Paused</option>
                  <option value="inactive">Status: Deactivated</option>
                </select>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  required
                  placeholder="Position Title (English)"
                  value={orgJobForm.titleEn}
                  onChange={(e) => setOrgJobForm({ ...orgJobForm, titleEn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Position Title (বাংলা)"
                  value={orgJobForm.titleBn}
                  onChange={(e) => setOrgJobForm({ ...orgJobForm, titleBn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Department (English)"
                  value={orgJobForm.departmentEn}
                  onChange={(e) => setOrgJobForm({ ...orgJobForm, departmentEn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Department (বাংলা)"
                  value={orgJobForm.departmentBn}
                  onChange={(e) => setOrgJobForm({ ...orgJobForm, departmentBn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Education Requirement (English)"
                  value={orgJobForm.educationReqEn}
                  onChange={(e) => setOrgJobForm({ ...orgJobForm, educationReqEn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Education Requirement (বাংলা)"
                  value={orgJobForm.educationReqBn}
                  onChange={(e) => setOrgJobForm({ ...orgJobForm, educationReqBn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Experience Requirement (English)"
                  value={orgJobForm.experienceReqEn}
                  onChange={(e) => setOrgJobForm({ ...orgJobForm, experienceReqEn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Experience Requirement (বাংলা)"
                  value={orgJobForm.experienceReqBn}
                  onChange={(e) => setOrgJobForm({ ...orgJobForm, experienceReqBn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Age Limit (English)"
                  value={orgJobForm.ageLimitEn}
                  onChange={(e) => setOrgJobForm({ ...orgJobForm, ageLimitEn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Age Limit (বাংলা)"
                  value={orgJobForm.ageLimitBn}
                  onChange={(e) => setOrgJobForm({ ...orgJobForm, ageLimitBn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Salary Range (English)"
                  value={orgJobForm.salaryRangeEn}
                  onChange={(e) => setOrgJobForm({ ...orgJobForm, salaryRangeEn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Salary Range (বাংলা)"
                  value={orgJobForm.salaryRangeBn}
                  onChange={(e) => setOrgJobForm({ ...orgJobForm, salaryRangeBn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <textarea
                  rows={2}
                  required
                  placeholder="Circular Summary (English)"
                  value={orgJobForm.circularSummaryEn}
                  onChange={(e) => setOrgJobForm({ ...orgJobForm, circularSummaryEn: e.target.value })}
                  className="rounded-lg border border-[var(--border-hairline)] p-2.5 text-sm sm:col-span-2"
                />
                <textarea
                  rows={2}
                  required
                  placeholder="Circular Summary (বাংলা)"
                  value={orgJobForm.circularSummaryBn}
                  onChange={(e) => setOrgJobForm({ ...orgJobForm, circularSummaryBn: e.target.value })}
                  className="rounded-lg border border-[var(--border-hairline)] p-2.5 text-sm sm:col-span-2"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-[var(--border-hairline)] pt-3">
                <button
                  type="button"
                  onClick={() => setOrgJobModalOpen(false)}
                  className="min-h-[40px] rounded-lg border border-[var(--border-hairline)] px-4 text-xs"
                >
                  Cancel
                </button>
                <button type="submit" disabled={busy} className="btn-primary px-5 text-xs">
                  {busy ? 'Saving...' : orgJobForm.id ? 'Update Circular' : 'Publish Circular'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Super Admin Applicant Detail, Decrypted Documents & Status Action Modal */}
      {detailApp && (
        <div
          className="fixed inset-0 z-[55] flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="card-surface max-h-[92vh] w-full max-w-3xl overflow-y-auto p-6">
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
              <div>
                <p className="font-mono-tabular text-xs font-bold text-[var(--brand-primary)]">
                  {detailApp.application.applicationCode || `DRAFT #${detailApp.application.id}`} ·{' '}
                  {detailApp.application.status.toUpperCase()}
                </p>
                <h3 className="text-lg font-bold text-[var(--text-primary)]">
                  {detailApp.application.fullName || 'Unnamed Applicant'}
                </h3>
                {(detailApp.application.tenantNameEn || detailApp.application.jobTitleEn) && (
                  <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                    {detailApp.application.tenantNameEn}
                    {detailApp.application.jobTitleEn ? ` · ${detailApp.application.jobTitleEn}` : ''}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDetailApp(null)}
                className="min-h-[40px] min-w-[40px] rounded-lg p-2 text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-5 text-sm">
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/40 p-4 text-xs sm:grid-cols-3">
                <div>
                  <span className="text-[var(--text-muted)]">Father&apos;s Name</span>
                  <p className="font-semibold">{detailApp.application.fatherName || '—'}</p>
                </div>
                <div>
                  <span className="text-[var(--text-muted)]">Mother&apos;s Name</span>
                  <p className="font-semibold">{detailApp.application.motherName || '—'}</p>
                </div>
                <div>
                  <span className="text-[var(--text-muted)]">NID</span>
                  <p className="font-mono-tabular font-semibold">{detailApp.application.nid || '—'}</p>
                </div>
                <div>
                  <span className="text-[var(--text-muted)]">Mobile</span>
                  <p className="font-mono-tabular font-semibold">{detailApp.application.mobile || '—'}</p>
                </div>
                <div>
                  <span className="text-[var(--text-muted)]">District</span>
                  <p className="font-semibold">{detailApp.application.district || '—'}</p>
                </div>
                <div>
                  <span className="text-[var(--text-muted)]">DOB</span>
                  <p className="font-mono-tabular font-semibold">{detailApp.application.dob || '—'}</p>
                </div>
                <div>
                  <span className="text-[var(--text-muted)]">Payment & TrxID</span>
                  <p className="font-mono-tabular font-semibold text-[var(--brand-primary)]">
                    {detailApp.application.paymentMethod || '—'} · {detailApp.application.trxId || '—'}
                  </p>
                </div>
                <div>
                  <span className="text-[var(--text-muted)]">Sender Number</span>
                  <p className="font-mono-tabular font-semibold">
                    {detailApp.application.senderNumber || '—'}
                  </p>
                </div>
                <div>
                  <span className="text-[var(--text-muted)]">Email</span>
                  <p className="truncate font-medium">{detailApp.application.email || '—'}</p>
                </div>
                {detailApp.application.presentAddress && (
                  <div className="col-span-2 sm:col-span-3">
                    <span className="text-[var(--text-muted)]">Present Address</span>
                    <p className="font-medium">{detailApp.application.presentAddress}</p>
                  </div>
                )}
                {detailApp.application.expectedSalary && (
                  <div>
                    <span className="text-[var(--text-muted)]">Expected Salary</span>
                    <p className="font-mono-tabular font-semibold">
                      {detailApp.application.expectedSalary}
                    </p>
                  </div>
                )}
              </div>

              {parsedDetailEducation.length > 0 && (
                <div>
                  <p className="mb-2 text-xs font-bold text-[var(--text-primary)]">
                    Academic Qualifications ({parsedDetailEducation.length})
                  </p>
                  <div className="divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-hairline)] text-xs">
                    {parsedDetailEducation.map((edu, idx) => (
                      <div key={edu.id || idx} className="flex flex-wrap justify-between gap-2 p-3">
                        <div>
                          <p className="font-bold text-[var(--text-primary)]">
                            {edu.degree} ({edu.subject})
                          </p>
                          <p className="text-[var(--text-muted)]">{edu.institution}</p>
                        </div>
                        <div className="text-right font-mono-tabular">
                          <p className="font-semibold text-[var(--brand-primary)]">{edu.result}</p>
                          <p className="text-[var(--text-muted)]">Year: {edu.passingYear}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {parsedDetailExperience.length > 0 && (
                <div>
                  <p className="mb-2 text-xs font-bold text-[var(--text-primary)]">
                    Work Experience ({parsedDetailExperience.length})
                  </p>
                  <div className="divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-hairline)] text-xs">
                    {parsedDetailExperience.map((exp, idx) => (
                      <div key={exp.id || idx} className="p-3">
                        <div className="flex justify-between gap-2">
                          <span className="font-bold text-[var(--text-primary)]">
                            {exp.designation} — {exp.organization}
                          </span>
                          <span className="font-mono-tabular text-[var(--text-muted)]">
                            {exp.startDate} – {exp.endDate}
                          </span>
                        </div>
                        {exp.responsibilities && (
                          <p className="mt-1 text-[var(--text-secondary)]">{exp.responsibilities}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {parsedDetailSkills.length > 0 && (
                <div>
                  <p className="mb-2 text-xs font-bold text-[var(--text-primary)]">
                    Candidate Skills ({parsedDetailSkills.length})
                  </p>
                  <div className="flex flex-wrap gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/35 p-3">
                    {parsedDetailSkills.map((skill) => (
                      <span
                        key={skill}
                        className="rounded-lg border border-[var(--border-hairline)] bg-white px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)]"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {detailApp.documents.length > 0 && (
                <div>
                  <p className="mb-2 text-xs font-bold text-[var(--text-primary)]">
                    AES-256 Decrypted Documents ({detailApp.documents.length})
                  </p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {detailApp.documents.map((doc) => {
                      const docLabels: Record<string, string> = {
                        photo: 'Passport Photo',
                        signature: 'Signature',
                        nid: 'National ID (NID)',
                        nid_front: 'NID — Front Side',
                        nid_back: 'NID — Back Side',
                        certificate: 'Academic Certificate',
                        cv: 'CV / Resume',
                        reference_letter: 'Reference Letter',
                        skill_certificate: 'Skill Certificate',
                      };
                      const label =
                        docLabels[doc.docType] ||
                        (isAcademicCertificateDocType(doc.docType)
                          ? `Academic Certificate (${doc.docType.replace('certificate_', '#')})`
                          : isSkillCertificateDocType(doc.docType)
                          ? `Skill Certificate (${doc.docType.replace('skill_certificate_', '#')})`
                          : isReferenceLetterDocType(doc.docType)
                          ? `Reference Letter (${doc.docType.replace('reference_letter_', '#')})`
                          : doc.docType);
                      const isImg = Boolean(
                        doc.dataUri &&
                          (doc.mimeType.startsWith('image/') || doc.dataUri.startsWith('data:image/'))
                      );
                      return (
                        <div
                          key={doc.id || doc.docType}
                          className="flex flex-col justify-between rounded-lg border border-[var(--border-hairline)] p-2.5 text-xs"
                        >
                          <div>
                            <p className="font-bold text-[var(--brand-primary)]">{label}</p>
                            <p className="truncate text-[11px] text-[var(--text-muted)]">
                              {doc.fileName}
                            </p>
                            {isImg && doc.dataUri ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewDoc({
                                    label,
                                    mimeType: doc.mimeType,
                                    dataUri: doc.dataUri || '',
                                    fileName: doc.fileName,
                                  })
                                }
                                className="group relative mt-2 block w-full overflow-hidden rounded border border-[var(--border-hairline)] bg-white"
                              >
                                <img
                                  src={doc.dataUri}
                                  alt={doc.fileName}
                                  className={`w-full object-contain ${
                                    doc.docType === 'signature'
                                      ? 'h-16 p-1'
                                      : doc.docType === 'photo'
                                      ? 'h-28 object-cover'
                                      : 'h-28 p-1'
                                  }`}
                                />
                                <span className="absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                  <ZoomIn className="h-3 w-3" />
                                  Zoom
                                </span>
                              </button>
                            ) : doc.dataUri ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewDoc({
                                    label,
                                    mimeType: doc.mimeType,
                                    dataUri: doc.dataUri || '',
                                    fileName: doc.fileName,
                                  })
                                }
                                className="mt-2 inline-flex min-h-[34px] items-center gap-1.5 rounded border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-2.5 font-semibold text-[var(--brand-primary)] hover:bg-[var(--border-hairline)]"
                              >
                                <FileText className="h-3.5 w-3.5" />
                                <span>Preview PDF</span>
                              </button>
                            ) : null}
                          </div>
                          {doc.dataUri && (
                            <a
                              href={doc.dataUri}
                              download={doc.fileName}
                              className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--brand-primary)]"
                            >
                              <Download className="h-3 w-3" />
                              <span>Download</span>
                            </a>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-3 rounded-xl border border-amber-400/50 bg-amber-50/60 p-4">
                <p className="text-xs font-bold text-amber-900">
                  {lang === 'bn'
                    ? 'ওয়েটিং-এ রাখার কারণ ও সময়সীমা (আবেদনকারী সার্চ করলে দেখতে পাবেন)'
                    : 'Waiting Reason & Duration (Shown to Applicant on ID Search)'}
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-amber-950">
                      {lang === 'bn' ? 'ওয়েটিং-এ রাখার কারণ' : 'Reason for Waiting'}
                    </label>
                    <input
                      type="text"
                      value={waitingReasonInput}
                      onChange={(e) => setWaitingReasonInput(e.target.value)}
                      placeholder="e.g. Document verification pending"
                      className="min-h-[40px] w-full rounded-[10px] border border-amber-300 bg-white px-3 text-xs"
                    />
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {[
                        'Document Verification Pending',
                        'Payment / TrxID Verification',
                        'Interview Shortlist Review',
                        'Board Approval Pending',
                      ].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setWaitingReasonInput(preset)}
                          className="rounded border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-medium text-amber-900 hover:bg-amber-100"
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-amber-950">
                      {lang === 'bn' ? 'কতদিনের জন্য অপেক্ষমাণ (দিন / তারিখ)' : 'Waiting Duration (Days)'}
                    </label>
                    <input
                      type="text"
                      value={waitingDurationInput}
                      onChange={(e) => setWaitingDurationInput(e.target.value)}
                      placeholder="e.g. 7 Working Days / 15 Days"
                      className="min-h-[40px] w-full rounded-[10px] border border-amber-300 bg-white px-3 text-xs"
                    />
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {['3 Working Days', '7 Working Days', '15 Days', '30 Days'].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setWaitingDurationInput(preset)}
                          className="rounded border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-medium text-amber-900 hover:bg-amber-100"
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--text-primary)]">
                  Interview / Exam Seat Plan & Time (Visible on Public Applicant Copy)
                </label>
                <input
                  type="text"
                  value={examSeatPlanInput}
                  onChange={(e) => setExamSeatPlanInput(e.target.value)}
                  placeholder="e.g. Room 402, BIAM Foundation, Dhaka · 24 May 2026, 10:00 AM"
                  className="min-h-[42px] w-full rounded-[10px] border border-[var(--border-hairline)] px-3 text-xs"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                  Super Admin / Review Notes
                </label>
                <textarea
                  rows={2}
                  value={adminNotesInput}
                  onChange={(e) => setAdminNotesInput(e.target.value)}
                  className="w-full rounded-[10px] border border-[var(--border-hairline)] p-2.5 text-xs"
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--border-hairline)] pt-4">
                <button
                  type="button"
                  disabled={detailActionBusy}
                  onClick={() =>
                    void handleUpdateAppStatus(
                      detailApp.application.id,
                      'rejected',
                      'rejected',
                      { fromModal: true }
                    )
                  }
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-[10px] border border-[var(--status-danger)] px-4 text-xs font-semibold text-[var(--status-danger)] hover:bg-[var(--status-danger)]/10 whitespace-nowrap"
                >
                  <XCircle className="h-4 w-4" />
                  <span>Reject</span>
                </button>
                <button
                  type="button"
                  disabled={detailActionBusy}
                  onClick={() =>
                    void handleUpdateAppStatus(
                      detailApp.application.id,
                      'submitted_pending',
                      'verifying',
                      { fromModal: true }
                    )
                  }
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-[10px] border border-amber-500/60 bg-amber-50 px-4 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
                >
                  <Clock className="h-4 w-4" />
                  <span>Mark Waiting (Save Reason & Days)</span>
                </button>
                <button
                  type="button"
                  disabled={detailActionBusy}
                  onClick={() =>
                    void handleUpdateAppStatus(detailApp.application.id, undefined, undefined, {
                      fromModal: true,
                    })
                  }
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-[10px] border border-[var(--border-hairline)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] whitespace-nowrap"
                >
                  <CalendarClock className="h-4 w-4 text-[var(--brand-primary)]" />
                  <span>Save Waiting, Seat & Notes</span>
                </button>
                <button
                  type="button"
                  disabled={detailActionBusy}
                  onClick={() =>
                    void handleUpdateAppStatus(
                      detailApp.application.id,
                      'verified',
                      'approved',
                      { fromModal: true }
                    )
                  }
                  className="btn-primary inline-flex min-h-[42px] items-center gap-1.5 px-5 text-xs whitespace-nowrap"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Approve & Verify</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Document Zoom / PDF Preview Modal (Super Admin) */}
      {previewDoc && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="card-surface flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden p-4">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <div>
                <p className="text-sm font-bold text-[var(--text-primary)]">{previewDoc.label}</p>
                <p className="text-xs text-[var(--text-muted)]">{previewDoc.fileName}</p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                className="min-h-[36px] min-w-[36px] rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-3 flex-1 overflow-auto rounded-lg bg-[var(--surface-subtle)] p-2">
              {previewDoc.mimeType.startsWith('image/') ||
              previewDoc.dataUri.startsWith('data:image/') ? (
                <img
                  src={previewDoc.dataUri}
                  alt={previewDoc.fileName}
                  className="mx-auto max-h-[70vh] w-auto rounded object-contain"
                />
              ) : (
                <iframe
                  src={previewDoc.dataUri}
                  title={previewDoc.fileName}
                  className="h-[70vh] w-full rounded bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* MongoDB Atlas Connection & Guide Dialog */}
      <MongoConnectDialog
        open={mongoDialogOpen}
        onClose={() => setMongoDialogOpen(false)}
        lang={lang}
        token={token}
        scope="platform"
        onStatusChanged={setMongoStatus}
        onSessionExpired={onSessionExpired}
      />
    </div>
  );
};
