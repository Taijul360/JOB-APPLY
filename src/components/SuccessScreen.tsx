import React, { useEffect, useRef, useState } from 'react';
import { MotionConfig, motion } from 'motion/react';
import QRCode from 'qrcode';
import { useReactToPrint } from 'react-to-print';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Download,
  Lock,
  Printer,
  ShieldAlert,
} from 'lucide-react';
import { generateRegistrationPdf } from '../lib/pdfGenerator';
import { copy } from '../shared/i18n';
import type { JobPost, Lang, Tenant } from '../shared/types';

interface SuccessScreenProps {
  lang: Lang;
  token: string;
  onGoStatusCheck: (applicationCode?: string) => void;
  onBackHome: () => void;
}

const CONFETTI_PIECES = [
  { x: -110, y: -60, r: -28, c: '#0E9F8E' },
  { x: -75, y: -90, r: 42, c: '#F59E0B' },
  { x: -35, y: -105, r: -18, c: '#1D4ED8' },
  { x: 0, y: -112, r: 24, c: '#16A34A' },
  { x: 38, y: -100, r: -35, c: '#E2136E' },
  { x: 78, y: -86, r: 30, c: '#0E9F8E' },
  { x: 112, y: -56, r: -22, c: '#F59E0B' },
  { x: -90, y: -32, r: 50, c: '#16A34A' },
  { x: 92, y: -28, r: -46, c: '#1D4ED8' },
];

