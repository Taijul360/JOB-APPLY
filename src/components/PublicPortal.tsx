import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  CreditCard,
  FileSearch,
  FileText,
  GraduationCap,
  KeyRound,
  Mail,
  MapPin,
  Phone,
  Search,
  ShieldCheck,
  Sparkles,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { copy } from '../shared/i18n';
import type { JobPost, Lang, PaymentChannel, Tenant } from '../shared/types';

interface PublicPortalProps {
  lang: Lang;
  tenant: Tenant;
  jobs: JobPost[];
  isClosed?: boolean;
  closedReason?: 'suspended' | 'expired' | null;
  onStartApply: (jobPostId?: number) => void;
  onResumeDraft: (draftToken: string) => void;
  onOpenTrackCopy: () => void;
  onSecretLogoTrigger: () => void;
}

const DEFAULT_COVER = '/assets/aistudio/AB-Bank-Photo-.-1-768x512_360655f5.jpg';

export const PublicPortal: React.FC<PublicPortalProps> = ({
  lang,
  tenant,
  jobs,
  isClosed = false,
  onStartApply,
  onResumeDraft,
  onOpenTrackCopy,
  onSecretLogoTrigger,
}) => {
  const t = copy[lang];
  const [heroImgError, setHeroImgError] = useState(false);
  const [logoImgError, setLogoImgError] = useState(false);
  const [selectedJobId, setSelectedJobId] = useState<number>(jobs[0]?.id || 0);
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [showOtpModal, setShowOtpModal] = useState(false);
  const [showCircularModal, setShowCircularModal] = useState(false);

  // 5-click secret logo trigger (within 2.2s window)
  const clickTimestampsRef = useRef<number[]>([]);
  const handleLogoClick = () => {
    const now = Date.now();
    const recent = clickTimestampsRef.current.filter((ts) => now - ts < 2200);
    recent.push(now);
    clickTimestampsRef.current = recent;
    if (recent.length >= 5) {
      clickTimestampsRef.current = [];
      onSecretLogoTrigger();
    }
  };

  // OTP Recovery State
  const [otpMobile, setOtpMobile] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpStep, setOtpStep] = useState<'mobile' | 'verify'>('mobile');
  const [otpHint, setOtpHint] = useState<string | null>(null);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [otpBusy, setOtpBusy] = useState(false);

  // Circular-in-Box State
  const [circularText, setCircularText] = useState('');
  const [circularFile, setCircularFile] = useState<{ base64: string; mimeType: string; name: string } | null>(null);
  const [extractBusy, setExtractBusy] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [extractedData, setExtractedData] = useState<Record<string, any> | null>(null);

  const activeJob = jobs.find((j) => j.id === selectedJobId) || jobs[0] || null;

  let paymentChannels: PaymentChannel[] = [];
  try {
    paymentChannels = (JSON.parse(tenant.paymentConfigJson) as PaymentChannel[]).filter(
      (c) => c.isActive !== false
    );
  } catch {
    paymentChannels = [];
  }

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setOtpError(null);
    setOtpBusy(true);
    try {
      const res = await fetch('/api/otp/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantSlug: tenant.slug, mobile: otpMobile }),
      });
      const data = await res.json();
      if (!res.ok) {
        setOtpError(data.error || 'OTP request failed');
      } else {
        setOtpHint(data.demoOtpHint || null);
        setOtpStep('verify');
      }
    } catch {
      setOtpError('Network error while requesting OTP.');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setOtpError(null);
    setOtpBusy(true);
    try {
      const res = await fetch('/api/otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantSlug: tenant.slug, mobile: otpMobile, otp: otpCode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setOtpError(data.error || 'OTP verification failed');
      } else {
        setShowOtpModal(false);
        onResumeDraft(data.draftToken);
      }
    } catch {
      setOtpError('Network error verifying OTP.');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleCircularFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setExtractError(lang === 'bn' ? 'ফাইল ৪ MB এর কম হতে হবে' : 'File must be under 4 MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const resStr = String(reader.result || '');
      const base64 = resStr.split(',')[1] || '';
      setCircularFile({ base64, mimeType: file.type || 'image/jpeg', name: file.name });
      setExtractError(null);
    };
    reader.readAsDataURL(file);
  };

  const handleExtractCircular = async (e: React.FormEvent) => {
    e.preventDefault();
    setExtractError(null);
    setExtractBusy(true);
    setExtractedData(null);
    try {
      const res = await fetch('/api/circular/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          circularText,
          fileBase64: circularFile?.base64,
          mimeType: circularFile?.mimeType,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setExtractError(data.error || 'Extraction failed');
      } else {
        setExtractedData(data.extracted);
      }
    } catch {
      setExtractError('Network error during circular extraction.');
    } finally {
      setExtractBusy(false);
    }
  };

  if (isClosed) {
    return (
      <div className="mx-auto max-w-[680px] px-4 py-16 sm:px-6">
        <div className="card-surface p-8 text-center sm:p-10">
          <div className="mx-auto flex justify-center">
            {!logoImgError ? (
              <img
                src={tenant.logoUrl}
                alt={lang === 'bn' ? tenant.nameBn : tenant.nameEn}
                onClick={handleLogoClick}
                onError={() => setLogoImgError(true)}
                className="h-16 w-16 cursor-default rounded-xl border border-[var(--border-hairline)] bg-white object-contain p-1.5"
              />
            ) : (
              <div
                onClick={handleLogoClick}
                className="flex h-16 w-16 cursor-default items-center justify-center rounded-xl bg-[var(--brand-navy)] text-lg font-bold text-white"
              >
                {tenant.idPrefix}
              </div>
            )}
          </div>
          <AlertTriangle className="mx-auto mt-5 h-10 w-10 text-[var(--status-warning)]" />
          <h1 className="mt-4 text-2xl font-bold text-[var(--text-primary)]">{t.portalClosedTitle}</h1>
          <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">{t.portalClosedDesc}</p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-4 border-t border-[var(--border-hairline)] pt-5 text-xs text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <Phone className="h-3.5 w-3.5 text-[var(--brand-primary)]" />
              {tenant.helplinePhone}
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <Mail className="h-3.5 w-3.5 text-[var(--brand-primary)]" />
              {tenant.helplineEmail}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenTrackCopy}
            className="mt-6 inline-flex min-h-[44px] items-center gap-2 rounded-[10px] border border-[var(--border-hairline)] px-5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
          >
            <Search className="h-4 w-4 text-[var(--brand-primary)]" />
            <span>{t.trackCopy}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
      <div className="space-y-10 pb-16 pt-6">
        {/* Hero Split */}
        <section className="animate-fade-slide-up mx-auto max-w-[1200px] px-4 sm:px-6">
          <div className="card-surface overflow-hidden">
            <div className="grid grid-cols-1 items-stretch lg:grid-cols-12">
              <div className="flex flex-col justify-between p-6 sm:p-10 lg:col-span-7">
                <div className="space-y-5">
                  <div className="flex items-center gap-4">
                    {!logoImgError ? (
                      <img
                        key={tenant.logoUrl}
                        src={tenant.logoUrl}
                        alt={lang === 'bn' ? tenant.nameBn : tenant.nameEn}
                        width={56}
                        height={56}
                        decoding="async"
                        fetchPriority="high"
                        referrerPolicy="no-referrer"
                        onClick={handleLogoClick}
                        onError={() => setLogoImgError(true)}
                        className="h-14 w-14 cursor-default select-none rounded-xl border border-[var(--border-hairline)] bg-white object-contain p-1.5"
                      />
                    ) : (
                      <div
                        onClick={handleLogoClick}
                        className="flex h-14 w-14 cursor-default select-none items-center justify-center rounded-xl bg-[var(--brand-navy)] text-lg font-bold text-white"
                      >
                        {tenant.idPrefix}
                      </div>
                    )}
                    <div>
                      <p className="text-xs font-medium text-[var(--brand-primary)]">
                        {t.heroKicker}
                      </p>
                      <p className="text-sm font-semibold text-[var(--text-primary)]">
                        {lang === 'bn' ? tenant.nameBn : tenant.nameEn}
                      </p>
                    </div>
                  </div>

                  <h1 className="text-3xl font-bold leading-tight tracking-tight text-[var(--text-primary)] sm:text-4xl [text-wrap:balance]">
                    {lang === 'bn' ? tenant.taglineBn : tenant.taglineEn}
                  </h1>

                  {activeJob && (
                    <p className="max-w-2xl text-base leading-relaxed text-[var(--text-secondary)]">
                      {lang === 'bn' ? activeJob.circularSummaryBn : activeJob.circularSummaryEn}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-[var(--text-muted)]">
                    <span>
                      {lang === 'bn'
                        ? `${jobs.length}টি সক্রিয় নিয়োগ বিজ্ঞপ্তি`
                        : `${jobs.length} Active Recruitment Circulars`}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {t.fee}: ৳{tenant.feeAmount}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>AES-256 Encrypted Documents</span>
                  </div>

                  {/* Organization Helpline & Address Line */}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[var(--border-hairline)] pt-3 text-xs text-[var(--text-muted)]">
                    <span className="inline-flex items-center gap-1.5">
                      <Phone className="h-3.5 w-3.5 text-[var(--brand-primary)]" />
                      <span className="font-mono-tabular">{tenant.helplinePhone}</span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1.5">
                      <Mail className="h-3.5 w-3.5 text-[var(--brand-primary)]" />
                      <span>{tenant.helplineEmail}</span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 text-[var(--brand-primary)]" />
                      <span>{tenant.address}</span>
                    </span>
                  </div>
                </div>

                <div className="mt-7 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => onStartApply(activeJob?.id)}
                    className="btn-primary inline-flex min-h-[46px] items-center gap-2 px-6 py-2.5 text-sm whitespace-nowrap hover:-translate-y-0.5 active:scale-[0.99]"
                  >
                    <span>{t.applyNow}</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    onClick={onOpenTrackCopy}
                    className="inline-flex min-h-[46px] items-center gap-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-subtle)] whitespace-nowrap"
                  >
                    <Search className="h-4 w-4 text-[var(--brand-primary)]" />
                    <span>{t.trackCopy}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setOtpStep('mobile');
                      setOtpError(null);
                      setOtpHint(null);
                      setShowOtpModal(true);
                    }}
                    className="inline-flex min-h-[46px] items-center gap-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-subtle)] whitespace-nowrap"
                  >
                    <KeyRound className="h-4 w-4 text-[var(--brand-primary)]" />
                    <span>{t.resumeDraft}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowPreviewModal(true)}
                    className="inline-flex min-h-[46px] items-center gap-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-subtle)] whitespace-nowrap"
                  >
                    <FileText className="h-4 w-4 text-[var(--text-muted)]" />
                    <span>{t.previewForm}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowCircularModal(true)}
                    className="inline-flex min-h-[46px] items-center gap-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-subtle)] whitespace-nowrap"
                  >
                    <Sparkles className="h-4 w-4 text-[var(--brand-primary)]" />
                    <span>{t.circularInBox}</span>
                  </button>
                </div>
              </div>

              <div className="relative min-h-[260px] bg-[var(--brand-navy)] lg:col-span-5">
                {!heroImgError ? (
                  <img
                    key={tenant.coverImageUrl || DEFAULT_COVER}
                    src={tenant.coverImageUrl || DEFAULT_COVER}
                    alt={lang === 'bn' ? tenant.nameBn : tenant.nameEn}
                    decoding="async"
                    fetchPriority="high"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgError(true)}
                    className="h-full w-full object-cover object-bottom"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-[var(--brand-navy)] p-8 text-white">
                    <div className="text-center">
                      <p className="text-xl font-bold">{lang === 'bn' ? tenant.nameBn : tenant.nameEn}</p>
                      <p className="mt-1 text-sm opacity-80">{tenant.subdomain}</p>
                    </div>
                  </div>
                )}
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0B1F3A]/65 via-transparent to-transparent" />
                <div className="absolute bottom-4 left-5 right-5 text-white">
                  <p className="text-xs font-medium drop-shadow-xs opacity-95">
                    {lang === 'bn' ? tenant.contactWindowBn : tenant.contactWindowEn}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Pre-Launch Checklist Strip (for selected position) */}
        {activeJob && (
          <section
            style={{ animationDelay: '70ms' }}
            className="animate-fade-slide-up mx-auto max-w-[1200px] px-4 sm:px-6"
          >
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-bold text-[var(--text-primary)]">
                {t.checklistTitle} — {lang === 'bn' ? activeJob.titleBn : activeJob.titleEn}
              </h2>
              <span className="font-mono-tabular text-xs text-[var(--text-muted)]">
                {activeJob.code}
              </span>
            </div>

            <div className="card-surface grid grid-cols-1 divide-y divide-[var(--border-hairline)] sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-5">
              <div className="p-5">
                <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-muted)]">
                  <GraduationCap className="h-4 w-4 text-[var(--brand-primary)]" />
                  <span>{t.educationReq}</span>
                </div>
                <p className="mt-2 text-sm font-medium leading-snug text-[var(--text-primary)]">
                  {lang === 'bn' ? activeJob.educationReqBn : activeJob.educationReqEn}
                </p>
              </div>

              <div className="p-5">
                <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-muted)]">
                  <Users className="h-4 w-4 text-[var(--brand-primary)]" />
                  <span>{t.experienceReq}</span>
                </div>
                <p className="mt-2 text-sm font-medium leading-snug text-[var(--text-primary)]">
                  {lang === 'bn' ? activeJob.experienceReqBn : activeJob.experienceReqEn}
                </p>
              </div>

              <div className="p-5">
                <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-muted)]">
                  <ShieldCheck className="h-4 w-4 text-[var(--brand-primary)]" />
                  <span>{t.ageLimit}</span>
                </div>
                <p className="mt-2 text-sm font-medium leading-snug text-[var(--text-primary)]">
                  {lang === 'bn' ? activeJob.ageLimitBn : activeJob.ageLimitEn}
                </p>
              </div>

              <div className="p-5">
                <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-muted)]">
                  <CreditCard className="h-4 w-4 text-[var(--brand-primary)]" />
                  <span>{t.fee}</span>
                </div>
                <p className="mt-2 font-mono-tabular text-lg font-bold text-[var(--brand-primary)]">
                  ৳{tenant.feeAmount}
                </p>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  {paymentChannels.map((c) => c.method).join(' / ')}
                </p>
              </div>

              <div className="p-5">
                <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-muted)]">
                  <Calendar className="h-4 w-4 text-[var(--brand-primary)]" />
                  <span>{t.deadline}</span>
                </div>
                <p className="mt-2 font-mono-tabular text-lg font-bold text-[var(--text-primary)]">
                  {activeJob.deadlineDate}
                </p>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  {t.vacancies}: {activeJob.vacancies}
                </p>
              </div>
            </div>
          </section>
        )}

        {/* Open Circulars Directory */}
        <section
          id="circulars"
          style={{ animationDelay: '130ms' }}
          className="animate-fade-slide-up mx-auto max-w-[1200px] px-4 sm:px-6 scroll-mt-24"
        >
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-bold text-[var(--text-primary)]">{t.openPositions}</h2>
            <p className="text-sm text-[var(--text-muted)]">
              {lang === 'bn' ? tenant.retentionNoticeBn : tenant.retentionNoticeEn}
            </p>
          </div>

          {jobs.length === 0 ? (
            <div className="card-surface p-10 text-center text-[var(--text-muted)]">
              {lang === 'bn'
                ? 'বর্তমানে কোনো সক্রিয় নিয়োগ বিজ্ঞপ্তি নেই।'
                : 'No active job circulars at this moment.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {jobs.map((job) => {
                const isSelected = job.id === activeJob?.id;
                return (
                  <article
                    key={job.id}
                    onClick={() => setSelectedJobId(job.id)}
                    className={`card-surface interactive-card flex cursor-pointer flex-col justify-between p-6 ${
                      isSelected ? 'ring-2 ring-[var(--brand-primary)]' : 'hover:border-[var(--brand-primary)]'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                        <span className="font-mono-tabular font-semibold text-[var(--brand-primary)]">
                          {job.code}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{lang === 'bn' ? job.departmentBn : job.departmentEn}</span>
                      </div>

                      <h3 className="mt-2 text-lg font-bold text-[var(--text-primary)]">
                        {lang === 'bn' ? job.titleBn : job.titleEn}
                      </h3>

                      <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-[var(--text-secondary)]">
                        {lang === 'bn' ? job.circularSummaryBn : job.circularSummaryEn}
                      </p>

                      <div className="mt-4 space-y-1.5 border-t border-[var(--border-hairline)] pt-4 text-xs text-[var(--text-muted)]">
                        <div className="flex justify-between gap-2">
                          <span>{t.salaryRange}:</span>
                          <span className="text-right font-medium text-[var(--text-primary)]">
                            {lang === 'bn' ? job.salaryRangeBn : job.salaryRangeEn}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span>{t.vacancies}:</span>
                          <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                            {job.vacancies}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span>{t.deadline}:</span>
                          <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                            {job.deadlineDate}
                          </span>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onStartApply(job.id);
                      }}
                      className="btn-primary mt-5 flex w-full items-center justify-center gap-2 px-4 py-2.5 text-sm whitespace-nowrap"
                    >
                      <span>{t.selectAndApply}</span>
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Form Preview Modal */}
        {showPreviewModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="preview-modal-title"
          >
            <div className="card-surface animate-modal-in max-h-[90vh] w-full max-w-xl overflow-y-auto p-6">
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
                <h3 id="preview-modal-title" className="text-lg font-bold text-[var(--text-primary)]">
                  {t.previewForm}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowPreviewModal(false)}
                  className="min-h-[40px] min-w-[40px] rounded-lg p-2 text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]"
                  aria-label="Close"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <p className="mt-3 text-sm text-[var(--text-secondary)]">
                {lang === 'bn'
                  ? 'পেমেন্টের আগেই জেনে নিন আবেদন সম্পন্ন করতে ৬ ধাপে কী কী তথ্য ও কাগজপত্র লাগবে:'
                  : 'Review every field and document required across all 6 steps before paying the fee:'}
              </p>
              <ol className="mt-4 space-y-3 text-sm">
                {[
                  { s: '১', titleBn: 'পদ নির্বাচন', titleEn: 'Select Circular Position', descBn: 'পছন্দের পদ ও সার্কুলার নিশ্চিত করুন।', descEn: 'Choose your desired position and circular.' },
                  { s: '২', titleBn: 'ব্যক্তিগত তথ্য', titleEn: 'Personal Information', descBn: 'পূর্ণ নাম, পিতা/মাতার নাম, জন্ম তারিখ, NID, নিজ জেলা, মোবাইল, ইমেইল, ক্যাপচা।', descEn: 'Full name, parents name, DOB, NID, Home District, BD mobile, email, captcha.' },
                  { s: '৩', titleBn: 'শিক্ষা ও অভিজ্ঞতা', titleEn: 'Education & Experience', descBn: 'ডিগ্রি, প্রতিষ্ঠান, পাশের সন, GPA/CGPA এবং প্রযোজ্য কর্মঅভিজ্ঞতা।', descEn: 'Degrees, institutions, passing years, GPA/CGPA, and work history.' },
                  { s: '৪', titleBn: 'ডকুমেন্ট আপলোড (AES-256)', titleEn: 'Document Upload (AES-256)', descBn: 'পাসপোর্ট ছবি, স্বাক্ষর, NID (সামনে/পেছনে), সব শিক্ষাগত সনদ, CV, রেফারেন্স লেটার এবং দক্ষতা ও স্কিল সার্টিফিকেট।', descEn: 'Passport photo, signature, NID front/back, all academic certificates, CV, Reference Letter, plus Skills & Skill Certificates.' },
                  { s: '৫', titleBn: 'পেমেন্ট গেট', titleEn: 'Payment Gate', descBn: `৳${tenant.feeAmount} ফি (${paymentChannels.map((c) => c.method).join('/')}) পরিশোধ করে TrxID জমা দিন।`, descEn: `Pay BDT ${tenant.feeAmount} fee and submit unique TrxID to unlock Step 6.` },
                  { s: '৬', titleBn: 'রিভিউ ও চূড়ান্ত সাবমিট', titleEn: 'Review & Final Submit', descBn: 'সব তথ্য যাচাই করে ঘোষণা চেকবক্সে টিক দিয়ে PDF রেজিস্ট্রেশন কার্ড সংগ্রহ করুন।', descEn: 'Verify summary, accept declaration, and download your PDF Registration Card.' },
                ].map((item) => (
                  <li
                    key={item.s}
                    className="flex items-start gap-3 rounded-xl border border-[var(--border-hairline)] p-3"
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--brand-navy)] text-xs font-bold text-white">
                      {item.s}
                    </span>
                    <div>
                      <p className="font-semibold text-[var(--text-primary)]">
                        {lang === 'bn' ? item.titleBn : item.titleEn}
                      </p>
                      <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                        {lang === 'bn' ? item.descBn : item.descEn}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
              <div className="mt-5 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowPreviewModal(false)}
                  className="min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-4 text-sm font-medium"
                >
                  {lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowPreviewModal(false);
                    onStartApply(activeJob?.id);
                  }}
                  className="btn-primary px-5 text-sm"
                >
                  {t.applyNow}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Resume Draft (Mobile + OTP) Modal */}
        {showOtpModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
            role="dialog"
            aria-modal="true"
          >
            <div className="card-surface animate-modal-in w-full max-w-md p-6">
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
                <h3 className="text-lg font-bold text-[var(--text-primary)]">{t.resumeDraft}</h3>
                <button
                  type="button"
                  onClick={() => setShowOtpModal(false)}
                  className="min-h-[40px] min-w-[40px] rounded-lg p-2 text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {otpStep === 'mobile' ? (
                <form onSubmit={handleRequestOtp} className="mt-4 space-y-4">
                  <p className="text-sm text-[var(--text-secondary)]">
                    {lang === 'bn'
                      ? 'আপনার খসড়া আবেদনে ব্যবহৃত ১১ ডিজিটের মোবাইল নম্বর দিন। আমরা একটি ৬-ডিজিটের OTP পাঠাব।'
                      : 'Enter the 11-digit BD mobile number saved in your draft to receive a 6-digit recovery OTP.'}
                  </p>
                  <div className="floating-field">
                    <input
                      type="tel"
                      required
                      placeholder=" "
                      value={otpMobile}
                      onChange={(e) => setOtpMobile(e.target.value)}
                      className="floating-input font-mono-tabular"
                    />
                    <label className="floating-label">{t.mobile}</label>
                  </div>
                  {otpError && <p className="text-xs font-medium text-[var(--status-danger)]">{otpError}</p>}
                  <button type="submit" disabled={otpBusy} className="btn-primary w-full px-4 text-sm">
                    {otpBusy
                      ? lang === 'bn'
                        ? 'পাঠানো হচ্ছে...'
                        : 'Sending...'
                      : lang === 'bn'
                      ? 'OTP পাঠান'
                      : 'Send Recovery OTP'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtp} className="mt-4 space-y-4">
                  <p className="text-sm text-[var(--text-secondary)]">
                    {lang === 'bn'
                      ? `${otpMobile} নম্বরে পাঠানো ৬-ডিজিটের OTP কোডটি লিখুন:`
                      : `Enter the 6-digit OTP sent to ${otpMobile}:`}
                  </p>
                  {otpHint && (
                    <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-3 text-xs text-[var(--text-primary)]">
                      <span className="font-semibold">Demo SMS Preview OTP:</span>{' '}
                      <span className="font-mono-tabular font-bold text-[var(--brand-primary)]">{otpHint}</span>
                    </div>
                  )}
                  <div className="floating-field">
                    <input
                      type="text"
                      required
                      maxLength={6}
                      placeholder=" "
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      className="floating-input font-mono-tabular"
                    />
                    <label className="floating-label">6-Digit OTP</label>
                  </div>
                  {otpError && <p className="text-xs font-medium text-[var(--status-danger)]">{otpError}</p>}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setOtpStep('mobile')}
                      className="min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-4 text-sm"
                    >
                      {t.back}
                    </button>
                    <button type="submit" disabled={otpBusy} className="btn-primary flex-1 px-4 text-sm">
                      {otpBusy
                        ? lang === 'bn'
                          ? 'যাচাই হচ্ছে...'
                          : 'Verifying...'
                        : lang === 'bn'
                        ? 'ড্রাফট খুলুন'
                        : 'Verify & Resume'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}

        {/* Circular-in-Box Extraction Modal */}
        {showCircularModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
            role="dialog"
            aria-modal="true"
          >
            <div className="card-surface animate-modal-in max-h-[90vh] w-full max-w-xl overflow-y-auto p-6">
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
                <div className="flex items-center gap-2">
                  <FileSearch className="h-5 w-5 text-[var(--brand-primary)]" />
                  <h3 className="text-lg font-bold text-[var(--text-primary)]">{t.circularInBox}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCircularModal(false)}
                  className="min-h-[40px] min-w-[40px] rounded-lg p-2 text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <p className="mt-3 text-sm text-[var(--text-secondary)]">
                {lang === 'bn'
                  ? 'যেকোনো জব সার্কুলারের ছবি/PDF আপলোড করুন অথবা টেক্সট পেস্ট করুন — যোগ্যতা, বয়সসীমা, ফি ও শেষ তারিখ অটো-এক্সট্রাক্ট হয়ে দেখাবে।'
                  : 'Upload a circular image/PDF or paste circular text to auto-extract eligibility, age limit, fee, and deadline with manual confirmation.'}
              </p>

              <form onSubmit={handleExtractCircular} className="mt-4 space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[var(--text-muted)]">
                    {lang === 'bn' ? 'সার্কুলার ফাইল (Image / PDF)' : 'Circular File (Image / PDF)'}
                  </label>
                  <label className="flex min-h-[48px] cursor-pointer items-center justify-between rounded-[10px] border border-dashed border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-4 py-2 text-sm">
                    <span className="flex items-center gap-2 text-[var(--text-secondary)]">
                      <Upload className="h-4 w-4 text-[var(--brand-primary)]" />
                      <span>{circularFile ? circularFile.name : t.uploadFile}</span>
                    </span>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      onChange={handleCircularFileChange}
                      className="sr-only"
                    />
                  </label>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[var(--text-muted)]">
                    {lang === 'bn' ? 'অথবা সার্কুলারের টেক্সট লিখুন / পেস্ট করুন' : 'Or Paste Circular Text'}
                  </label>
                  <textarea
                    rows={4}
                    value={circularText}
                    onChange={(e) => setCircularText(e.target.value)}
                    placeholder={
                      lang === 'bn'
                        ? 'যেমন: এবি ব্যাংক পিএলসি — ম্যানেজমেন্ট ট্রেইনি অফিসার, স্নাতক CGPA 3.00, বয়স সর্বোচ্চ ৩০ বছর, ফি ৫০০ টাকা...'
                        : 'Paste circular details here...'
                    }
                    className="w-full rounded-[10px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-3 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
                  />
                </div>

                {extractError && (
                  <p className="text-xs font-medium text-[var(--status-danger)]">{extractError}</p>
                )}

                <button
                  type="submit"
                  disabled={extractBusy}
                  className="btn-primary flex w-full items-center justify-center gap-2 px-4 text-sm"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>
                    {extractBusy
                      ? lang === 'bn'
                        ? 'বিশ্লেষণ চলছে...'
                        : 'Extracting Circular...'
                      : lang === 'bn'
                      ? 'সার্কুলার ফিল্ড এক্সট্রাক্ট করুন'
                      : 'Extract Circular Fields'}
                  </span>
                </button>
              </form>

              {extractedData && (
                <div className="mt-5 space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-4">
                  <div className="flex items-center gap-2 text-sm font-bold text-[var(--status-success)]">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>
                      {lang === 'bn'
                        ? 'এক্সট্রাক্টেড সার্কুলার (ম্যানুয়াল কনফার্মেশন)'
                        : 'Extracted Circular Summary (Confirm Details)'}
                    </span>
                  </div>
                  <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                    <div>
                      <dt className="text-[var(--text-muted)]">{lang === 'bn' ? 'প্রতিষ্ঠান' : 'Organization'}</dt>
                      <dd className="font-semibold text-[var(--text-primary)]">{extractedData.bankName || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-muted)]">{lang === 'bn' ? 'পদ' : 'Position'}</dt>
                      <dd className="font-semibold text-[var(--text-primary)]">
                        {lang === 'bn' ? extractedData.positionTitleBn || extractedData.positionTitleEn : extractedData.positionTitleEn || extractedData.positionTitleBn}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-muted)]">{t.educationReq}</dt>
                      <dd className="font-medium text-[var(--text-primary)]">
                        {lang === 'bn' ? extractedData.educationReqBn || extractedData.educationReqEn : extractedData.educationReqEn || extractedData.educationReqBn}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-muted)]">{t.ageLimit}</dt>
                      <dd className="font-medium text-[var(--text-primary)]">
                        {lang === 'bn' ? extractedData.ageLimitBn || extractedData.ageLimitEn : extractedData.ageLimitEn || extractedData.ageLimitBn}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-muted)]">{t.fee}</dt>
                      <dd className="font-mono-tabular font-semibold text-[var(--brand-primary)]">
                        {extractedData.feeAmountBdt ? `৳${extractedData.feeAmountBdt}` : `৳${tenant.feeAmount}`}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-muted)]">{t.deadline}</dt>
                      <dd className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                        {extractedData.deadlineDate || activeJob?.deadlineDate || '—'}
                      </dd>
                    </div>
                  </dl>
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowCircularModal(false);
                        onStartApply(activeJob?.id);
                      }}
                      className="btn-primary px-4 text-xs"
                    >
                      {lang === 'bn' ? 'কনফার্ম করে আবেদন শুরু করুন' : 'Confirm & Start Application'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
  );
};
