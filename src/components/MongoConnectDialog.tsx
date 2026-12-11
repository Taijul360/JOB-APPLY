import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Eye,
  EyeOff,
  HelpCircle,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { Lang, MongoIntegrationStatus } from '../shared/types';

interface MongoConnectDialogProps {
  open: boolean;
  onClose: () => void;
  lang: Lang;
  token: string;
  scope: 'platform' | 'tenant';
  tenantId?: number;
  organizationName?: string;
  onStatusChanged?: (status: MongoIntegrationStatus) => void;
  onSessionExpired?: () => void;
}

function cleanMongoUriInput(raw: string): string {
  let cleaned = String(raw || '').trim();
  cleaned = cleaned.replace(
    /^(?:export\s+)?(?:MONGODB_URI|MONGO_URI|MONGODB_CONNECTION_STRING|DATABASE_URL)\s*=\s*/i,
    ''
  );
  cleaned = cleaned.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

async function readJsonSafe(res: Response): Promise<any> {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

export const MongoConnectDialog: React.FC<MongoConnectDialogProps> = ({
  open,
  onClose,
  lang,
  token,
  scope,
  tenantId,
  organizationName,
  onStatusChanged,
  onSessionExpired,
}) => {
  const isBn = lang === 'bn';
  const baseEndpoint =
    scope === 'platform'
      ? '/api/super-admin/integrations/mongodb'
      : '/api/admin/integrations/mongodb';

  const [statusData, setStatusData] = useState<MongoIntegrationStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<'test' | 'save' | 'sync' | 'delete' | null>(null);

  const [uri, setUri] = useState('');
  const [showUri, setShowUri] = useState(false);
  const [databaseName, setDatabaseName] = useState(
    scope === 'platform' ? 'banglabank_recruitment' : `org_${tenantId || 1}_recruitment`
  );
  const [collectionPrefix, setCollectionPrefix] = useState('');
  const [autoSync, setAutoSync] = useState(true);
  const [syncOnSave, setSyncOnSave] = useState(true);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [showGuide, setShowGuide] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [lastEnteredUri, setLastEnteredUri] = useState('');
  const [copiedEnv, setCopiedEnv] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleUnauthorized = useCallback(() => {
    setSessionExpired(true);
    setFeedback({
      type: 'err',
      text: isBn
        ? 'আপনার অ্যাডমিন সেশনের মেয়াদ শেষ হয়ে গেছে বা সার্ভার রিস্টার্ট হয়েছে। অনুগ্রহ করে আবার লগইন করে পুনরায় চেষ্টা করুন।'
        : 'Your admin session expired or the server restarted. Please sign in again to connect MongoDB.',
    });
  }, [isBn]);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    setSessionExpired(false);
    try {
      const url =
        scope === 'tenant' && tenantId
          ? `${baseEndpoint}?tenantId=${tenantId}`
          : baseEndpoint;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (res.ok) {
        const data = await readJsonSafe(res);
        const info = data.integration as MongoIntegrationStatus;
        setStatusData(info);
        setDatabaseName(info.databaseName);
        setCollectionPrefix(info.collectionPrefix || '');
        setAutoSync(info.autoSync);
        setUri('');
        onStatusChanged?.(info);
      }
    } catch {
      // ignore initial check network glitch
    } finally {
      setLoading(false);
    }
  }, [baseEndpoint, handleUnauthorized, onStatusChanged, scope, tenantId, token]);

  useEffect(() => {
    if (open) {
      loadStatus();
    }
  }, [open, loadStatus]);

  if (!open) return null;

  const handleTest = async () => {
    setBusyAction('test');
    setFeedback(null);
    setSessionExpired(false);
    const cleanedUri = cleanMongoUriInput(uri);
    if (cleanedUri !== uri) setUri(cleanedUri);
    try {
      const res = await fetch(`${baseEndpoint}/test`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          uri: cleanedUri,
          databaseName: databaseName.trim(),
          collectionPrefix: collectionPrefix.trim(),
          autoSync,
          ...(scope === 'tenant' && tenantId ? { tenantId } : {}),
        }),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await readJsonSafe(res);
      if (!res.ok || !data.ok) {
        setFeedback({
          type: 'err',
          text: data.error || 'Connection test failed.',
        });
      } else {
        setFeedback({
          type: 'ok',
          text: isBn
            ? `সফলভাবে MongoDB ক্লাস্টারে কানেক্ট হয়েছে! (${data.latencyMs}ms · ${data.collectionsCount}টি কালেকশন)`
            : `Connected to MongoDB cluster successfully! (${data.latencyMs}ms · ${data.collectionsCount} collections found)`,
        });
      }
    } catch {
      setFeedback({ type: 'err', text: 'Network error while testing MongoDB.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('save');
    setFeedback(null);
    setSessionExpired(false);
    const cleanedUri = cleanMongoUriInput(uri);
    if (cleanedUri !== uri) setUri(cleanedUri);
    if (cleanedUri) setLastEnteredUri(cleanedUri);
    try {
      const res = await fetch(`${baseEndpoint}/save`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          uri: cleanedUri,
          databaseName: databaseName.trim(),
          collectionPrefix: collectionPrefix.trim(),
          autoSync,
          syncNow: syncOnSave,
          ...(scope === 'tenant' && tenantId ? { tenantId } : {}),
        }),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await readJsonSafe(res);
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Failed to save MongoDB connection.' });
      } else {
        const info = data.integration as MongoIntegrationStatus;
        setStatusData(info);
        setUri('');
        onStatusChanged?.(info);
        const syncedMsg = data.syncStats
          ? isBn
            ? ` ও ${data.syncStats.applicationsSynced}টি আবেদন সিঙ্ক হয়েছে।`
            : ` & synced ${data.syncStats.applicationsSynced} applications.`
          : '.';
        setFeedback({
          type: 'ok',
          text: isBn
            ? `MongoDB সংযোগ এনক্রিপ্ট করে সংরক্ষণ করা হয়েছে (${data.latencyMs}ms)${syncedMsg}`
            : `MongoDB connected & URI encrypted at rest (${data.latencyMs}ms)${syncedMsg}`,
        });
      }
    } catch {
      setFeedback({ type: 'err', text: 'Network error while saving MongoDB connection.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSyncNow = async () => {
    setBusyAction('sync');
    setFeedback(null);
    setSessionExpired(false);
    try {
      const res = await fetch(`${baseEndpoint}/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(scope === 'tenant' && tenantId ? { tenantId } : {}),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await readJsonSafe(res);
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Sync failed.' });
      } else {
        if (data.integration) {
          setStatusData(data.integration);
          onStatusChanged?.(data.integration);
        }
        const s = data.syncStats;
        setFeedback({
          type: 'ok',
          text: isBn
            ? `সিঙ্ক সম্পন্ন: ${s.tenantsSynced}টি প্রতিষ্ঠান, ${s.jobsSynced}টি সার্কুলার এবং ${s.applicationsSynced}টি আবেদন MongoDB-তে আপডেট হয়েছে।`
            : `Sync complete: ${s.tenantsSynced} org(s), ${s.jobsSynced} circulars, and ${s.applicationsSynced} applications upserted to MongoDB.`,
        });
      }
    } catch {
      setFeedback({ type: 'err', text: 'Network error while syncing data to MongoDB.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnect = async () => {
    setBusyAction('delete');
    setFeedback(null);
    setSessionExpired(false);
    try {
      const url =
        scope === 'tenant' && tenantId
          ? `${baseEndpoint}?tenantId=${tenantId}`
          : baseEndpoint;
      const res = await fetch(url, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (res.ok) {
        const data = await readJsonSafe(res);
        setStatusData(data.integration);
        setConfirmDisconnect(false);
        setUri('');
        onStatusChanged?.(data.integration);
        setFeedback({
          type: 'ok',
          text: isBn ? 'MongoDB সংযোগ বিচ্ছিন্ন করা হয়েছে।' : 'MongoDB connection removed.',
        });
      } else {
        const data = await readJsonSafe(res);
        setFeedback({ type: 'err', text: data.error || 'Failed to disconnect MongoDB.' });
      }
    } catch {
      setFeedback({ type: 'err', text: 'Network error while disconnecting MongoDB.' });
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mongo-dialog-title"
    >
      <div className="card-surface max-h-[92vh] w-full max-w-4xl overflow-y-auto p-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#00684A] text-white">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h2 id="mongo-dialog-title" className="text-lg font-bold text-[var(--text-primary)]">
                {isBn
                  ? 'MongoDB Atlas কানেকশন ও ডাটা সিঙ্ক'
                  : 'MongoDB Atlas Connection & Sync'}
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                {scope === 'platform'
                  ? isBn
                    ? 'সুপার অ্যাডমিন · পুরো SaaS প্ল্যাটফর্মের ডাটা MongoDB-তে কানেক্ট করুন'
                    : 'Super Admin · Connect & mirror all SaaS organizations, circulars & applications'
                  : `${organizationName || 'Organization'} · ${
                      isBn
                        ? 'শুধু এই প্রতিষ্ঠানের ডাটা MongoDB-তে সিঙ্ক করুন'
                        : 'Organization-scoped circulars & applicants mirror'
                    }`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              <span>{showGuide ? (isBn ? 'গাইড লুকান' : 'Hide Guide') : isBn ? 'সহজ গাইডলাইন' : 'Step-by-Step Guide'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] min-w-[40px] rounded-lg p-2 text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]"
              aria-label="Close"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Current Connection Status */}
        <div className="mt-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-4">
          {loading ? (
            <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Checking MongoDB connection status...</span>
            </div>
          ) : statusData?.configured ? (
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  {statusData.status === 'connected' ? (
                    <CheckCircle2 className="h-4 w-4 text-[var(--status-success)]" />
                  ) : (
                    <AlertCircle className="h-4 w-4 text-[var(--status-danger)]" />
                  )}
                  <span className="font-bold text-[var(--text-primary)]">
                    {statusData.status === 'connected'
                      ? isBn
                        ? 'MongoDB সংযুক্ত আছে'
                        : 'Connected to MongoDB'
                      : isBn
                      ? 'সংযোগে সমস্যা হয়েছে'
                      : 'Connection Attention Needed'}
                  </span>
                  <span className="font-mono-tabular text-[var(--text-muted)]">
                    · DB: {statusData.databaseName}
                  </span>
                  {statusData.persistent === false ? (
                    <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700">
                      <AlertTriangle className="h-3 w-3" />
                      {isBn ? 'অস্থায়ী সেশন মেমোরি' : 'Session RAM Mode'}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded bg-[#00684A]/15 px-2 py-0.5 text-[10px] font-bold text-[#00684A]">
                      <ShieldCheck className="h-3 w-3" />
                      {isBn
                        ? 'স্থায়ী অটো-কানেক্ট সক্রিয় (রিস্টার্টে রিসেট হবে না)'
                        : 'Permanent Auto-Reconnect Active'}
                    </span>
                  )}
                </div>
                <p className="font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                  URI: {statusData.maskedUri}
                </p>
                {statusData.lastSyncSummary && (
                  <p className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                    Last Sync: {statusData.lastSyncSummary.tenantsSynced} orgs ·{' '}
                    {statusData.lastSyncSummary.jobsSynced} circulars ·{' '}
                    {statusData.lastSyncSummary.applicationsSynced} applications
                    {statusData.lastSyncedAt
                      ? ` (${new Date(statusData.lastSyncedAt).toLocaleString()})`
                      : ''}
                  </p>
                )}
                {statusData.lastError && (
                  <p className="text-[11px] font-medium text-[var(--status-danger)]">
                    {statusData.lastError}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleSyncNow}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#00684A] px-3.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
                >
                  {busyAction === 'sync' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>{isBn ? 'এখনই ডাটা সিঙ্ক করুন' : 'Sync Data Now'}</span>
                </button>

                {statusData.source === 'database' && (
                  confirmDisconnect ? (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={handleDisconnect}
                      className="min-h-[38px] rounded-lg bg-[var(--status-danger)] px-3 text-xs font-bold text-white"
                    >
                      {isBn ? 'নিশ্চিত বিচ্ছিন্ন করুন' : 'Confirm Disconnect'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDisconnect(true)}
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-semibold text-[var(--status-danger)] hover:bg-[var(--status-danger)]/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{isBn ? 'বিচ্ছিন্ন' : 'Disconnect'}</span>
                    </button>
                  )
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <Database className="h-4 w-4 text-[var(--text-muted)]" />
              <span>
                {isBn
                  ? 'এখনো কোনো MongoDB URI কানেক্ট করা হয়নি। নিচের বক্সে আপনার MongoDB Atlas Connection String বসিয়ে খুব সহজেই কানেক্ট করুন।'
                  : 'No MongoDB cluster connected yet. Paste your MongoDB Atlas URI below and click Test & Connect.'}
              </span>
            </div>
          )}
        </div>

        {/* Netlify Ephemeral RAM Warning & Permanent Env Helper */}
        {statusData && statusData.persistent === false && (
          <div className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-950">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex-1 space-y-1.5">
                <p className="flex items-center gap-1.5 font-bold text-amber-900">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                  <span>
                    {isBn
                      ? '৫–১০ মিনিট পর রিসেট স্থায়ীভাবে বন্ধ করতে Netlify Environment Variable সেট করুন'
                      : 'Permanent Fix: Set MONGODB_URI in Netlify Environment Variables to prevent 5–10 min resets'}
                  </span>
                </p>
                <p className="leading-relaxed text-amber-900/90">
                  {isBn
                    ? 'Netlify সার্ভার প্রতি ৫–১০ মিনিট পর পর রিস্টার্ট হয়। ডায়ালগ বক্সে সেভ করলে এখনই MongoDB-তে ডাটা চলে যাবে, কিন্তু স্থায়ীভাবে ধরে রাখতে আপনার Netlify Dashboard → Site configuration → Environment variables-এ Key: MONGODB_URI এবং Value হিসেবে আপনার MongoDB Atlas URI বসিয়ে Trigger Deploy দিন। এরপর আর কখনোই URI দিতে হবে না এবং ডাটা রিসেট হবে না।'
                    : 'Netlify restarts serverless functions after 5–10 min of idle time. Saving here activates live MongoDB for this active server instance immediately, but to keep every edit permanent across restarts, add Key: MONGODB_URI in Netlify → Site configuration → Environment variables and trigger a redeploy.'}
                </p>
              </div>
              {(lastEnteredUri || cleanMongoUriInput(uri)) && (
                <button
                  type="button"
                  onClick={() => {
                    const valueToCopy = lastEnteredUri || cleanMongoUriInput(uri);
                    navigator.clipboard?.writeText(valueToCopy);
                    setCopiedEnv(true);
                    setTimeout(() => setCopiedEnv(false), 2500);
                  }}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-lg border border-amber-700/40 bg-white px-3 text-xs font-bold text-amber-900 hover:bg-amber-50"
                >
                  {copiedEnv ? (
                    <Check className="h-3.5 w-3.5 text-[#00684A]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {copiedEnv
                      ? isBn
                        ? 'কপি হয়েছে!'
                        : 'Copied!'
                      : isBn
                      ? 'Netlify-এর জন্য URI কপি করুন'
                      : 'Copy MONGODB_URI for Netlify Env'}
                  </span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Feedback Banner */}
        {feedback && (
          <div
            className={`mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium ${
              feedback.type === 'ok'
                ? 'border-[var(--status-success)]/40 bg-[var(--status-success)]/10 text-[var(--status-success)]'
                : 'border-[var(--status-danger)]/40 bg-[var(--status-danger)]/10 text-[var(--status-danger)]'
            }`}
          >
            <span>{feedback.text}</span>
            {sessionExpired && onSessionExpired && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSessionExpired();
                }}
                className="rounded-lg bg-[var(--status-danger)] px-3 py-1.5 text-[11px] font-bold text-white hover:opacity-90"
              >
                {isBn ? 'পুনরায় লগইন করুন' : 'Sign In Again'}
              </button>
            )}
          </div>
        )}

        <div className={`mt-5 grid grid-cols-1 gap-6 ${showGuide ? 'lg:grid-cols-12' : ''}`}>
          {/* Left: Connection Form */}
          <form onSubmit={handleSave} className={`space-y-4 ${showGuide ? 'lg:col-span-7' : ''}`}>
            <div>
              <label className="mb-1 flex items-center justify-between text-xs font-semibold text-[var(--text-primary)]">
                <span>
                  {isBn ? 'MongoDB Connection URI (Atlas SRV) *' : 'MongoDB Connection URI *'}
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-normal text-[var(--status-success)]">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  AES-256 Encrypted at Rest
                </span>
              </label>
              <div className="relative">
                <input
                  type={showUri ? 'text' : 'password'}
                  required={!statusData?.configured}
                  value={uri}
                  onChange={(e) => setUri(e.target.value)}
                  placeholder={
                    statusData?.configured
                      ? isBn
                        ? 'আগের সেভ করা URI রাখতে খালি রাখুন, অথবা নতুন URI পেস্ট করুন'
                        : 'Leave blank to keep saved URI, or paste new mongodb+srv://...'
                      : 'mongodb+srv://username:password@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority'
                  }
                  className="min-h-[44px] w-full rounded-lg border border-[var(--border-hairline)] pl-3 pr-10 font-mono-tabular text-xs"
                />
                <button
                  type="button"
                  onClick={() => setShowUri((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  aria-label="Toggle URI visibility"
                >
                  {showUri ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                {isBn
                  ? 'লক্ষ্য রাখুন: পাসওয়ার্ডে @, # বা $ থাকলে তা URL-encode করে (%40, %23, %24) দিন।'
                  : 'Tip: If your database password contains special characters (@, #, $), URL-encode them first.'}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                  {isBn ? 'Database Name *' : 'Database Name *'}
                </label>
                <input
                  type="text"
                  required
                  value={databaseName}
                  onChange={(e) => setDatabaseName(e.target.value)}
                  placeholder="banglabank_recruitment"
                  className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] px-3 font-mono-tabular text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                  {isBn ? 'Collection Prefix (ঐচ্ছিক)' : 'Collection Prefix (Optional)'}
                </label>
                <input
                  type="text"
                  value={collectionPrefix}
                  onChange={(e) => setCollectionPrefix(e.target.value)}
                  placeholder={scope === 'platform' ? 'e.g. prod_' : `e.g. org_${tenantId || 1}_`}
                  className="min-h-[42px] w-full rounded-lg border border-[var(--border-hairline)] px-3 font-mono-tabular text-xs"
                />
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] p-3.5 text-xs">
              <label className="flex cursor-pointer items-center gap-2.5 font-medium">
                <input
                  type="checkbox"
                  checked={autoSync}
                  onChange={(e) => setAutoSync(e.target.checked)}
                  className="h-4 w-4 accent-[#00684A]"
                />
                <span>
                  {isBn
                    ? 'Auto-Sync: নতুন আবেদন জমা বা অ্যাডমিন ভেরিফাই হলে স্বয়ংক্রিয়ভাবে MongoDB-তে পাঠান'
                    : 'Auto-Sync: Automatically mirror new submissions & status updates to MongoDB'}
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-2.5 font-medium">
                <input
                  type="checkbox"
                  checked={syncOnSave}
                  onChange={(e) => setSyncOnSave(e.target.checked)}
                  className="h-4 w-4 accent-[#00684A]"
                />
                <span>
                  {isBn
                    ? 'Save করার সাথে সাথে সব পুরোনো ডাটা একবারে MongoDB-তে সিঙ্ক করুন'
                    : 'Run initial full data sync immediately when saving'}
                </span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleTest}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-[10px] border border-[var(--border-hairline)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] disabled:opacity-50"
              >
                {busyAction === 'test' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{isBn ? '১. কানেকশন টেস্ট করুন' : '1. Test Connection'}</span>
              </button>

              <button
                type="submit"
                disabled={busyAction !== null}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-[10px] bg-[#00684A] px-5 text-xs font-bold text-white hover:opacity-95 disabled:opacity-50"
              >
                {busyAction === 'save' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{isBn ? '২. সেভ ও কানেক্ট করুন' : '2. Save & Connect'}</span>
              </button>
            </div>
          </form>

          {/* Right: Built-in Step-by-Step Guide */}
          {showGuide && (
            <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-4 text-xs lg:col-span-5">
              <h3 className="font-bold text-[var(--text-primary)]">
                {isBn
                  ? 'ধাপে ধাপে MongoDB Atlas সেটআপ গাইড'
                  : 'Step-by-Step MongoDB Atlas Setup'}
              </h3>

              <ol className="space-y-3 text-[var(--text-secondary)]">
                <li className="rounded-lg bg-[var(--surface-card)] p-3 border border-[var(--border-hairline)]">
                  <p className="font-bold text-[var(--text-primary)]">
                    {isBn ? 'ধাপ ১: ফ্রি ক্লাস্টার তৈরি করুন' : 'Step 1: Create Free Cluster'}
                  </p>
                  <p className="mt-1 leading-relaxed">
                    {isBn
                      ? 'cloud.mongodb.com-এ লগইন করে "Create" → "M0 (Free)" প্ল্যান সিলেক্ট করে একটি ক্লাস্টার তৈরি করুন।'
                      : 'Sign in to cloud.mongodb.com, click "Create", choose the M0 Free tier, and deploy a cluster.'}
                  </p>
                </li>

                <li className="rounded-lg bg-[var(--surface-card)] p-3 border border-[var(--border-hairline)]">
                  <p className="font-bold text-[var(--text-primary)]">
                    {isBn ? 'ধাপ ২: ডাটাবেস ইউজার তৈরি' : 'Step 2: Create Database User'}
                  </p>
                  <p className="mt-1 leading-relaxed">
                    {isBn
                      ? 'বাম মেনুর "Database Access" থেকে নতুন Username ও Password তৈরি করুন এবং "Read and write to any database" রোল দিন।'
                      : 'Go to Database Access → Add New Database User, set username/password, and grant Read & Write permissions.'}
                  </p>
                </li>

                <li className="rounded-lg bg-[var(--surface-card)] p-3 border border-[var(--border-hairline)]">
                  <p className="font-bold text-[var(--text-primary)]">
                    {isBn ? 'ধাপ ৩: নেটওয়ার্ক অ্যাক্সেস (0.0.0.0/0)' : 'Step 3: Allow Network Access'}
                  </p>
                  <p className="mt-1 leading-relaxed">
                    {isBn
                      ? '"Network Access" → "Add IP Address" → "Allow Access from Anywhere (0.0.0.0/0)" সিলেক্ট করে Confirm করুন।'
                      : 'Open Network Access → Add IP Address → Allow Access From Anywhere (0.0.0.0/0) so the app server can connect.'}
                  </p>
                </li>

                <li className="rounded-lg bg-[var(--surface-card)] p-3 border border-[var(--border-hairline)]">
                  <p className="font-bold text-[var(--text-primary)]">
                    {isBn ? 'ধাপ ৪: URI কপি করে কানেক্ট করুন' : 'Step 4: Copy Driver URI & Connect'}
                  </p>
                  <p className="mt-1 leading-relaxed">
                    {isBn
                      ? 'Cluster-এর "Connect" → "Drivers (Node.js)" থেকে mongodb+srv:// লিংকটি কপি করে <password> এর জায়গায় আপনার পাসওয়ার্ড বসিয়ে বামের বক্সে দিন। একবার Save & Connect করলে Netlify Free প্ল্যানেও Environment Variable ছাড়াই সংযোগটি স্থায়ীভাবে সেভ থাকবে।'
                      : 'Click Connect → Drivers (Node.js), copy the mongodb+srv:// string, replace <password>, paste on the left, then click Test & Save. Once saved, it persists automatically even on Netlify Free without needing paid Environment Variables.'}
                  </p>
                </li>
              </ol>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