export const SuccessScreen: React.FC<SuccessScreenProps> = ({
  lang,
  token,
  onGoStatusCheck,
  onBackHome,
}) => {
  const t = copy[lang];
  const cardRef = useRef<HTMLDivElement>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expiredInfo, setExpiredInfo] = useState<{ applicationCode?: string } | null>(null);
  const [payload, setPayload] = useState<{
    application: any;
    tenant: Tenant;
    job: JobPost;
    photoDataUri: string | null;
    signatureDataUri: string | null;
  } | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [pdfBusy, setPdfBusy] = useState(false);

  const handlePrint = useReactToPrint({
    contentRef: cardRef,
    documentTitle: payload?.application?.applicationCode
      ? `${payload.application.applicationCode}-Registration-Card`
      : 'Registration-Card',
  });

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/applications/success/${token}`);
        const data = await res.json();
        if (res.status === 410) {
          if (!cancelled) setExpiredInfo({ applicationCode: data.applicationCode });
          return;
        }
        if (!res.ok) throw new Error(data.error || 'Confirmation link unavailable');
        if (!cancelled) {
          setPayload(data);
          const statusUrl = `${window.location.origin}/status?id=${encodeURIComponent(
            data.application.applicationCode
          )}`;
          const qr = await QRCode.toDataURL(statusUrl, {
            margin: 1,
            width: 180,
            color: { dark: '#0B1F3A', light: '#FFFFFF' },
          });
          if (!cancelled) setQrDataUrl(qr);
        }
      } catch (err: any) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleDownloadPdf = async () => {
    if (!payload) return;
    setPdfBusy(true);
    try {
      const statusUrl = `${window.location.origin}/status?id=${encodeURIComponent(
        payload.application.applicationCode
      )}`;
      const bytes = await generateRegistrationPdf({
        applicationCode: payload.application.applicationCode,
        bankNameEn: payload.tenant.nameEn,
        bankNameBn: payload.tenant.nameBn,
        subdomain: payload.tenant.subdomain,
        jobTitleEn: payload.job?.titleEn || 'Position',
        jobCode: payload.job?.code || 'CIRCULAR',
        deadlineDate: payload.job?.deadlineDate || '',
        contactWindowEn: payload.tenant.contactWindowEn,
        fullName: payload.application.fullName,
        fatherName: payload.application.fatherName,
        motherName: payload.application.motherName,
        dob: payload.application.dob,
        nid: payload.application.nid,
        mobile: payload.application.mobile,
        email: payload.application.email,
        district: payload.application.district,
        presentAddress: payload.application.presentAddress,
        paymentMethod: payload.application.paymentMethod,
        trxId: payload.application.trxId,
        paymentStatus: payload.application.paymentStatus,
        examSeatPlan: payload.application.examSeatPlan,
        submittedAt: new Date(payload.application.submittedAt).toLocaleString('en-GB'),
        education: payload.application.education || [],
        experience: payload.application.experience || [],
        photoDataUri: payload.photoDataUri,
        signatureDataUri: payload.signatureDataUri,
        statusUrl,
      });

      const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${payload.application.applicationCode}-Registration-Card.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setPdfBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-[820px] px-4 py-12">
        <div className="card-surface animate-pulse space-y-4 p-8">
          <div className="h-8 w-2/3 rounded bg-[var(--surface-subtle)]" />
          <div className="h-32 w-full rounded bg-[var(--surface-subtle)]" />
        </div>
      </div>
    );
  }

  if (expiredInfo) {
    return (
      <div className="mx-auto max-w-[640px] px-4 py-12">
        <div className="card-surface p-8 text-center">
          <Lock className="mx-auto h-10 w-10 text-[var(--brand-primary)]" />
          <h2 className="mt-4 text-xl font-bold text-[var(--text-primary)]">
            {lang === 'bn' ? 'এক-বার লিংকটি সুরক্ষিতভাবে বন্ধ হয়েছে' : 'One-Time Confirmation Link Sealed'}
          </h2>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            {lang === 'bn'
              ? 'নিরাপত্তার স্বার্থে কনফার্মেশন পাতাটি শুধুমাত্র প্রথম সেশনেই প্রদর্শিত হয়। এখন আপনার অ্যাপ্লিকেশন আইডি দিয়ে আবেদনপত্র ট্র্যাক ও ডাউনলোড করতে পারেন।'
              : 'For security, this protected confirmation screen is sealed after viewing. Track & download your Applicant Copy using your Application ID.'}
          </p>
          <button
            type="button"
            onClick={() => onGoStatusCheck(expiredInfo.applicationCode)}
            className="btn-primary mt-6 inline-flex items-center gap-2 px-6 text-sm"
          >
            <span>{t.navStatus}</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  if (error || !payload) {
    return (
      <div className="mx-auto max-w-[640px] px-4 py-12">
        <div className="card-surface p-8 text-center">
          <AlertCircle className="mx-auto h-10 w-10 text-[var(--status-danger)]" />
          <p className="mt-3 text-sm font-medium text-[var(--status-danger)]">
            {error || 'Confirmation unavailable'}
          </p>
          <button
            type="button"
            onClick={onBackHome}
            className="mt-5 min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-5 text-sm font-medium"
          >
            {lang === 'bn' ? 'মূল পাতায় ফিরে যান' : 'Back to Portal'}
          </button>
        </div>
      </div>
    );
  }

  const { application, tenant, job, photoDataUri, signatureDataUri } = payload;

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative mx-auto max-w-[860px] space-y-6 px-4 py-8 sm:px-6">
        {/* Celebratory confetti burst on submission */}
        <div className="no-print pointer-events-none relative flex justify-center">
          {CONFETTI_PIECES.map((p, idx) => (
            <motion.span
              key={idx}
              initial={{ x: 0, y: 12, opacity: 1, scale: 0.6, rotate: 0 }}
              animate={{ x: p.x, y: p.y, opacity: 0, scale: 1.15, rotate: p.r }}
              transition={{ duration: 0.95, ease: [0.16, 1, 0.3, 1], delay: idx * 0.03 }}
              style={{ backgroundColor: p.c }}
              className="absolute top-6 h-2.5 w-2.5 rounded-xs"
              aria-hidden="true"
            />
          ))}
        </div>

        {/* Screenshot Warning Notice */}
        <div className="no-print flex items-start gap-3 rounded-xl border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 p-4 text-sm text-[var(--text-primary)]">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[var(--status-warning)]" />
          <p className="font-medium leading-relaxed">{t.screenshotNotice}</p>
        </div>

        {/* Action Buttons */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={pdfBusy}
              onClick={handleDownloadPdf}
              className="btn-primary inline-flex items-center gap-2 px-5 text-sm"
            >
              <Download className="h-4 w-4" />
              <span>{pdfBusy ? 'Generating PDF...' : t.downloadPdf}</span>
            </button>

            <button
              type="button"
              onClick={() => handlePrint()}
              className="btn-navy inline-flex items-center gap-2 px-5 text-sm"
            >
              <Printer className="h-4 w-4" />
              <span>{t.printCard}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => onGoStatusCheck(application.applicationCode)}
            className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-[var(--brand-primary)] hover:underline"
          >
            <span>{t.navStatus}</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>

        {/* Printable Registration Card */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
          ref={cardRef}
          className="card-surface overflow-hidden"
        >
          <div className="bg-[var(--brand-navy)] p-6 text-white sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <motion.div
                  initial={{ scale: 0.5, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 22 }}
                  className="flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--status-success)] text-white"
                >
                  <CheckCircle2 className="h-7 w-7" />
                </motion.div>
                <div>
                  <p className="text-xs opacity-80">
                    {lang === 'bn' ? tenant.nameBn : tenant.nameEn}
                  </p>
                  <h1 className="text-xl font-bold sm:text-2xl">{t.congratsTitle}</h1>
                </div>
              </div>

              <div className="rounded-xl bg-white/10 px-4 py-2.5 text-right">
                <p className="text-[11px] opacity-75">{t.applicationId}</p>
                <p className="font-mono-tabular text-xl font-bold tracking-wide text-white">
                  {application.applicationCode}
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-6 p-6 sm:p-8">
            <div className="flex flex-col justify-between gap-6 sm:flex-row">
              <div className="grid flex-1 grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                <div>
                  <p className="text-xs text-[var(--text-muted)]">{t.step1}</p>
                  <p className="font-bold text-[var(--text-primary)]">
                    {job ? (lang === 'bn' ? job.titleBn : job.titleEn) : '—'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[var(--text-muted)]">{t.fullName}</p>
                  <p className="font-semibold text-[var(--text-primary)]">{application.fullName}</p>
                </div>
                <div>
                  <p className="text-xs text-[var(--text-muted)]">NID</p>
                  <p className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                    {application.nid}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[var(--text-muted)]">{t.mobile}</p>
                  <p className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                    {application.mobile}
                  </p>
                </div>
                {application.district && (
                  <div>
                    <p className="text-xs text-[var(--text-muted)]">{t.district}</p>
                    <p className="font-semibold text-[var(--text-primary)]">{application.district}</p>
                  </div>
                )}
                <div>
                  <p className="text-xs text-[var(--text-muted)]">TrxID</p>
                  <p className="font-mono-tabular font-semibold text-[var(--brand-primary)]">
                    {application.paymentMethod} · {application.trxId}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[var(--text-muted)]">{t.deadline}</p>
                  <p className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                    {job?.deadlineDate || '—'}
                  </p>
                </div>
              </div>

              {/* Photo + Signature + QR Code column */}
              <div className="flex shrink-0 flex-row flex-wrap gap-4 sm:flex-col sm:items-end">
                {photoDataUri && (
                  <img
                    src={photoDataUri}
                    alt={application.fullName}
                    className="h-28 w-24 rounded-xl border border-[var(--border-hairline)] object-cover"
                  />
                )}
                {signatureDataUri && (
                  <div className="text-center">
                    <img
                      src={signatureDataUri}
                      alt="Applicant Signature"
                      className="h-11 w-24 rounded-lg border border-[var(--border-hairline)] bg-white object-contain p-1"
                    />
                    <p className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                      {lang === 'bn' ? 'স্বাক্ষর' : 'Signature'}
                    </p>
                  </div>
                )}
                {qrDataUrl && (
                  <div className="text-center">
                    <img
                      src={qrDataUrl}
                      alt="QR Status Check"
                      className="h-24 w-24 rounded-lg border border-[var(--border-hairline)] p-1"
                    />
                    <p className="mt-1 text-[10px] text-[var(--text-muted)]">{t.scanQrLabel}</p>
                  </div>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-4">
              <p className="text-xs font-bold text-[var(--text-primary)]">{t.contactTimeline}</p>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                {lang === 'bn' ? tenant.contactWindowBn : tenant.contactWindowEn}
              </p>
            </div>
          </div>
        </motion.div>
      </div>
    </MotionConfig>
  );
};
