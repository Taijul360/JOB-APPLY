import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { useReactToPrint } from 'react-to-print';
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  Download,
  Printer,
  Search,
  XCircle,
} from 'lucide-react';
import { generateRegistrationPdf } from '../lib/pdfGenerator';
import { copy } from '../shared/i18n';
import type { Lang } from '../shared/types';

interface StatusCheckProps {
  lang: Lang;
  initialId?: string;
  compact?: boolean;
}

export const StatusCheck: React.FC<StatusCheckProps> = ({
  lang,
  initialId = '',
  compact = false,
}) => {
  const t = copy[lang];
  const cardRef = useRef<HTMLDivElement>(null);
  const [queryId, setQueryId] = useState(initialId);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<any | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [pdfBusy, setPdfBusy] = useState(false);

  const handlePrint = useReactToPrint({
    contentRef: cardRef,
    documentTitle: result?.applicationCode
      ? `${result.applicationCode}-Applicant-Copy`
      : 'Applicant-Copy',
  });

  const lookup = async (targetId: string) => {
    const clean = targetId.trim().toUpperCase();
    if (!clean) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch(`/api/status?id=${encodeURIComponent(clean)}`, {
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Application ID not found.');
      } else {
        setResult(data);
        const statusUrl = `${window.location.origin}/status?id=${encodeURIComponent(
          data.applicationCode
        )}`;
        const qr = await QRCode.toDataURL(statusUrl, {
          margin: 1,
          width: 160,
          color: { dark: '#10101e', light: '#FFFFFF' },
        });
        setQrDataUrl(qr);
      }
    } catch {
      setError('Failed to check application status.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialId) {
      setQueryId(initialId);
      lookup(initialId);
    }
  }, [initialId]);

  const handleDownloadPdf = async () => {
    if (!result) return;
    setPdfBusy(true);
    try {
      const statusUrl = `${window.location.origin}/status?id=${encodeURIComponent(
        result.applicationCode
      )}`;
      const bytes = await generateRegistrationPdf({
        applicationCode: result.applicationCode,
        bankNameEn: result.tenant?.nameEn || 'Recruitment Portal',
        bankNameBn: result.tenant?.nameBn || '',
        subdomain: result.tenant?.subdomain || window.location.host,
        jobTitleEn: result.job?.titleEn || 'Position',
        jobCode: result.job?.code || 'CIRCULAR',
        deadlineDate: result.job?.deadlineDate || '',
        contactWindowEn: result.tenant?.contactWindowEn || '',
        fullName: result.fullName || 'Applicant',
        fatherName: result.fatherName || undefined,
        motherName: result.motherName || undefined,
        dob: result.dob || '—',
        nid: result.nid || '—',
        mobile: result.mobile || '—',
        email: result.email || '—',
        district: result.district || undefined,
        presentAddress: result.presentAddress || undefined,
        paymentMethod: result.paymentMethod || undefined,
        trxId: result.trxId || undefined,
        paymentStatus: result.paymentStatus || 'verifying',
        examSeatPlan: result.examSeatPlan || null,
        submittedAt: result.submittedAt
          ? new Date(result.submittedAt).toLocaleString('en-GB')
          : '—',
        education: result.education || [],
        experience: result.experience || [],
        photoDataUri: result.photoDataUri || null,
        signatureDataUri: result.signatureDataUri || null,
        statusUrl,
      });

      const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${result.applicationCode}-Applicant-Copy.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setPdfBusy(false);
    }
  };

  const statusMeta = (status: string) => {
    switch (status) {
      case 'verified':
        return {
          label: t.statusVerified,
          badgeClass: 'border border-emerald-400/50 bg-emerald-500/20 text-emerald-100',
          color: 'text-[var(--status-success)]',
          Icon: CheckCircle2,
        };
      case 'rejected':
        return {
          label: t.statusRejected,
          badgeClass: 'border border-red-400/50 bg-red-500/20 text-red-100',
          color: 'text-[var(--status-danger)]',
          Icon: XCircle,
        };
      case 'payment_verifying':
        return {
          label: t.statusPaymentVerifying,
          badgeClass: 'border border-amber-300/60 bg-amber-400/20 text-amber-100',
          color: 'text-[var(--status-warning)]',
          Icon: Clock,
        };
      default:
        return {
          label: t.statusSubmittedPending,
          badgeClass: 'border border-amber-300/60 bg-amber-400/20 text-amber-100',
          color: 'text-[var(--status-warning)]',
          Icon: Clock,
        };
    }
  };

  return (
    <div className={compact ? 'space-y-5' : 'mx-auto max-w-[780px] space-y-6 px-4 py-10 sm:px-6'}>
      <div className={compact ? 'space-y-3' : 'card-surface p-6 sm:p-8'}>
        {!compact && (
          <>
            <h1 className="text-2xl font-bold text-[var(--text-primary)]">{t.checkStatusTitle}</h1>
            <p className="mt-1.5 text-sm text-[var(--text-secondary)]">{t.checkStatusDesc}</p>
          </>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            lookup(queryId);
          }}
          className={compact ? 'flex flex-col gap-2.5 sm:flex-row' : 'mt-5 flex flex-col gap-3 sm:flex-row'}
        >
          <input
            type="text"
            required
            value={queryId}
            onChange={(e) => setQueryId(e.target.value)}
            placeholder="BJ-2026-000417"
            aria-label={t.applicationId}
            className="min-h-[46px] flex-1 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-4 font-mono-tabular text-sm uppercase"
          />
          <button
            type="submit"
            disabled={loading}
            className="btn-primary inline-flex items-center justify-center gap-2 px-6 text-sm whitespace-nowrap"
          >
            <Search className="h-4 w-4" />
            <span>{loading ? '...' : t.searchStatus}</span>
          </button>
        </form>

        <p className="mt-2.5 text-xs text-[var(--text-muted)]">
          {lang === 'bn'
            ? 'নমুনা আইডি দিয়ে পরীক্ষা করুন: BJ-2026-000417, BJ-2026-000418, BJ-2026-000419'
            : 'Sample IDs to test: BJ-2026-000417, BJ-2026-000418, BJ-2026-000419'}
        </p>
      </div>

      {error && (
        <div className="card-surface border-[var(--status-danger)]/30 p-5 text-sm font-medium text-[var(--status-danger)]">
          {error}
        </div>
      )}

      {result && (
        <div className="space-y-4">
          <div className="no-print flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={pdfBusy}
              onClick={handleDownloadPdf}
              className="btn-primary inline-flex min-h-[42px] items-center gap-2 px-4 text-xs sm:text-sm"
            >
              <Download className="h-4 w-4" />
              <span>{pdfBusy ? 'Generating PDF...' : t.downloadPdf}</span>
            </button>
            <button
              type="button"
              onClick={() => handlePrint()}
              className="btn-navy inline-flex min-h-[42px] items-center gap-2 px-4 text-xs sm:text-sm"
            >
              <Printer className="h-4 w-4" />
              <span>{t.printCard}</span>
            </button>
          </div>

          <div ref={cardRef} className="card-surface overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-hairline)] bg-[var(--brand-navy)] p-5 text-white sm:p-6">
              <div>
                <p className="text-xs opacity-75">
                  {lang === 'bn' ? result.tenant?.nameBn : result.tenant?.nameEn}
                </p>
                <p className="mt-0.5 font-mono-tabular text-2xl font-bold tracking-wide">
                  {result.applicationCode}
                </p>
              </div>
              {(() => {
                const info = statusMeta(result.status);
                const Icon = info.Icon;
                return (
                  <div className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold ${info.badgeClass}`}>
                    <Icon className="h-4 w-4" />
                    <span>{info.label}</span>
                  </div>
                );
              })()}
            </div>

            <div className="space-y-5 p-6 sm:p-7">
              {(result.status === 'submitted_pending' || result.status === 'payment_verifying') && (
                <div className="rounded-xl border border-amber-400/50 bg-amber-50/80 p-4">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-amber-900">
                    <Clock className="h-4 w-4 text-amber-700" />
                    <span>
                      {lang === 'bn'
                        ? 'ওয়েটিং স্ট্যাটাস ও অপেক্ষমাণ তথ্যের বিবরণ'
                        : 'Waiting Status Details'}
                    </span>
                  </div>
                  <div className="mt-2.5 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                    <div className="rounded-lg border border-amber-200 bg-white/90 p-3">
                      <p className="text-[11px] font-semibold text-amber-800">
                        {lang === 'bn' ? 'ওয়েটিং-এ রাখার কারণ' : 'Reason for Waiting'}
                      </p>
                      <p className="mt-1 font-semibold text-[var(--text-primary)]">
                        {result.waitingReason?.trim() ||
                          (lang === 'bn'
                            ? 'আবেদনপত্র ও সংযুক্ত নথিপত্র কর্তৃপক্ষের পর্যালোচনাধীন রয়েছে।'
                            : 'Your application and documents are currently under review.')}
                      </p>
                    </div>
                    <div className="rounded-lg border border-amber-200 bg-white/90 p-3">
                      <p className="text-[11px] font-semibold text-amber-800">
                        {lang === 'bn' ? 'কতদিনের জন্য অপেক্ষমাণ' : 'Waiting Duration'}
                      </p>
                      <p className="mt-1 font-semibold text-[var(--text-primary)]">
                        {result.waitingDuration?.trim() ||
                          (lang === 'bn'
                            ? 'পরবর্তী নির্দেশনা না দেওয়া পর্যন্ত'
                            : 'Until further official notice')}
                      </p>
                    </div>
                  </div>
                  {result.adminNotes?.trim() && (
                    <p className="mt-2.5 text-xs text-amber-900/90">
                      <span className="font-semibold">
                        {lang === 'bn' ? 'কর্তৃপক্ষের মন্তব্য: ' : 'Authority Note: '}
                      </span>
                      {result.adminNotes}
                    </p>
                  )}
                </div>
              )}

              {result.status === 'verified' && (
                <div className="rounded-xl border border-emerald-400/50 bg-emerald-50/80 p-4">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-emerald-900">
                    <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                    <span>
                      {lang === 'bn'
                        ? 'আবেদন অনুমোদিত হয়েছে (Approved)'
                        : 'Application Approved & Verified'}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-emerald-900">
                    {lang === 'bn'
                      ? 'আপনার আবেদন ও পেমেন্ট যাচাই সম্পন্ন হয়ে অনুমোদিত হয়েছে।'
                      : 'Your application details and fee verification have been officially approved.'}
                  </p>
                  {result.adminNotes?.trim() && (
                    <p className="mt-1.5 text-xs font-medium text-emerald-950">
                      <span className="font-semibold">
                        {lang === 'bn' ? 'মন্তব্য: ' : 'Note: '}
                      </span>
                      {result.adminNotes}
                    </p>
                  )}
                </div>
              )}

              {result.status === 'rejected' && (
                <div className="rounded-xl border border-red-400/50 bg-red-50/80 p-4">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-red-900">
                    <XCircle className="h-4 w-4 text-red-700" />
                    <span>
                      {lang === 'bn'
                        ? 'আবেদন বাতিল করা হয়েছে (Rejected)'
                        : 'Application Rejected'}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-red-900">
                    {result.adminNotes?.trim() ||
                      (lang === 'bn'
                        ? 'যোগ্যতা বা নথিপত্রের শর্ত পূরণ না হওয়ায় আবেদনটি বাতিল করা হয়েছে।'
                        : 'This application was not approved based on verification requirements.')}
                  </p>
                </div>
              )}

              {result.examSeatPlan && (
                <div className="rounded-xl border border-[var(--brand-primary)]/40 bg-[var(--brand-primary)]/10 p-4">
                  <div className="flex items-center gap-2 text-xs font-bold text-[var(--brand-primary)]">
                    <CalendarClock className="h-4 w-4" />
                    <span>{t.examSeatPlan}</span>
                  </div>
                  <p className="mt-1.5 font-mono-tabular text-sm font-semibold text-[var(--text-primary)]">
                    {result.examSeatPlan}
                  </p>
                </div>
              )}

              <div className="flex flex-col justify-between gap-6 sm:flex-row">
                <dl className="grid flex-1 grid-cols-1 gap-3.5 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">{t.step1}</dt>
                    <dd className="mt-0.5 font-semibold text-[var(--text-primary)]">
                      {lang === 'bn' ? result.job?.titleBn : result.job?.titleEn}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">{t.fullName}</dt>
                    <dd className="mt-0.5 font-semibold text-[var(--text-primary)]">
                      {result.fullName || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">{t.district}</dt>
                    <dd className="mt-0.5 font-medium text-[var(--text-primary)]">
                      {result.district || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">{t.mobile}</dt>
                    <dd className="mt-0.5 font-mono-tabular text-[var(--text-primary)]">
                      {result.mobile || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">NID (Masked)</dt>
                    <dd className="mt-0.5 font-mono-tabular text-[var(--text-primary)]">
                      {result.nid || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">Payment / TrxID</dt>
                    <dd className="mt-0.5 font-mono-tabular font-semibold uppercase text-[var(--text-primary)]">
                      {result.paymentMethod || '—'} · {result.trxId || '—'} ({result.paymentStatus})
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">{t.lastUpdated}</dt>
                    <dd className="mt-0.5 font-mono-tabular text-xs text-[var(--text-primary)]">
                      {result.updatedAt ? new Date(result.updatedAt).toLocaleString() : '—'}
                    </dd>
                  </div>
                </dl>

                <div className="flex shrink-0 flex-row flex-wrap gap-3 sm:flex-col sm:items-end">
                  {result.photoDataUri && (
                    <img
                      src={result.photoDataUri}
                      alt={result.fullName || 'Applicant Photo'}
                      className="h-24 w-20 rounded-xl border border-[var(--border-hairline)] object-cover"
                    />
                  )}
                  {result.signatureDataUri && (
                    <img
                      src={result.signatureDataUri}
                      alt="Applicant Signature"
                      className="h-10 w-24 rounded-lg border border-[var(--border-hairline)] bg-white object-contain p-1"
                    />
                  )}
                  {qrDataUrl && (
                    <img
                      src={qrDataUrl}
                      alt="QR Status"
                      className="h-20 w-20 rounded-lg border border-[var(--border-hairline)] p-1"
                    />
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-4 text-xs text-[var(--text-secondary)]">
                <span className="font-semibold text-[var(--text-primary)]">{t.contactTimeline}: </span>
                {lang === 'bn' ? result.tenant?.contactWindowBn : result.tenant?.contactWindowEn}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
