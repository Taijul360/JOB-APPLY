import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Briefcase,
  CalendarClock,
  CheckCircle2,
  Clock,
  CreditCard,
  Database,
  Download,
  Edit3,
  Eye,
  FileText,
  GraduationCap,
  LogOut,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  Upload,
  Users,
  Wallet,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import { copy } from '../shared/i18n';
import type {
  ApplicationRecord,
  CircularStatus,
  CustomFieldConfig,
  JobPost,
  Lang,
  MongoIntegrationStatus,
  PaymentChannel,
  Tenant,
} from '../shared/types';
import {
  isAcademicCertificateDocType,
  isReferenceLetterDocType,
  isSkillCertificateDocType,
  parseDocumentsJson,
} from '../shared/validation';
import { MongoConnectDialog } from './MongoConnectDialog';

interface AdminConsoleProps {
  lang: Lang;
  token: string;
  adminUser: {
    role: 'super_admin' | 'tenant_admin';
    username: string;
    tenantId: number | null;
    email: string;
  };
  initialTenants: Tenant[];
  initialSelectedTenantId?: number;
  onBackToSuperAdmin?: () => void;
  onTenantsUpdated: () => Promise<void> | void;
  onSignOut: () => void;
  onSessionExpired?: () => void;
}

type AdminTab = 'analytics' | 'applications' | 'settings' | 'jobs';

interface JobFormState {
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
}

const makeDefaultJobForm = (): JobFormState => ({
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

export const AdminConsole: React.FC<AdminConsoleProps> = ({
  lang,
  token,
  adminUser,
  initialTenants,
  initialSelectedTenantId,
  onBackToSuperAdmin,
  onTenantsUpdated,
  onSignOut,
  onSessionExpired,
}) => {
  const t = copy[lang];
  const [tenants, setTenants] = useState<Tenant[]>(initialTenants);
  const [activeTab, setActiveTab] = useState<AdminTab>('analytics');
  const [selectedTenantId, setSelectedTenantId] = useState<number>(
    initialSelectedTenantId || adminUser.tenantId || initialTenants[0]?.id || 1
  );

  // Dashboard & applicants state
  const [dashboard, setDashboard] = useState<any | null>(null);
  const [appsList, setAppsList] = useState<ApplicationRecord[]>([]);
  const [availableDistricts, setAvailableDistricts] = useState<string[]>([]);
  const [availableGateways, setAvailableGateways] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [jobFilter, setJobFilter] = useState<string>('');
  const [districtFilter, setDistrictFilter] = useState<string>('');
  const [gatewayFilter, setGatewayFilter] = useState<string>('');
  const [duplicatesOnly, setDuplicatesOnly] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [dataLoading, setDataLoading] = useState(false);

  // Bulk selection & seat assignment
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkSeatInput, setBulkSeatInput] = useState('');
  const [bulkWaitingReason, setBulkWaitingReason] = useState('');
  const [bulkWaitingDuration, setBulkWaitingDuration] = useState('');
  const [bulkFeedback, setBulkFeedback] = useState<string | null>(null);
  const [mongoDialogOpen, setMongoDialogOpen] = useState(false);
  const [mongoStatus, setMongoStatus] = useState<MongoIntegrationStatus | null>(null);
  const [mongoSyncBusy, setMongoSyncBusy] = useState(false);
  const [mongoSyncFeedback, setMongoSyncFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Detail modal
  const [detailApp, setDetailApp] = useState<{
    application: ApplicationRecord;
    documents: Array<{ id: number; docType: string; fileName: string; mimeType: string; dataUri: string }>;
  } | null>(null);
  const [previewDoc, setPreviewDoc] = useState<{
    label: string;
    mimeType: string;
    dataUri: string;
    fileName: string;
  } | null>(null);
  const [adminNotesInput, setAdminNotesInput] = useState('');
  const [examSeatPlanInput, setExamSeatPlanInput] = useState('');
  const [waitingReasonInput, setWaitingReasonInput] = useState('');
  const [waitingDurationInput, setWaitingDurationInput] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  // Tenant settings state
  const currentTenant = tenants.find((item) => item.id === selectedTenantId) || tenants[0];
  const [settingsForm, setSettingsForm] = useState<{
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
    paymentConfig: PaymentChannel[];
    customFields: CustomFieldConfig;
  } | null>(null);
  const [settingsSavedMsg, setSettingsSavedMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Job circulars state (Create & Edit)
  const [tenantJobs, setTenantJobs] = useState<JobPost[]>([]);
  const [jobModalOpen, setJobModalOpen] = useState(false);
  const [jobForm, setJobForm] = useState<JobFormState>(makeDefaultJobForm);
  const [jobError, setJobError] = useState<string | null>(null);
  const [jobActionBanner, setJobActionBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [confirmDeleteJobId, setConfirmDeleteJobId] = useState<number | null>(null);

  useEffect(() => {
    setTenants(initialTenants);
  }, [initialTenants]);

  useEffect(() => {
    if (initialSelectedTenantId) {
      setSelectedTenantId(initialSelectedTenantId);
    }
  }, [initialSelectedTenantId]);

  useEffect(() => {
    let cancelled = false;
    async function fetchAdminMe() {
      const res = await fetch('/api/admin/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok && !cancelled) {
        const data = await res.json();
        if (Array.isArray(data.tenants) && data.tenants.length > 0) {
          setTenants(data.tenants);
          if (initialSelectedTenantId) {
            setSelectedTenantId(initialSelectedTenantId);
          } else if (adminUser.tenantId) {
            setSelectedTenantId(adminUser.tenantId);
          } else {
            const activeOne = data.tenants.find((x: Tenant) => x.isActivePublic) || data.tenants[0];
            if (activeOne) setSelectedTenantId(activeOne.id);
          }
        }
      }
    }
    fetchAdminMe();
    return () => {
      cancelled = true;
    };
  }, [token, adminUser.tenantId, initialSelectedTenantId]);

  useEffect(() => {
    if (!currentTenant) return;
    let paymentConfig: PaymentChannel[] = [];
    let customFields: CustomFieldConfig = {
      requireFatherName: true,
      requireMotherName: true,
      requireAddress: true,
      showExpectedSalary: false,
      requireExperience: false,
      poweredByEnabled: true,
      poweredByText: currentTenant.nameEn.toLowerCase().includes('ab bank')
        ? 'Powered by AB Bank'
        : `Powered by ${currentTenant.nameEn}`,
    };
    try {
      paymentConfig = (JSON.parse(currentTenant.paymentConfigJson) as PaymentChannel[]).map(
        (p, idx) => ({
          id: p.id || `gw-${idx}-${Date.now()}`,
          method: p.method,
          accountNumber: p.accountNumber,
          accountType: p.accountType,
          instructionsBn: p.instructionsBn,
          instructionsEn: p.instructionsEn,
          badgeColor: p.badgeColor || '#0E9F8E',
          isActive: p.isActive !== false,
        })
      );
    } catch {
      paymentConfig = [];
    }
    try {
      const parsedCf = JSON.parse(currentTenant.customFieldsJson);
      customFields = {
        requireFatherName: Boolean(parsedCf.requireFatherName ?? true),
        requireMotherName: Boolean(parsedCf.requireMotherName ?? true),
        requireAddress: Boolean(parsedCf.requireAddress ?? true),
        showExpectedSalary: Boolean(parsedCf.showExpectedSalary ?? false),
        requireExperience: Boolean(parsedCf.requireExperience ?? false),
        poweredByEnabled: parsedCf.poweredByEnabled !== false,
        poweredByText:
          typeof parsedCf.poweredByText === 'string' && parsedCf.poweredByText.trim()
            ? parsedCf.poweredByText
            : currentTenant.nameEn.toLowerCase().includes('ab bank')
            ? 'Powered by AB Bank'
            : `Powered by ${currentTenant.nameEn}`,
      };
    } catch {
      // keep default
    }

    setSettingsForm({
      nameBn: currentTenant.nameBn,
      nameEn: currentTenant.nameEn,
      taglineBn: currentTenant.taglineBn,
      taglineEn: currentTenant.taglineEn,
      logoUrl: currentTenant.logoUrl,
      coverImageUrl:
        currentTenant.coverImageUrl ||
        '/assets/aistudio/AB-Bank-Photo-.-1-768x512_360655f5.jpg',
      primaryColor: currentTenant.primaryColor,
      navyColor: currentTenant.navyColor,
      helplinePhone: currentTenant.helplinePhone || '+880 9612-004500',
      helplineEmail: currentTenant.helplineEmail || 'careers@organization.com.bd',
      address: currentTenant.address || 'Motijheel C/A, Dhaka-1000',
      idPrefix: currentTenant.idPrefix,
      feeAmount: currentTenant.feeAmount,
      deadlineDays: currentTenant.deadlineDays,
      contactWindowBn: currentTenant.contactWindowBn,
      contactWindowEn: currentTenant.contactWindowEn,
      paymentConfig,
      customFields,
    });
  }, [currentTenant]);

  const loadAdminData = useCallback(async (silent = false) => {
    if (!token || !selectedTenantId) return;
    if (!silent) setDataLoading(true);
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const params = new URLSearchParams({
        tenantId: String(selectedTenantId),
        status: statusFilter,
        q: searchQuery,
      });
      if (jobFilter) params.set('jobPostId', jobFilter);
      if (districtFilter) params.set('district', districtFilter);
      if (gatewayFilter) params.set('paymentMethod', gatewayFilter);
      if (duplicatesOnly) params.set('duplicatesOnly', 'true');

      const [dashRes, appsRes, jobsRes, mongoRes] = await Promise.all([
        fetch(`/api/admin/dashboard?tenantId=${selectedTenantId}`, { headers }),
        fetch(`/api/admin/applications?${params.toString()}`, { headers }),
        fetch(`/api/admin/tenants/${selectedTenantId}/jobs`, { headers }),
        fetch(`/api/admin/integrations/mongodb?tenantId=${selectedTenantId}`, { headers }),
      ]);
      if (dashRes.status === 401 || appsRes.status === 401) {
        onSessionExpired?.();
        return;
      }
      if (dashRes.ok) setDashboard(await dashRes.json());
      if (appsRes.ok) {
        const ad = await appsRes.json();
        setAppsList(ad.applications || []);
        setAvailableDistricts(ad.availableDistricts || []);
        setAvailableGateways(ad.availableGateways || []);
        if (!silent) setSelectedIds([]);
      }
      if (jobsRes.ok) {
        const jd = await jobsRes.json();
        setTenantJobs(jd.jobs || []);
      }
      if (mongoRes.ok) {
        const md = await mongoRes.json();
        setMongoStatus(md.integration || null);
      }
    } finally {
      if (!silent) setDataLoading(false);
    }
  }, [
    token,
    selectedTenantId,
    statusFilter,
    jobFilter,
    districtFilter,
    gatewayFilter,
    duplicatesOnly,
    searchQuery,
    onSessionExpired,
  ]);

  useEffect(() => {
    loadAdminData();
  }, [loadAdminData]);

  // Live 15s polling while viewing Applications or Overview tabs
  useEffect(() => {
    if ((activeTab !== 'applications' && activeTab !== 'analytics') || detailApp) return;
    const timer = window.setInterval(() => {
      void loadAdminData(true);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [activeTab, detailApp, loadAdminData]);

  const handleOpenDetail = async (id: number) => {
    const res = await fetch(`/api/admin/applications/${id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401) {
      onSessionExpired?.();
      return;
    }
    if (res.ok) {
      const data = await res.json();
      setDetailApp(data);
      setAdminNotesInput(data.application.adminNotes || '');
      setExamSeatPlanInput(data.application.examSeatPlan || '');
      setWaitingReasonInput(data.application.waitingReason || '');
      setWaitingDurationInput(data.application.waitingDuration || '');
    }
  };

  const handleUpdateAppStatus = async (
    id: number,
    status?: string,
    paymentStatus?: string,
    options?: { fromModal?: boolean }
  ) => {
    setActionBusy(true);
    setBulkFeedback(null);
    try {
      const payload: Record<string, any> = {};
      if (status) payload.status = status;
      if (paymentStatus) payload.paymentStatus = paymentStatus;
      if (options?.fromModal !== false) {
        payload.adminNotes = adminNotesInput;
        payload.examSeatPlan = examSeatPlanInput;
        payload.waitingReason = waitingReasonInput;
        payload.waitingDuration = waitingDurationInput;
      }
      const res = await fetch(`/api/admin/applications/${id}/status`, {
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
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        setBulkFeedback(
          `${data.application?.applicationCode || `#${id}`}: ${
            status === 'verified'
              ? 'Approved / Verified'
              : status === 'submitted_pending'
              ? 'Moved to Waiting'
              : status === 'rejected'
              ? 'Rejected'
              : 'Waiting Info, Seat & Notes Saved'
          }`
        );
        if (options?.fromModal !== false) {
          setDetailApp(null);
        }
        await loadAdminData(true);
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleBulkAction = async (mode: 'verify' | 'waiting' | 'reject' | 'seat_only') => {
    if (selectedIds.length === 0) return;
    if (mode === 'seat_only' && !bulkSeatInput.trim()) {
      setBulkFeedback(
        lang === 'bn'
          ? 'আসন বিন্যাস ও সময় লিখুন।'
          : 'Enter an Exam / Interview Seat Plan first.'
      );
      return;
    }
    setActionBusy(true);
    setBulkFeedback(null);
    try {
      const payload: Record<string, any> = { ids: selectedIds };
      if (mode === 'verify') {
        payload.status = 'verified';
        payload.paymentStatus = 'approved';
        if (bulkSeatInput.trim()) payload.examSeatPlan = bulkSeatInput.trim();
      } else if (mode === 'waiting') {
        payload.status = 'submitted_pending';
        payload.paymentStatus = 'verifying';
        if (bulkWaitingReason.trim()) payload.waitingReason = bulkWaitingReason.trim();
        if (bulkWaitingDuration.trim()) payload.waitingDuration = bulkWaitingDuration.trim();
      } else if (mode === 'reject') {
        payload.status = 'rejected';
        payload.paymentStatus = 'rejected';
      } else if (mode === 'seat_only') {
        payload.examSeatPlan = bulkSeatInput.trim();
      }

      const res = await fetch('/api/admin/applications/bulk', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok) {
        setBulkFeedback(
          lang === 'bn'
            ? `${data.updatedCount}টি আবেদন সফলভাবে আপডেট হয়েছে।`
            : `Updated ${data.updatedCount} applicant(s) successfully.`
        );
        setSelectedIds([]);
        setBulkSeatInput('');
        setBulkWaitingReason('');
        setBulkWaitingDuration('');
        await loadAdminData(true);
      } else {
        setBulkFeedback(data.error || 'Bulk update failed.');
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleExportCsv = async () => {
    const res = await fetch(
      `/api/admin/applications/export/csv?tenantId=${selectedTenantId}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (res.ok) {
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `applications-${currentTenant?.idPrefix || 'export'}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  const handleUploadBrandImage = (field: 'logoUrl' | 'coverImageUrl', file: File) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setSettingsSavedMsg({ type: 'err', text: 'Only JPG, PNG, or WebP images allowed.' });
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setSettingsSavedMsg({ type: 'err', text: 'Image must not exceed 2 MB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result || '');
      setSettingsForm((prev) => (prev ? { ...prev, [field]: url } : prev));
    };
    reader.readAsDataURL(file);
  };

  const handleAddGateway = () => {
    if (!settingsForm) return;
    setSettingsForm({
      ...settingsForm,
      paymentConfig: [
        ...settingsForm.paymentConfig,
        {
          id: `gw-${Date.now()}`,
          method: 'Rocket',
          accountNumber: '01700-000000',
          accountType: 'Merchant (Payment)',
          instructionsBn: 'ফি পরিশোধ করে TrxID সংরক্ষণ করুন।',
          instructionsEn: 'Pay application fee and save the Transaction ID.',
          badgeColor: '#8C3494',
          isActive: true,
        },
      ],
    });
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsForm || !currentTenant) return;
    setActionBusy(true);
    setSettingsSavedMsg(null);
    try {
      const res = await fetch(`/api/admin/tenants/${currentTenant.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(settingsForm),
      });
      const data = await res.json();
      if (res.ok) {
        setTenants((prev) => prev.map((x) => (x.id === currentTenant.id ? data.tenant : x)));
        setSettingsSavedMsg({
          type: 'ok',
          text:
            lang === 'bn'
              ? 'ব্র্যান্ডিং ও পেমেন্ট গেটওয়ে সেটিংস সংরক্ষিত হয়েছে।'
              : 'Branding & gateway settings saved.',
        });
        await onTenantsUpdated();
      } else {
        setSettingsSavedMsg({ type: 'err', text: data.error || 'Failed to save settings.' });
      }
    } finally {
      setActionBusy(false);
    }
  };

  const openCreateJobModal = () => {
    setJobError(null);
    setJobForm(makeDefaultJobForm());
    setJobModalOpen(true);
  };

  const openEditJobModal = (job: JobPost) => {
    setJobError(null);
    setJobForm({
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
    setJobModalOpen(true);
  };

  const handleSaveJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentTenant) return;
    setActionBusy(true);
    setJobError(null);
    try {
      const isEdit = Boolean(jobForm.id);
      const url = isEdit
        ? `/api/admin/jobs/${jobForm.id}`
        : `/api/admin/tenants/${currentTenant.id}/jobs`;
      const payload = {
        ...jobForm,
        vacancies: Number(jobForm.vacancies),
        circularStatus: jobForm.circularStatus,
        isActive: jobForm.circularStatus === 'active',
      };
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
        setJobError(data.error || 'Failed to save job circular.');
      } else {
        setJobModalOpen(false);
        setJobActionBanner({
          type: 'ok',
          text: isEdit
            ? lang === 'bn'
              ? `সার্কুলার (${jobForm.code}) সফলভাবে আপডেট ও সংরক্ষণ করা হয়েছে।`
              : `Circular ${jobForm.code} updated and saved.`
            : lang === 'bn'
            ? `নতুন সার্কুলার (${jobForm.code}) প্রকাশিত ও সংরক্ষিত হয়েছে।`
            : `Circular ${jobForm.code} published and saved.`,
        });
        await loadAdminData();
        await onTenantsUpdated();
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleSetJobStatus = async (job: JobPost, nextStatus: CircularStatus) => {
    setActionBusy(true);
    setJobActionBanner(null);
    try {
      const res = await fetch(`/api/admin/jobs/${job.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          circularStatus: nextStatus,
          isActive: nextStatus === 'active',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setJobActionBanner({
          type: 'err',
          text: data.error || 'Failed to update circular status.',
        });
      } else {
        const label =
          nextStatus === 'active' ? 'Active' : nextStatus === 'paused' ? 'Paused' : 'Deactivated';
        setJobActionBanner({
          type: 'ok',
          text:
            lang === 'bn'
              ? `${job.code} সার্কুলারের স্ট্যাটাস ${label} করা হয়েছে।`
              : `${job.code} circular set to ${label}.`,
        });
        await loadAdminData();
        await onTenantsUpdated();
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleQuickSyncMongo = async () => {
    if (!selectedTenantId) return;
    setMongoSyncBusy(true);
    setMongoSyncFeedback(null);
    try {
      const res = await fetch('/api/admin/integrations/mongodb/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ tenantId: selectedTenantId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMongoSyncFeedback({ type: 'err', text: data.error || 'MongoDB sync failed.' });
      } else {
        if (data.integration) setMongoStatus(data.integration);
        const s = data.syncStats;
        setMongoSyncFeedback({
          type: 'ok',
          text:
            lang === 'bn'
              ? `MongoDB সিঙ্ক সম্পন্ন (${s?.jobsSynced ?? 0} সার্কুলার, ${s?.applicationsSynced ?? 0} আবেদন)।`
              : `Synced to MongoDB (${s?.jobsSynced ?? 0} circulars, ${s?.applicationsSynced ?? 0} applications).`,
        });
      }
    } finally {
      setMongoSyncBusy(false);
    }
  };

  const handleDeleteJob = async (job: JobPost, force = false) => {
    setActionBusy(true);
    setJobActionBanner(null);
    try {
      const res = await fetch(`/api/admin/jobs/${job.id}${force ? '?force=true' : ''}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setJobActionBanner({
          type: 'err',
          text: data.error || 'Failed to delete circular.',
        });
      } else {
        setConfirmDeleteJobId(null);
        setJobActionBanner({
          type: 'ok',
          text: data.archived
            ? lang === 'bn'
              ? `${job.code}-এ আবেদন থাকায় আবেদনকারীর তথ্য সুরক্ষিত রাখতে সার্কুলারটি Deactivated করা হয়েছে।`
              : `${job.code} had existing applicants and was Deactivated to protect applicant records.`
            : lang === 'bn'
            ? `${job.code} সার্কুলারটি স্থায়ীভাবে মুছে ফেলা হয়েছে।`
            : `Circular ${job.code} deleted permanently.`,
        });
        await loadAdminData();
        await onTenantsUpdated();
      }
    } finally {
      setActionBusy(false);
    }
  };

  const maxDaily = Math.max(1, ...(dashboard?.daily || []).map((d: { count: number }) => d.count));
  const maxFunnel = Math.max(1, dashboard?.funnel?.[0]?.count || 1);
  const maxGatewayRev = Math.max(
    1,
    ...(dashboard?.gatewayBreakdown || []).map((g: { revenueBdt: number }) => g.revenueBdt)
  );
  const maxEduCount = Math.max(
    1,
    ...(dashboard?.educationBreakdown || []).map((e: { count: number }) => e.count)
  );
  const maxDistCount = Math.max(
    1,
    ...(dashboard?.districtBreakdown || []).map((d: { count: number }) => d.count)
  );

  const allVisibleSelected =
    appsList.length > 0 && appsList.every((a) => selectedIds.includes(a.id));

  const parsedDetailEducation = (() => {
    if (!detailApp?.application.educationJson) return [];
    try {
      return JSON.parse(detailApp.application.educationJson) as Array<Record<string, string>>;
    } catch {
      return [];
    }
  })();

  const parsedDetailExperience = (() => {
    if (!detailApp?.application.experienceJson) return [];
    try {
      return JSON.parse(detailApp.application.experienceJson) as Array<Record<string, string>>;
    } catch {
      return [];
    }
  })();

  const parsedDetailSkills = parseDocumentsJson(detailApp?.application.documentsJson).skills;

  return (
    <div className="mx-auto max-w-[1360px] px-4 py-6 sm:px-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Sidebar */}
        <aside className="card-surface flex flex-col justify-between p-4 lg:col-span-3">
          <div className="space-y-4">
            {onBackToSuperAdmin && (
              <button
                type="button"
                onClick={onBackToSuperAdmin}
                className="flex min-h-[38px] w-full items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--border-hairline)]"
              >
                <ArrowLeft className="h-3.5 w-3.5 text-[var(--brand-primary)]" />
                <span>{lang === 'bn' ? 'সুপার অ্যাডমিনে ফিরুন' : 'Back to Super Admin'}</span>
              </button>
            )}

            <div className="border-b border-[var(--border-hairline)] pb-3">
              <p className="text-xs font-medium text-[var(--text-muted)]">{t.adminTitle}</p>
              <p className="mt-0.5 truncate text-sm font-bold text-[var(--text-primary)]">
                {currentTenant ? (lang === 'bn' ? currentTenant.nameBn : currentTenant.nameEn) : adminUser.username}
              </p>
              <p className="mt-0.5 font-mono-tabular text-[11px] text-[var(--text-muted)]">
                @{adminUser.username} · {adminUser.role}
              </p>
            </div>

            {!adminUser.tenantId && tenants.length > 1 && (
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[var(--text-muted)]">
                  {lang === 'bn' ? 'প্রতিষ্ঠান নির্বাচন' : 'Organization Scope'}
                </label>
                <select
                  value={selectedTenantId}
                  onChange={(e) => setSelectedTenantId(Number(e.target.value))}
                  className="min-h-[42px] w-full rounded-[10px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 text-sm"
                >
                  {tenants.map((item) => (
                    <option key={item.id} value={item.id}>
                      {lang === 'bn' ? item.nameBn : item.nameEn} ({item.idPrefix})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <nav className="space-y-1">
              {(
                [
                  { id: 'analytics', labelBn: 'অ্যানালিটিক্স ও রেভিনিউ', labelEn: 'Analytics & Revenue', Icon: BarChart3 },
                  { id: 'applications', labelBn: 'আবেদন, আসন ও বাল্ক অ্যাকশন', labelEn: 'Applicants, Seats & Bulk', Icon: Users },
                  { id: 'settings', labelBn: 'ব্র্যান্ডিং ও পেমেন্ট গেটওয়ে', labelEn: 'Branding & Gateways', Icon: Settings },
                  { id: 'jobs', labelBn: 'সার্কুলার ম্যানেজমেন্ট', labelEn: 'Circular Management', Icon: Briefcase },
                ] as const
              ).map(({ id, labelBn, labelEn, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`flex min-h-[44px] w-full items-center justify-between rounded-[10px] px-3 text-left text-sm font-medium transition-colors ${
                    activeTab === id
                      ? 'bg-[var(--brand-navy)] text-white'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]'
                  }`}
                >
                  <span className="flex items-center gap-3 truncate">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{lang === 'bn' ? labelBn : labelEn}</span>
                  </span>
                  {id === 'applications' && dashboard?.metrics && (
                    <span className="font-mono-tabular text-[11px] opacity-80">
                      {dashboard.metrics.total}
                    </span>
                  )}
                  {id === 'jobs' && (
                    <span className="font-mono-tabular text-[11px] opacity-80">
                      {tenantJobs.length}
                    </span>
                  )}
                </button>
              ))}
            </nav>

            <div className="border-t border-[var(--border-hairline)] pt-3">
              <button
                type="button"
                onClick={() => setMongoDialogOpen(true)}
                className={`flex min-h-[42px] w-full items-center justify-between rounded-[10px] border px-3 text-xs font-semibold transition-colors ${
                  mongoStatus?.configured && mongoStatus.status === 'connected'
                    ? 'border-[#00684A]/40 bg-[#00684A]/10 text-[#00684A] hover:bg-[#00684A]/15'
                    : 'border-[var(--border-hairline)] text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Database className="h-4 w-4 shrink-0" />
                  <span>
                    {mongoStatus?.configured && mongoStatus.status === 'connected'
                      ? lang === 'bn'
                        ? 'MongoDB সংযুক্ত'
                        : 'MongoDB Connected'
                      : lang === 'bn'
                      ? 'MongoDB কানেক্ট করুন'
                      : 'Connect MongoDB'}
                  </span>
                </span>
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onSignOut}
            className="mt-6 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]"
          >
            <LogOut className="h-4 w-4" />
            <span>{t.signOut}</span>
          </button>
        </aside>

        {/* Main Viewport */}
        <main className="space-y-6 lg:col-span-9">
          {mongoStatus && mongoStatus.persistent === false && (
            <div className="card-surface flex flex-wrap items-center justify-between gap-3 border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-950">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div>
                  <p className="font-bold text-amber-900">
                    {lang === 'bn'
                      ? 'সতর্কতা: স্থায়ী ডাটাবেস Environment Variable (MONGODB_URI) এখনো সেট করা হয়নি'
                      : 'Warning: Persistent MONGODB_URI Environment Variable Not Detected'}
                  </p>
                  <p className="mt-0.5 text-amber-900/90">
                    {lang === 'bn'
                      ? 'Netlify-তে ৫–১০ মিনিট পর ডাটা রিসেট বন্ধ করতে Site configuration → Environment variables-এ MONGODB_URI সেট করে Redeploy দিন।'
                      : 'To prevent 5–10 minute serverless resets on Netlify, set MONGODB_URI in Netlify Environment Variables and redeploy.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMongoDialogOpen(true)}
                className="min-h-[36px] rounded-lg border border-amber-700/40 bg-white px-3 text-xs font-bold text-amber-900 hover:bg-amber-50"
              >
                {lang === 'bn' ? 'সেটআপ গাইড দেখুন' : 'View Setup Guide'}
              </button>
            </div>
          )}

          {/* TAB 1: RICH ANALYTICS & INSIGHTS */}
          {activeTab === 'analytics' && dashboard && (
            <div className="space-y-6">
              {dashboard.duplicateTrxIds?.length > 0 && (
                <div className="card-surface flex flex-wrap items-center justify-between gap-3 border-[var(--status-danger)]/30 bg-[var(--status-danger)]/5 p-4">
                  <div className="flex items-center gap-2.5 text-xs text-[var(--status-danger)]">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span className="font-semibold">
                      {lang === 'bn'
                        ? `${dashboard.duplicateTrxIds.length}টি ডুপ্লিকেট TrxID শনাক্ত হয়েছে:`
                        : `${dashboard.duplicateTrxIds.length} Duplicate TrxID Alert(s):`}{' '}
                      <span className="font-mono-tabular">
                        {dashboard.duplicateTrxIds.join(', ')}
                      </span>
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setDuplicatesOnly(true);
                      setActiveTab('applications');
                    }}
                    className="min-h-[34px] rounded-lg border border-[var(--status-danger)] px-3 text-xs font-semibold text-[var(--status-danger)] hover:bg-[var(--status-danger)]/10"
                  >
                    {lang === 'bn' ? 'ডুপ্লিকেট দেখুন' : 'Inspect Duplicates'}
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
                {[
                  {
                    label: lang === 'bn' ? 'মোট আবেদন' : 'Total Applicants',
                    val: dashboard.metrics.total,
                    color: 'text-[var(--text-primary)]',
                  },
                  {
                    label: lang === 'bn' ? 'অনুমোদিত' : 'Verified',
                    val: dashboard.metrics.verified,
                    sub:
                      dashboard.metrics.total > 0
                        ? `${Math.round((dashboard.metrics.verified / dashboard.metrics.total) * 100)}% approval`
                        : undefined,
                    color: 'text-[var(--status-success)]',
                  },
                  {
                    label: lang === 'bn' ? 'পেন্ডিং যাচাই' : 'Pending Review',
                    val: dashboard.metrics.pendingPayments + dashboard.metrics.submittedPending,
                    sub: `${dashboard.metrics.pendingPayments} payment verify`,
                    color: 'text-[var(--status-warning)]',
                  },
                  {
                    label: lang === 'bn' ? 'বাতিল / ডুপ্লিকেট' : 'Rejected',
                    val: dashboard.metrics.rejected,
                    sub: `${dashboard.metrics.duplicateTrxCount || 0} duplicate TrxID`,
                    color: 'text-[var(--status-danger)]',
                  },
                  {
                    label: lang === 'bn' ? 'মোট ফি সংগ্রহ' : 'Revenue Collected',
                    val: `৳${Number(dashboard.metrics.totalRevenueBdt || 0).toLocaleString()}`,
                    sub: `Verified: ৳${Number(dashboard.metrics.verifiedRevenueBdt || 0).toLocaleString()}`,
                    color: 'text-[var(--brand-primary)]',
                  },
                ].map((kpi) => (
                  <div key={kpi.label} className="card-surface p-4 sm:p-5">
                    <p className="text-xs font-medium text-[var(--text-muted)]">{kpi.label}</p>
                    <p className={`mt-2 font-mono-tabular text-2xl font-bold ${kpi.color}`}>
                      {kpi.val}
                    </p>
                    {kpi.sub && (
                      <p className="mt-1 font-mono-tabular text-[11px] text-[var(--text-muted)]">
                        {kpi.sub}
                      </p>
                    )}
                  </div>
                ))}
              </div>

              {/* Circular / Position Demand Breakdown */}
              {(dashboard.positionBreakdown || []).length > 0 && (
                <div className="card-surface overflow-hidden">
                  <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-6 py-4">
                    <div className="flex items-center gap-2">
                      <Briefcase className="h-4 w-4 text-[var(--brand-primary)]" />
                      <h2 className="text-sm font-bold text-[var(--text-primary)]">
                        {lang === 'bn' ? 'সার্কুলার-ভিত্তিক আবেদন ও শূন্যপদ' : 'Applications by Circular'}
                      </h2>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[var(--surface-subtle)] text-[var(--text-muted)]">
                        <tr>
                          <th className="px-5 py-2.5 font-semibold">Code</th>
                          <th className="px-5 py-2.5 font-semibold">Circular Title</th>
                          <th className="px-5 py-2.5 text-right font-semibold">Vacancies</th>
                          <th className="px-5 py-2.5 text-right font-semibold">Applicants</th>
                          <th className="px-5 py-2.5 text-right font-semibold">Verified</th>
                          <th className="px-5 py-2.5 text-right font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-hairline)]">
                        {(dashboard.positionBreakdown || []).map((p: any) => (
                          <tr key={p.jobId} className="hover:bg-[var(--surface-subtle)]/50">
                            <td className="px-5 py-3 font-mono-tabular font-semibold text-[var(--brand-primary)]">
                              {p.code}
                            </td>
                            <td className="px-5 py-3 font-medium text-[var(--text-primary)]">
                              {lang === 'bn' ? p.titleBn : p.titleEn}
                            </td>
                            <td className="px-5 py-3 text-right font-mono-tabular">{p.vacancies}</td>
                            <td className="px-5 py-3 text-right font-mono-tabular font-bold">
                              {p.applicantCount}
                            </td>
                            <td className="px-5 py-3 text-right font-mono-tabular text-[var(--status-success)]">
                              {p.verifiedCount}
                            </td>
                            <td className="px-5 py-3 text-right font-semibold">
                              <span
                                className={
                                  p.isActive ? 'text-[var(--status-success)]' : 'text-[var(--text-muted)]'
                                }
                              >
                                {p.isActive ? 'Active' : 'Paused'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                {/* Payment Gateway Revenue Breakdown */}
                <div className="card-surface p-6">
                  <div className="flex items-center gap-2">
                    <Wallet className="h-4 w-4 text-[var(--brand-primary)]" />
                    <h2 className="text-sm font-bold text-[var(--text-primary)]">
                      {lang === 'bn' ? 'পেমেন্ট গেটওয়ে অনুযায়ী আয়' : 'Revenue by Gateway'}
                    </h2>
                  </div>
                  <div className="mt-4 space-y-3">
                    {(dashboard.gatewayBreakdown || []).length === 0 ? (
                      <p className="text-xs text-[var(--text-muted)]">No payments recorded yet.</p>
                    ) : (
                      (dashboard.gatewayBreakdown || []).map(
                        (g: { method: string; count: number; revenueBdt: number }) => {
                          const pct = Math.round((g.revenueBdt / maxGatewayRev) * 100);
                          return (
                            <div key={g.method} className="space-y-1">
                              <div className="flex justify-between text-xs">
                                <span className="font-semibold text-[var(--text-primary)]">
                                  {g.method} ({g.count})
                                </span>
                                <span className="font-mono-tabular font-bold text-[var(--brand-primary)]">
                                  ৳{g.revenueBdt.toLocaleString()}
                                </span>
                              </div>
                              <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                                <div
                                  className="h-full rounded-full bg-[var(--brand-primary)]"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          );
                        }
                      )
                    )}
                  </div>
                </div>

                {/* Education Qualification Distribution */}
                <div className="card-surface p-6">
                  <div className="flex items-center gap-2">
                    <GraduationCap className="h-4 w-4 text-[var(--brand-primary)]" />
                    <h2 className="text-sm font-bold text-[var(--text-primary)]">
                      {lang === 'bn' ? 'শিক্ষাগত যোগ্যতা বিশ্লেষণ' : 'Education Distribution'}
                    </h2>
                  </div>
                  <div className="mt-4 space-y-3">
                    {(dashboard.educationBreakdown || []).length === 0 ? (
                      <p className="text-xs text-[var(--text-muted)]">No education records yet.</p>
                    ) : (
                      (dashboard.educationBreakdown || []).map(
                        (e: { label: string; count: number }) => {
                          const pct = Math.round((e.count / maxEduCount) * 100);
                          return (
                            <div key={e.label} className="space-y-1">
                              <div className="flex justify-between text-xs">
                                <span className="font-medium text-[var(--text-secondary)]">
                                  {e.label}
                                </span>
                                <span className="font-mono-tabular font-bold text-[var(--text-primary)]">
                                  {e.count}
                                </span>
                              </div>
                              <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                                <div
                                  className="h-full rounded-full bg-[var(--brand-navy)]"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          );
                        }
                      )
                    )}
                  </div>
                </div>

                {/* District Distribution */}
                <div className="card-surface p-6">
                  <div className="flex items-center gap-2">
                    <MapPin className="h-4 w-4 text-[var(--brand-primary)]" />
                    <h2 className="text-sm font-bold text-[var(--text-primary)]">
                      {lang === 'bn' ? 'জেলা-ভিত্তিক আবেদনকারী' : 'Applicants by District'}
                    </h2>
                  </div>
                  <div className="mt-4 space-y-3">
                    {(dashboard.districtBreakdown || []).map(
                      (d: { district: string; count: number }) => {
                        const pct = Math.round((d.count / maxDistCount) * 100);
                        return (
                          <div key={d.district} className="space-y-1">
                            <div className="flex justify-between text-xs">
                              <span className="font-medium text-[var(--text-secondary)]">
                                {d.district}
                              </span>
                              <span className="font-mono-tabular font-bold text-[var(--text-primary)]">
                                {d.count}
                              </span>
                            </div>
                            <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                              <div
                                className="h-full rounded-full bg-[var(--status-success)]"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      }
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                {/* Step-by-Step Drop-off Funnel */}
                <div className="card-surface p-6">
                  <h2 className="text-base font-bold text-[var(--text-primary)]">
                    {lang === 'bn' ? 'ধাপ-ভিত্তিক ফানেল (কোথায় ড্রপ)' : 'Step-by-Step Conversion Funnel'}
                  </h2>
                  <div className="mt-4 space-y-3">
                    {(dashboard.funnel || []).map((row: { step: number; count: number }) => {
                      const pct = Math.round((row.count / maxFunnel) * 100);
                      return (
                        <div key={row.step} className="space-y-1">
                          <div className="flex justify-between text-xs">
                            <span className="font-medium text-[var(--text-secondary)]">
                              {t.stepLabel} {row.step}
                            </span>
                            <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                              {row.count} ({pct}%)
                            </span>
                          </div>
                          <div className="h-2.5 overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                            <div
                              className="h-full rounded-full bg-[var(--brand-primary)] transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Daily Volume Bar Chart */}
                <div className="card-surface p-6">
                  <h2 className="text-base font-bold text-[var(--text-primary)]">
                    {lang === 'bn' ? 'দৈনিক আবেদনের সংখ্যা (গত ৭ দিন)' : 'Daily Applications (Last 7 Days)'}
                  </h2>
                  <div className="mt-6 flex h-44 items-end gap-3">
                    {(dashboard.daily || []).map((d: { date: string; count: number }) => {
                      const hPct = Math.max(8, Math.round((d.count / maxDaily) * 100));
                      return (
                        <div key={d.date} className="flex flex-1 flex-col items-center gap-2">
                          <span className="font-mono-tabular text-xs font-semibold text-[var(--text-primary)]">
                            {d.count}
                          </span>
                          <div className="flex h-28 w-full items-end">
                            <div
                              className="w-full rounded-t-md bg-[var(--brand-navy)]"
                              style={{ height: `${hPct}%` }}
                            />
                          </div>
                          <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                            {d.date.slice(5)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: APPLICATIONS, SEAT PLAN & BULK MANAGEMENT */}
          {activeTab === 'applications' && (
            <div className="space-y-4">
              <div className="card-surface overflow-hidden">
                <div className="space-y-3 border-b border-[var(--border-hairline)] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[var(--text-muted)]" />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder={
                            lang === 'bn'
                              ? 'আইডি, নাম, জেলা বা TrxID...'
                              : 'Search ID, Name, District, TrxID...'
                          }
                          className="min-h-[40px] w-60 rounded-[10px] border border-[var(--border-hairline)] pl-9 pr-3 text-xs"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--surface-subtle)] p-1">
                        {[
                          { k: 'all', label: lang === 'bn' ? 'সব' : 'All' },
                          { k: 'submitted_pending', label: lang === 'bn' ? 'ওয়েটিং' : 'Waiting' },
                          { k: 'payment_verifying', label: 'Verifying' },
                          { k: 'verified', label: lang === 'bn' ? 'অনুমোদিত' : 'Approved' },
                          { k: 'rejected', label: lang === 'bn' ? 'বাতিল' : 'Rejected' },
                          { k: 'draft', label: 'Draft' },
                        ].map((f) => (
                          <button
                            key={f.k}
                            type="button"
                            onClick={() => setStatusFilter(f.k)}
                            className={`min-h-[34px] rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                              statusFilter === f.k
                                ? 'bg-[var(--surface-card)] text-[var(--text-primary)] shadow-xs'
                                : 'text-[var(--text-muted)]'
                            }`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void loadAdminData(true)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] border border-[var(--border-hairline)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] whitespace-nowrap"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>{lang === 'bn' ? 'রিফ্রেশ' : 'Refresh'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleExportCsv}
                        className="btn-navy inline-flex min-h-[40px] items-center gap-2 px-4 text-xs whitespace-nowrap"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>{lang === 'bn' ? 'CSV এক্সপোর্ট' : 'Export CSV'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Secondary Filters Row */}
                  <div className="flex flex-wrap items-center gap-2.5 pt-1 text-xs">
                    <select
                      value={jobFilter}
                      onChange={(e) => setJobFilter(e.target.value)}
                      className="min-h-[36px] rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2.5 text-xs"
                    >
                      <option value="">{lang === 'bn' ? 'সকল সার্কুলার' : 'All Circulars'}</option>
                      {tenantJobs.map((j) => (
                        <option key={j.id} value={j.id}>
                          {j.code} — {lang === 'bn' ? j.titleBn : j.titleEn}
                        </option>
                      ))}
                    </select>

                    <select
                      value={districtFilter}
                      onChange={(e) => setDistrictFilter(e.target.value)}
                      className="min-h-[36px] rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2.5 text-xs"
                    >
                      <option value="">{lang === 'bn' ? 'সকল জেলা' : 'All Districts'}</option>
                      {availableDistricts.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>

                    <select
                      value={gatewayFilter}
                      onChange={(e) => setGatewayFilter(e.target.value)}
                      className="min-h-[36px] rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2.5 text-xs"
                    >
                      <option value="">{lang === 'bn' ? 'সকল পেমেন্ট মাধ্যম' : 'All Gateways'}</option>
                      {availableGateways.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>

                    <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-hairline)] px-3 font-medium">
                      <input
                        type="checkbox"
                        checked={duplicatesOnly}
                        onChange={(e) => setDuplicatesOnly(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[var(--status-danger)]"
                      />
                      <span>
                        {lang === 'bn' ? 'শুধু ডুপ্লিকেট TrxID' : 'Duplicate TrxID Only'}
                      </span>
                    </label>
                  </div>
                </div>

                {/* Bulk Selection Action Toolbar */}
                {selectedIds.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--brand-primary)]/5 px-5 py-3 text-xs">
                    <span className="font-bold text-[var(--text-primary)]">
                      <span className="font-mono-tabular text-[var(--brand-primary)]">
                        {selectedIds.length}
                      </span>{' '}
                      {lang === 'bn' ? 'জন নির্বাচিত' : 'applicant(s) selected'}
                    </span>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={bulkSeatInput}
                        onChange={(e) => setBulkSeatInput(e.target.value)}
                        placeholder="Room / Venue & Time (optional)"
                        className="min-h-[36px] w-56 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-2.5 text-xs"
                      />
                      <input
                        type="text"
                        value={bulkWaitingReason}
                        onChange={(e) => setBulkWaitingReason(e.target.value)}
                        placeholder={lang === 'bn' ? 'ওয়েটিং-এ রাখার কারণ' : 'Waiting reason (optional)'}
                        className="min-h-[36px] w-48 rounded-lg border border-amber-400/50 bg-[var(--surface-card)] px-2.5 text-xs"
                      />
                      <input
                        type="text"
                        value={bulkWaitingDuration}
                        onChange={(e) => setBulkWaitingDuration(e.target.value)}
                        placeholder={lang === 'bn' ? 'সময়সীমা (যেমন: ৭ দিন)' : 'Duration (e.g. 7 Days)'}
                        className="min-h-[36px] w-40 rounded-lg border border-amber-400/50 bg-[var(--surface-card)] px-2.5 text-xs"
                      />
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleBulkAction('seat_only')}
                        className="min-h-[36px] rounded-lg border border-[var(--brand-primary)] px-3 font-semibold text-[var(--brand-primary)] hover:bg-[var(--surface-card)]"
                      >
                        <CalendarClock className="mr-1 inline h-3.5 w-3.5" />
                        Assign Seat Only
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleBulkAction('verify')}
                        className="btn-primary min-h-[36px] px-3 text-xs whitespace-nowrap"
                      >
                        Approve / Verify Selected
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleBulkAction('waiting')}
                        className="min-h-[36px] rounded-lg border border-amber-500/50 px-3 font-semibold text-amber-800 hover:bg-amber-500/10 whitespace-nowrap"
                      >
                        Mark Waiting
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleBulkAction('reject')}
                        className="min-h-[36px] rounded-lg border border-[var(--status-danger)] px-3 font-semibold text-[var(--status-danger)] hover:bg-[var(--status-danger)]/10 whitespace-nowrap"
                      >
                        Reject Selected
                      </button>
                    </div>
                  </div>
                )}

                {bulkFeedback && (
                  <div className="border-b border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-5 py-2.5 text-xs font-semibold text-[var(--brand-primary)]">
                    {bulkFeedback}
                  </div>
                )}

                {dataLoading ? (
                  <div className="space-y-2 p-5">
                    <div className="h-10 animate-pulse rounded bg-[var(--surface-subtle)]" />
                    <div className="h-10 animate-pulse rounded bg-[var(--surface-subtle)]" />
                  </div>
                ) : appsList.length === 0 ? (
                  <div className="p-10 text-center text-sm text-[var(--text-muted)]">
                    {lang === 'bn' ? 'কোনো আবেদন পাওয়া যায়নি।' : 'No matching applications found.'}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[var(--border-hairline)] bg-[var(--surface-subtle)] text-[var(--text-muted)]">
                        <tr>
                          <th className="w-10 px-4 py-3">
                            <input
                              type="checkbox"
                              checked={allVisibleSelected}
                              onChange={(e) =>
                                setSelectedIds(
                                  e.target.checked ? appsList.map((a) => a.id) : []
                                )
                              }
                              aria-label="Select all visible applicants"
                              className="h-4 w-4 accent-[var(--brand-primary)]"
                            />
                          </th>
                          <th className="px-4 py-3 font-semibold">App ID</th>
                          <th className="px-4 py-3 font-semibold">Applicant</th>
                          <th className="px-4 py-3 font-semibold">District</th>
                          <th className="px-4 py-3 font-semibold">TrxID</th>
                          <th className="px-4 py-3 font-semibold">Status & Seat</th>
                          <th className="px-4 py-3 text-right font-semibold">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-hairline)]">
                        {appsList.map((row) => {
                          const checked = selectedIds.includes(row.id);
                          return (
                            <tr
                              key={row.id}
                              className={`hover:bg-[var(--surface-subtle)]/60 ${
                                checked ? 'bg-[var(--brand-primary)]/5' : ''
                              }`}
                            >
                              <td className="px-4 py-3">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) =>
                                    setSelectedIds((prev) =>
                                      e.target.checked
                                        ? [...prev, row.id]
                                        : prev.filter((id) => id !== row.id)
                                    )
                                  }
                                  aria-label={`Select ${row.fullName || row.id}`}
                                  className="h-4 w-4 accent-[var(--brand-primary)]"
                                />
                              </td>
                              <td className="px-4 py-3 font-mono-tabular font-semibold text-[var(--text-primary)]">
                                {row.applicationCode || `DRAFT-${row.currentStep}/6`}
                              </td>
                              <td className="px-4 py-3">
                                <p className="font-semibold text-[var(--text-primary)]">
                                  {row.fullName || '—'}
                                </p>
                                <p className="text-[11px] text-[var(--text-muted)]">
                                  {row.mobile} · {lang === 'bn' ? row.jobTitleBn : row.jobTitleEn}
                                </p>
                              </td>
                              <td className="px-4 py-3 text-[var(--text-secondary)]">
                                {row.district || '—'}
                              </td>
                              <td className="px-4 py-3 font-mono-tabular">
                                <span className="font-semibold text-[var(--text-primary)]">
                                  {row.paymentMethod ? `${row.paymentMethod} · ` : ''}
                                  {row.trxId || '—'}
                                </span>
                                {row.isDuplicateTrx && (
                                  <span className="ml-2 inline-flex items-center gap-1 text-[11px] font-bold text-[var(--status-danger)]">
                                    <AlertTriangle className="h-3 w-3" />
                                    Duplicate
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-3 font-semibold">
                                <span
                                  className={
                                    row.status === 'verified'
                                      ? 'text-[var(--status-success)]'
                                      : row.status === 'rejected'
                                      ? 'text-[var(--status-danger)]'
                                      : 'text-[var(--status-warning)]'
                                  }
                                >
                                  {row.status === 'verified'
                                    ? 'APPROVED'
                                    : row.status === 'rejected'
                                    ? 'REJECTED'
                                    : row.status === 'submitted_pending' || row.status === 'payment_verifying'
                                    ? 'WAITING'
                                    : row.status.toUpperCase()}{' '}
                                  · {row.paymentStatus}
                                </span>
                                {(row.status === 'submitted_pending' || row.status === 'payment_verifying') &&
                                  (row.waitingReason || row.waitingDuration) && (
                                    <p className="mt-0.5 max-w-[200px] truncate text-[10px] font-medium text-amber-800">
                                      {[row.waitingReason, row.waitingDuration].filter(Boolean).join(' · ')}
                                    </p>
                                  )}
                                {row.examSeatPlan && (
                                  <p className="mt-0.5 max-w-[190px] truncate text-[10px] font-normal text-[var(--brand-primary)]">
                                    Seat: {row.examSeatPlan}
                                  </p>
                                )}
                              </td>
                              <td className="px-4 py-3 text-right">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenDetail(row.id)}
                                    className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2.5 text-[11px] font-semibold text-[var(--brand-primary)] hover:bg-[var(--surface-card)] whitespace-nowrap"
                                  >
                                    <Eye className="h-3 w-3" />
                                    <span>{lang === 'bn' ? 'বিস্তারিত' : 'Details'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={actionBusy || row.status === 'verified'}
                                    onClick={() =>
                                      void handleUpdateAppStatus(row.id, 'verified', 'approved', {
                                        fromModal: false,
                                      })
                                    }
                                    className="min-h-[34px] rounded-md border border-[var(--status-success)]/40 px-2 text-[11px] font-semibold text-[var(--status-success)] hover:bg-[var(--status-success)]/10 disabled:opacity-45 whitespace-nowrap"
                                  >
                                    {lang === 'bn' ? 'অনুমোদন' : 'Approve'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={actionBusy || row.status === 'submitted_pending'}
                                    onClick={() =>
                                      void handleUpdateAppStatus(
                                        row.id,
                                        'submitted_pending',
                                        'verifying',
                                        { fromModal: false }
                                      )
                                    }
                                    className="min-h-[34px] rounded-md border border-amber-500/40 px-2 text-[11px] font-semibold text-amber-700 hover:bg-amber-500/10 disabled:opacity-45 whitespace-nowrap"
                                  >
                                    {lang === 'bn' ? 'অপেক্ষমাণ' : 'Waiting'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={actionBusy || row.status === 'rejected'}
                                    onClick={() =>
                                      void handleUpdateAppStatus(row.id, 'rejected', 'rejected', {
                                        fromModal: false,
                                      })
                                    }
                                    className="min-h-[34px] rounded-md border border-[var(--status-danger)]/40 px-2 text-[11px] font-semibold text-[var(--status-danger)] hover:bg-[var(--status-danger)]/10 disabled:opacity-45 whitespace-nowrap"
                                  >
                                    {lang === 'bn' ? 'বাতিল' : 'Reject'}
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
              </div>
            </div>
          )}

          {/* TAB 3: BRANDING, HELPLINE & DYNAMIC PAYMENT GATEWAY BUILDER */}
          {activeTab === 'settings' && settingsForm && (
            <form onSubmit={handleSaveSettings} className="card-surface space-y-6 p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-4">
                <h2 className="text-lg font-bold text-[var(--text-primary)]">
                  {lang === 'bn'
                    ? 'ব্র্যান্ডিং, হেল্পলাইন ও ডাইনামিক পেমেন্ট গেটওয়ে'
                    : 'Organization Branding, Helpline & Dynamic Gateways'}
                </h2>
                {settingsSavedMsg && (
                  <span
                    className={`text-xs font-semibold ${
                      settingsSavedMsg.type === 'ok'
                        ? 'text-[var(--status-success)]'
                        : 'text-[var(--status-danger)]'
                    }`}
                  >
                    {settingsSavedMsg.text}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                    Organization Name (English)
                  </label>
                  <input
                    type="text"
                    required
                    value={settingsForm.nameEn}
                    onChange={(e) => setSettingsForm({ ...settingsForm, nameEn: e.target.value })}
                    className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-hairline)] px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                    Organization Name (বাংলা)
                  </label>
                  <input
                    type="text"
                    required
                    value={settingsForm.nameBn}
                    onChange={(e) => setSettingsForm({ ...settingsForm, nameBn: e.target.value })}
                    className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-hairline)] px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                    Tagline (English)
                  </label>
                  <input
                    type="text"
                    required
                    value={settingsForm.taglineEn}
                    onChange={(e) => setSettingsForm({ ...settingsForm, taglineEn: e.target.value })}
                    className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-hairline)] px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                    Tagline (বাংলা)
                  </label>
                  <input
                    type="text"
                    required
                    value={settingsForm.taglineBn}
                    onChange={(e) => setSettingsForm({ ...settingsForm, taglineBn: e.target.value })}
                    className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-hairline)] px-3 text-sm"
                  />
                </div>

                {/* Logo & Cover Upload */}
                <div className="rounded-xl border border-[var(--border-hairline)] p-3">
                  <label className="mb-2 block text-xs font-semibold text-[var(--text-muted)]">
                    Organization Logo (Max 2 MB)
                  </label>
                  <div className="flex items-center gap-3">
                    <img
                      src={settingsForm.logoUrl}
                      alt="Logo preview"
                      className="h-12 w-12 rounded-lg border border-[var(--border-hairline)] bg-white object-contain p-1"
                    />
                    <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-semibold hover:bg-[var(--surface-subtle)]">
                      <Upload className="h-3.5 w-3.5 text-[var(--brand-primary)]" />
                      <span>Upload Logo</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadBrandImage('logoUrl', f);
                        }}
                        className="sr-only"
                      />
                    </label>
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--border-hairline)] p-3">
                  <label className="mb-2 block text-xs font-semibold text-[var(--text-muted)]">
                    Portal Cover Banner Image (Max 2 MB)
                  </label>
                  <div className="flex items-center gap-3">
                    <img
                      src={settingsForm.coverImageUrl}
                      alt="Cover preview"
                      className="h-12 w-20 rounded-lg border border-[var(--border-hairline)] object-cover"
                    />
                    <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-semibold hover:bg-[var(--surface-subtle)]">
                      <Upload className="h-3.5 w-3.5 text-[var(--brand-primary)]" />
                      <span>Upload Cover</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadBrandImage('coverImageUrl', f);
                        }}
                        className="sr-only"
                      />
                    </label>
                  </div>
                </div>

                {/* Helpline & Address */}
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                    Helpline Phone
                  </label>
                  <input
                    type="text"
                    required
                    value={settingsForm.helplinePhone}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, helplinePhone: e.target.value })
                    }
                    className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                    Helpline Email
                  </label>
                  <input
                    type="email"
                    required
                    value={settingsForm.helplineEmail}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, helplineEmail: e.target.value })
                    }
                    className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-hairline)] px-3 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                    Head Office Address
                  </label>
                  <input
                    type="text"
                    required
                    value={settingsForm.address}
                    onChange={(e) => setSettingsForm({ ...settingsForm, address: e.target.value })}
                    className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-hairline)] px-3 text-sm"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                    Primary Accent Color
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={settingsForm.primaryColor}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, primaryColor: e.target.value })
                      }
                      className="h-11 w-14 cursor-pointer rounded border border-[var(--border-hairline)]"
                    />
                    <input
                      type="text"
                      value={settingsForm.primaryColor}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, primaryColor: e.target.value })
                      }
                      className="min-h-[44px] flex-1 rounded-[10px] border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                    Secondary Navy / Dark Surface Color
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={settingsForm.navyColor}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, navyColor: e.target.value })
                      }
                      className="h-11 w-14 cursor-pointer rounded border border-[var(--border-hairline)]"
                    />
                    <input
                      type="text"
                      value={settingsForm.navyColor}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, navyColor: e.target.value })
                      }
                      className="min-h-[44px] flex-1 rounded-[10px] border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                    Contact Timeline Notice (English)
                  </label>
                  <input
                    type="text"
                    required
                    value={settingsForm.contactWindowEn}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, contactWindowEn: e.target.value })
                    }
                    className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-hairline)] px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                    Contact Timeline Notice (বাংলা)
                  </label>
                  <input
                    type="text"
                    required
                    value={settingsForm.contactWindowBn}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, contactWindowBn: e.target.value })
                    }
                    className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-hairline)] px-3 text-sm"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2 sm:col-span-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      ID Prefix
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={6}
                      value={settingsForm.idPrefix}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, idPrefix: e.target.value.toUpperCase() })
                      }
                      className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm uppercase"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Fee (BDT)
                    </label>
                    <input
                      type="number"
                      required
                      value={settingsForm.feeAmount}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, feeAmount: Number(e.target.value) })
                      }
                      className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                      Deadline Days
                    </label>
                    <input
                      type="number"
                      required
                      value={settingsForm.deadlineDays}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, deadlineDays: Number(e.target.value) })
                      }
                      className="min-h-[44px] w-full rounded-[10px] border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                    />
                  </div>
                </div>
              </div>

              {/* Dynamic Payment Gateway Builder */}
              <div className="space-y-3 border-t border-[var(--border-hairline)] pt-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
                      <CreditCard className="h-4 w-4 text-[var(--brand-primary)]" />
                      <span>
                        {lang === 'bn'
                          ? 'ডাইনামিক পেমেন্ট গেটওয়ে বিল্ডার'
                          : 'Dynamic Payment Gateway Builder'}
                      </span>
                    </h3>
                    <p className="text-xs text-[var(--text-muted)]">
                      Add, edit, toggle, or remove bKash, Nagad, Rocket, Upay, or Bank channels. Active gateways appear immediately in Step 5.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddGateway}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--brand-primary)] px-3 text-xs font-semibold text-[var(--brand-primary)] hover:bg-[var(--brand-primary)]/5"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{lang === 'bn' ? 'নতুন গেটওয়ে যোগ করুন' : 'Add Gateway'}</span>
                  </button>
                </div>

                <div className="space-y-3">
                  {settingsForm.paymentConfig.map((pc, idx) => (
                    <div
                      key={pc.id || idx}
                      className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/40 p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <input
                            type="color"
                            value={pc.badgeColor || '#0E9F8E'}
                            onChange={(e) => {
                              const next = [...settingsForm.paymentConfig];
                              next[idx] = { ...next[idx], badgeColor: e.target.value };
                              setSettingsForm({ ...settingsForm, paymentConfig: next });
                            }}
                            title="Gateway Badge Color"
                            className="h-7 w-7 cursor-pointer rounded border border-[var(--border-hairline)]"
                          />
                          <span className="text-xs font-bold text-[var(--text-primary)]">
                            Gateway #{idx + 1}
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold">
                            <input
                              type="checkbox"
                              checked={pc.isActive !== false}
                              onChange={(e) => {
                                const next = [...settingsForm.paymentConfig];
                                next[idx] = { ...next[idx], isActive: e.target.checked };
                                setSettingsForm({ ...settingsForm, paymentConfig: next });
                              }}
                              className="h-4 w-4 accent-[var(--brand-primary)]"
                            />
                            <span>{pc.isActive !== false ? 'Active' : 'Disabled'}</span>
                          </label>
                          {settingsForm.paymentConfig.length > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                const next = settingsForm.paymentConfig.filter((_, i) => i !== idx);
                                setSettingsForm({ ...settingsForm, paymentConfig: next });
                              }}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--status-danger)] hover:underline"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <input
                          type="text"
                          required
                          placeholder="Gateway Name (e.g. bKash, Rocket)"
                          value={pc.method}
                          onChange={(e) => {
                            const next = [...settingsForm.paymentConfig];
                            next[idx] = { ...next[idx], method: e.target.value };
                            setSettingsForm({ ...settingsForm, paymentConfig: next });
                          }}
                          className="min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 text-xs font-semibold"
                        />
                        <input
                          type="text"
                          required
                          placeholder="Account / Merchant Number"
                          value={pc.accountNumber}
                          onChange={(e) => {
                            const next = [...settingsForm.paymentConfig];
                            next[idx] = { ...next[idx], accountNumber: e.target.value };
                            setSettingsForm({ ...settingsForm, paymentConfig: next });
                          }}
                          className="min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 font-mono-tabular text-xs"
                        />
                        <input
                          type="text"
                          required
                          placeholder="Type (Merchant / Personal / BEFTN)"
                          value={pc.accountType}
                          onChange={(e) => {
                            const next = [...settingsForm.paymentConfig];
                            next[idx] = { ...next[idx], accountType: e.target.value };
                            setSettingsForm({ ...settingsForm, paymentConfig: next });
                          }}
                          className="min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 text-xs"
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <input
                          type="text"
                          required
                          placeholder="Instructions (English)"
                          value={pc.instructionsEn}
                          onChange={(e) => {
                            const next = [...settingsForm.paymentConfig];
                            next[idx] = { ...next[idx], instructionsEn: e.target.value };
                            setSettingsForm({ ...settingsForm, paymentConfig: next });
                          }}
                          className="min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 text-xs"
                        />
                        <input
                          type="text"
                          required
                          placeholder="Instructions (বাংলা)"
                          value={pc.instructionsBn}
                          onChange={(e) => {
                            const next = [...settingsForm.paymentConfig];
                            next[idx] = { ...next[idx], instructionsBn: e.target.value };
                            setSettingsForm({ ...settingsForm, paymentConfig: next });
                          }}
                          className="min-h-[40px] rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 text-xs"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Form Field Customization */}
              <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
                <h3 className="text-sm font-bold text-[var(--text-primary)]">
                  {lang === 'bn' ? 'আবেদন ফর্ম ফিল্ড কাস্টমাইজেশন' : 'Application Form Field Toggles'}
                </h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {(
                    [
                      { key: 'requireFatherName', label: "Require Father's Name" },
                      { key: 'requireMotherName', label: "Require Mother's Name" },
                      { key: 'requireAddress', label: 'Require Present Address' },
                      { key: 'showExpectedSalary', label: 'Show Expected Salary Field' },
                      { key: 'requireExperience', label: 'Require Work Experience' },
                    ] as const
                  ).map((item) => (
                    <label
                      key={item.key}
                      className="flex min-h-[42px] cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-medium"
                    >
                      <input
                        type="checkbox"
                        checked={settingsForm.customFields[item.key]}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            customFields: {
                              ...settingsForm.customFields,
                              [item.key]: e.target.checked,
                            },
                          })
                        }
                        className="h-4 w-4 accent-[var(--brand-primary)]"
                      />
                      <span>{item.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* White-label Floating Sticky Footer Trust Badge */}
              <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[var(--text-primary)]">
                      {lang === 'bn'
                        ? 'ফ্লোটিং স্টিকি ট্রাস্ট ব্যাজ (Bottom-Right Sticky Badge)'
                        : 'Floating Sticky Trust Badge (Bottom-Right Attribution Pill)'}
                    </h3>
                    <p className="text-xs text-[var(--text-muted)]">
                      {lang === 'bn'
                        ? 'ওয়েবসাইটের নিচে ডানদিকে থাকা স্টিকি ব্যাজের লেখা ও দৃশ্যমানতা এখান থেকে পরিবর্তন করুন।'
                        : 'Customize or toggle the fixed bottom-right trust badge shown above the footer.'}
                    </p>
                  </div>
                  <div className="inline-flex min-h-[36px] items-center gap-2 rounded-full bg-[var(--brand-navy,#0B1F3A)] px-4 py-1.5 text-xs font-bold text-white shadow-sm">
                    <img
                      src={settingsForm.logoUrl || '/assets/aistudio/AB_Bank_logo_5403eb8a.png'}
                      alt=""
                      className="h-4 w-4 rounded-full bg-white object-contain p-0.5"
                    />
                    <span>
                      {settingsForm.customFields.poweredByText?.trim() ||
                        `Powered by ${settingsForm.nameEn || 'AB Bank'}`}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="flex min-h-[42px] cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={settingsForm.customFields.poweredByEnabled !== false}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          customFields: {
                            ...settingsForm.customFields,
                            poweredByEnabled: e.target.checked,
                          },
                        })
                      }
                      className="h-4 w-4 accent-[var(--brand-primary)]"
                    />
                    <span>
                      {lang === 'bn'
                        ? 'ওয়েবসাইটে স্টিকি ব্যাজ চালু রাখুন'
                        : 'Show floating sticky trust badge'}
                    </span>
                  </label>
                  <div>
                    <input
                      type="text"
                      maxLength={80}
                      value={settingsForm.customFields.poweredByText ?? ''}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          customFields: {
                            ...settingsForm.customFields,
                            poweredByText: e.target.value,
                          },
                        })
                      }
                      placeholder="Powered by AB Bank"
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-semibold"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end">
                <button type="submit" disabled={actionBusy} className="btn-primary px-6 text-sm">
                  {actionBusy ? 'Saving...' : lang === 'bn' ? 'সেটিংস সেভ করুন' : 'Save Settings'}
                </button>
              </div>
            </form>
          )}

          {activeTab === 'settings' && (
            <div className="card-surface space-y-3 p-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#00684A] text-white">
                    <Database className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-[var(--text-primary)]">
                      {lang === 'bn'
                        ? 'MongoDB Atlas ডাটাবেস কানেকশন ও ব্যাকআপ সিঙ্ক'
                        : 'MongoDB Atlas Database Connection & Auto-Sync'}
                    </h3>
                    <p className="text-xs text-[var(--text-muted)]">
                      {mongoStatus?.configured
                        ? `${mongoStatus.maskedUri} · DB: ${mongoStatus.databaseName}`
                        : lang === 'bn'
                        ? 'এই প্রতিষ্ঠানের সার্কুলার ও আবেদনকারীর ডাটা সরাসরি আপনার MongoDB Atlas ক্লাস্টারে কানেক্ট ও সিঙ্ক করুন।'
                        : 'Connect your MongoDB Atlas URI to mirror this organization’s circulars & applicants.'}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {mongoStatus?.configured && (
                    <button
                      type="button"
                      disabled={mongoSyncBusy}
                      onClick={handleQuickSyncMongo}
                      className="inline-flex min-h-[42px] items-center gap-1.5 rounded-[10px] border border-[#00684A] px-3.5 text-xs font-bold text-[#00684A] hover:bg-[#00684A]/10 disabled:opacity-50 whitespace-nowrap"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${mongoSyncBusy ? 'animate-spin' : ''}`} />
                      <span>{lang === 'bn' ? '১-ক্লিক সিঙ্ক' : 'Sync Now'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setMongoDialogOpen(true)}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-[10px] bg-[#00684A] px-4 text-xs font-bold text-white hover:opacity-95 whitespace-nowrap"
                  >
                    <Database className="h-3.5 w-3.5" />
                    <span>
                      {mongoStatus?.configured
                        ? lang === 'bn'
                          ? 'MongoDB সেটিংস ও সিঙ্ক'
                          : 'Manage MongoDB & Sync'
                        : lang === 'bn'
                        ? 'MongoDB কানেক্ট করুন'
                        : 'Connect MongoDB'}
                    </span>
                  </button>
                </div>
              </div>
              {mongoSyncFeedback && (
                <p
                  className={`rounded-lg px-3 py-2 text-xs font-semibold ${
                    mongoSyncFeedback.type === 'ok'
                      ? 'bg-[#00684A]/10 text-[#00684A]'
                      : 'bg-[var(--status-danger)]/10 text-[var(--status-danger)]'
                  }`}
                >
                  {mongoSyncFeedback.text}
                </p>
              )}
            </div>
          )}

          {/* TAB 4: JOB CIRCULARS (Unlimited, 3-State Status, Create/Edit/Delete) */}
          {activeTab === 'jobs' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-bold text-[var(--text-primary)]">
                    {lang === 'bn' ? 'সার্কুলার ও পদের তালিকা' : 'Job Circulars & Positions'} ({tenantJobs.length})
                  </h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    {lang === 'bn'
                      ? 'আনলিমিটেড সার্কুলার তৈরি করুন এবং প্রতিটি সার্কুলার Active, Paused বা Deactivated হিসেবে নিয়ন্ত্রণ করুন।'
                      : 'Add unlimited circulars and control visibility with 3 states: Active (public), Paused (temporarily hidden), or Deactivated (archived).'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openCreateJobModal}
                  className="btn-primary inline-flex items-center gap-2 px-4 text-xs"
                >
                  <Plus className="h-4 w-4" />
                  <span>{lang === 'bn' ? 'নতুন সার্কুলার যোগ করুন' : 'Add Job Circular'}</span>
                </button>
              </div>

              {jobActionBanner && (
                <div
                  className={`card-surface px-4 py-3 text-xs font-medium ${
                    jobActionBanner.type === 'ok'
                      ? 'border-[var(--status-success)]/30 text-[var(--status-success)]'
                      : 'border-[var(--status-danger)]/30 text-[var(--status-danger)]'
                  }`}
                >
                  {jobActionBanner.text}
                </div>
              )}

              <div className="card-surface divide-y divide-[var(--border-hairline)]">
                {tenantJobs.length === 0 ? (
                  <div className="p-8 text-center text-sm text-[var(--text-muted)]">
                    No job circulars created yet.
                  </div>
                ) : (
                  tenantJobs.map((j) => {
                    const posStat = (dashboard?.positionBreakdown || []).find(
                      (p: any) => p.jobId === j.id
                    );
                    const cStatus: CircularStatus =
                      j.circularStatus || (j.isActive ? 'active' : 'paused');
                    return (
                      <div key={j.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                            <span className="font-mono-tabular font-semibold text-[var(--brand-primary)]">
                              {j.code}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{lang === 'bn' ? j.departmentBn : j.departmentEn}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-tabular">Deadline: {j.deadlineDate}</span>
                          </div>
                          <p className="mt-1 font-bold text-[var(--text-primary)]">
                            {lang === 'bn' ? j.titleBn : j.titleEn}
                          </p>
                          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                            {t.vacancies}: <span className="font-mono-tabular font-semibold">{j.vacancies}</span>
                            {posStat && (
                              <>
                                {' · '}
                                Applicants:{' '}
                                <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                                  {posStat.applicantCount}
                                </span>
                                {' · '}
                                Verified:{' '}
                                <span className="font-mono-tabular font-semibold text-[var(--status-success)]">
                                  {posStat.verifiedCount}
                                </span>
                              </>
                            )}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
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
                                disabled={actionBusy}
                                onClick={() => handleSetJobStatus(j, st.id)}
                                className={`min-h-[32px] rounded-md px-2.5 text-[11px] font-semibold transition-colors ${
                                  cStatus === st.id
                                    ? st.activeCls
                                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-card)]'
                                }`}
                              >
                                {st.label}
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={() => openEditJobModal(j)}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>Edit</span>
                          </button>
                          {confirmDeleteJobId === j.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={actionBusy}
                                onClick={() => handleDeleteJob(j, true)}
                                className="min-h-[36px] rounded-lg bg-[var(--status-danger)] px-2.5 text-xs font-bold text-white"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteJobId(null)}
                                className="min-h-[36px] rounded-lg border border-[var(--border-hairline)] px-2 text-xs"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={() => setConfirmDeleteJobId(j.id)}
                              className="min-h-[36px] rounded-lg border border-[var(--border-hairline)] px-2.5 text-xs text-[var(--status-danger)] hover:bg-[var(--status-danger)]/10"
                              aria-label={`Delete ${j.code}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Create / Edit Job Circular Modal */}
      {jobModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="card-surface max-h-[92vh] w-full max-w-2xl overflow-y-auto p-6">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <h3 className="text-lg font-bold text-[var(--text-primary)]">
                {jobForm.id ? 'Edit Job Circular' : 'Publish New Job Circular'}
              </h3>
              <button
                type="button"
                onClick={() => setJobModalOpen(false)}
                className="min-h-[40px] min-w-[40px] rounded-lg p-2 text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveJob} className="mt-4 space-y-4">
              {jobError && (
                <p className="rounded-lg bg-[var(--status-danger)]/10 p-3 text-xs font-semibold text-[var(--status-danger)]">
                  {jobError}
                </p>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <input
                  type="text"
                  required
                  placeholder="Code (e.g. SO-2026-04)"
                  value={jobForm.code}
                  onChange={(e) => setJobForm({ ...jobForm, code: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                />
                <input
                  type="number"
                  required
                  min={1}
                  placeholder="Vacancies"
                  value={jobForm.vacancies}
                  onChange={(e) => setJobForm({ ...jobForm, vacancies: Number(e.target.value) })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                />
                <input
                  type="date"
                  required
                  value={jobForm.deadlineDate}
                  onChange={(e) => setJobForm({ ...jobForm, deadlineDate: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 font-mono-tabular text-sm"
                />
                <select
                  value={jobForm.circularStatus}
                  onChange={(e) =>
                    setJobForm({ ...jobForm, circularStatus: e.target.value as CircularStatus })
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
                  value={jobForm.titleEn}
                  onChange={(e) => setJobForm({ ...jobForm, titleEn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Position Title (বাংলা)"
                  value={jobForm.titleBn}
                  onChange={(e) => setJobForm({ ...jobForm, titleBn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Department (English)"
                  value={jobForm.departmentEn}
                  onChange={(e) => setJobForm({ ...jobForm, departmentEn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Department (বাংলা)"
                  value={jobForm.departmentBn}
                  onChange={(e) => setJobForm({ ...jobForm, departmentBn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Education Requirement (English)"
                  value={jobForm.educationReqEn}
                  onChange={(e) => setJobForm({ ...jobForm, educationReqEn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Education Requirement (বাংলা)"
                  value={jobForm.educationReqBn}
                  onChange={(e) => setJobForm({ ...jobForm, educationReqBn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Experience Requirement (English)"
                  value={jobForm.experienceReqEn}
                  onChange={(e) => setJobForm({ ...jobForm, experienceReqEn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Experience Requirement (বাংলা)"
                  value={jobForm.experienceReqBn}
                  onChange={(e) => setJobForm({ ...jobForm, experienceReqBn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Age Limit (English)"
                  value={jobForm.ageLimitEn}
                  onChange={(e) => setJobForm({ ...jobForm, ageLimitEn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Age Limit (বাংলা)"
                  value={jobForm.ageLimitBn}
                  onChange={(e) => setJobForm({ ...jobForm, ageLimitBn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Salary Range (English)"
                  value={jobForm.salaryRangeEn}
                  onChange={(e) => setJobForm({ ...jobForm, salaryRangeEn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Salary Range (বাংলা)"
                  value={jobForm.salaryRangeBn}
                  onChange={(e) => setJobForm({ ...jobForm, salaryRangeBn: e.target.value })}
                  className="min-h-[42px] rounded-lg border border-[var(--border-hairline)] px-3 text-sm"
                />
                <textarea
                  rows={2}
                  required
                  placeholder="Circular Summary (English)"
                  value={jobForm.circularSummaryEn}
                  onChange={(e) => setJobForm({ ...jobForm, circularSummaryEn: e.target.value })}
                  className="rounded-lg border border-[var(--border-hairline)] p-2.5 text-sm sm:col-span-2"
                />
                <textarea
                  rows={2}
                  required
                  placeholder="Circular Summary (বাংলা)"
                  value={jobForm.circularSummaryBn}
                  onChange={(e) => setJobForm({ ...jobForm, circularSummaryBn: e.target.value })}
                  className="rounded-lg border border-[var(--border-hairline)] p-2.5 text-sm sm:col-span-2"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-[var(--border-hairline)] pt-3">
                <button
                  type="button"
                  onClick={() => setJobModalOpen(false)}
                  className="min-h-[40px] rounded-lg border border-[var(--border-hairline)] px-4 text-xs"
                >
                  Cancel
                </button>
                <button type="submit" disabled={actionBusy} className="btn-primary px-5 text-xs">
                  {actionBusy ? 'Saving...' : jobForm.id ? 'Update Circular' : 'Publish Circular'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Application Detail & Exam Seat Plan Modal */}
      {detailApp && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="card-surface max-h-[92vh] w-full max-w-3xl overflow-y-auto p-6">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <div>
                <p className="font-mono-tabular text-xs font-bold text-[var(--brand-primary)]">
                  {detailApp.application.applicationCode || 'DRAFT'} · {detailApp.application.status}
                </p>
                <h3 className="text-lg font-bold text-[var(--text-primary)]">
                  {detailApp.application.fullName}
                </h3>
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
                  <span className="text-[var(--text-muted)]">Payment</span>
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

              {/* Academic & Experience Records */}
              {parsedDetailEducation.length > 0 && (
                <div>
                  <p className="mb-2 text-xs font-bold text-[var(--text-primary)]">
                    Academic Qualifications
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
                    Work Experience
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

              {/* Decrypted Documents (All Uploaded Docs with Image/PDF Preview + Zoom) */}
              {detailApp.documents.length > 0 && (
                <div>
                  <p className="mb-2 text-xs font-bold text-[var(--text-primary)]">
                    AES-256 Decrypted Applicant Documents ({detailApp.documents.length})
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
                      const isImg =
                        doc.mimeType.startsWith('image/') ||
                        doc.dataUri.startsWith('data:image/');
                      return (
                        <div
                          key={doc.id}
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
                                    dataUri: doc.dataUri,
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
                                    dataUri: doc.dataUri,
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

              {previewDoc && (
                <div
                  className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4"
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

              {/* Waiting Reason & Duration (Visible to Applicant on Status Search when Waiting) */}
              <div className="space-y-3 rounded-xl border border-amber-400/50 bg-amber-50/60 p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-amber-900">
                    {lang === 'bn'
                      ? 'ওয়েটিং-এ রাখার কারণ ও সময়সীমা (আবেদনকারী সার্চ করলে দেখতে পাবেন)'
                      : 'Waiting Reason & Duration (Shown to Applicant on ID Search)'}
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-amber-950">
                      {lang === 'bn' ? 'ওয়েটিং-এ রাখার কারণ' : 'Reason for Waiting'}
                    </label>
                    <input
                      type="text"
                      value={waitingReasonInput}
                      onChange={(e) => setWaitingReasonInput(e.target.value)}
                      placeholder={
                        lang === 'bn'
                          ? 'যেমন: ডকুমেন্ট যাচাই চলছে / পেমেন্ট ভেরিফিকেশন বাকি'
                          : 'e.g. Document verification pending'
                      }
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
                      placeholder={
                        lang === 'bn'
                          ? 'যেমন: ৭ কার্যদিবস / ১৫ দিন'
                          : 'e.g. 7 Working Days / 15 Days'
                      }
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

              {/* Exam / Interview Seat Plan & Time */}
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
                  Admin Verification Notes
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
                  disabled={actionBusy}
                  onClick={() =>
                    handleUpdateAppStatus(detailApp.application.id, 'rejected', 'rejected', {
                      fromModal: true,
                    })
                  }
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-[10px] border border-[var(--status-danger)] px-4 text-xs font-semibold text-[var(--status-danger)] hover:bg-[var(--status-danger)]/10 whitespace-nowrap"
                >
                  <XCircle className="h-4 w-4" />
                  <span>Reject Application</span>
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() =>
                    handleUpdateAppStatus(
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
                  disabled={actionBusy}
                  onClick={() =>
                    handleUpdateAppStatus(detailApp.application.id, undefined, undefined, {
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
                  disabled={actionBusy}
                  onClick={() =>
                    handleUpdateAppStatus(detailApp.application.id, 'verified', 'approved', {
                      fromModal: true,
                    })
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

      {/* Organization-scoped MongoDB Atlas Connection & Guide Dialog */}
      <MongoConnectDialog
        open={mongoDialogOpen}
        onClose={() => setMongoDialogOpen(false)}
        lang={lang}
        token={token}
        scope="tenant"
        tenantId={selectedTenantId}
        organizationName={
          currentTenant ? (lang === 'bn' ? currentTenant.nameBn : currentTenant.nameEn) : undefined
        }
        onStatusChanged={setMongoStatus}
        onSessionExpired={onSessionExpired}
      />
    </div>
  );
};
