import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { PublicPortal } from './components/PublicPortal';
import { copy } from './shared/i18n';
import type { JobPost, Lang, Tenant } from './shared/types';

const AdminConsole = lazy(() =>
  import('./components/AdminConsole').then((m) => ({ default: m.AdminConsole }))
);
const ApplicationWizard = lazy(() =>
  import('./components/ApplicationWizard').then((m) => ({ default: m.ApplicationWizard }))
);
const SecretAuthModal = lazy(() =>
  import('./components/SecretAuthModals').then((m) => ({ default: m.SecretAuthModal }))
);
const StatusCheck = lazy(() =>
  import('./components/StatusCheck').then((m) => ({ default: m.StatusCheck }))
);
const SuccessScreen = lazy(() =>
  import('./components/SuccessScreen').then((m) => ({ default: m.SuccessScreen }))
);
const SuperAdminConsole = lazy(() =>
  import('./components/SuperAdminConsole').then((m) => ({ default: m.SuperAdminConsole }))
);

function RouteLoadingFallback() {
  return (
    <div className="mx-auto max-w-[1100px] px-4 py-10 sm:px-6">
      <div className="card-surface animate-pulse space-y-4 p-8">
        <div className="h-5 w-1/3 rounded bg-[var(--surface-subtle)]" />
        <div className="h-12 w-full rounded bg-[var(--surface-subtle)]" />
        <div className="h-12 w-2/3 rounded bg-[var(--surface-subtle)]" />
      </div>
    </div>
  );
}

type RouteState =
  | { view: 'portal' }
  | { view: 'apply'; slug: string; draftToken: string | null; jobPostId?: number }
  | { view: 'success'; slug: string; token: string }
  | { view: 'status'; queryId: string }
  | { view: 'admin' }
  | { view: 'super-admin' };

interface AuthSession {
  token: string;
  user: {
    role: 'super_admin' | 'tenant_admin';
    username: string;
    tenantId: number | null;
    tenantSlug?: string;
    email: string;
  };
}

function parseLocation(): RouteState {
  const path = window.location.pathname;
  const params = new URLSearchParams(window.location.search);

  if (path.startsWith('/status')) {
    return { view: 'status', queryId: params.get('id') || '' };
  }

  const successMatch = path.match(/^\/j\/([^/]+)\/success\/([^/]+)/);
  if (successMatch) {
    return { view: 'success', slug: successMatch[1], token: successMatch[2] };
  }

  const applyMatch = path.match(/^\/j\/([^/]+)\/apply(?:\/([^/]+))?/);
  if (applyMatch) {
    const jobParam = params.get('job');
    return {
      view: 'apply',
      slug: applyMatch[1],
      draftToken: applyMatch[2] || null,
      jobPostId: jobParam ? Number(jobParam) : undefined,
    };
  }

  return { view: 'portal' };
}

export default function App() {
  const [lang, setLang] = useState<Lang>('en');
  const [route, setRoute] = useState<RouteState>(() => parseLocation());
  const [activeTenant, setActiveTenant] = useState<Tenant | null>(null);
  const [jobs, setJobs] = useState<JobPost[]>([]);
  const [isClosed, setIsClosed] = useState(false);
  const [closedReason, setClosedReason] = useState<'suspended' | 'expired' | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Public Track / Download Applicant Copy Quick Modal
  const [showTrackModal, setShowTrackModal] = useState(false);

  // Hidden Auth Sessions (strictly in-memory React state, never persisted in localStorage)
  const [clientAuth, setClientAuth] = useState<AuthSession | null>(null);
  const [superAuth, setSuperAuth] = useState<AuthSession | null>(null);
  const [superFocusTenantId, setSuperFocusTenantId] = useState<number | null>(null);
  const [authModalMode, setAuthModalMode] = useState<'client_admin' | 'super_admin' | null>(null);
  const [applyNonce, setApplyNonce] = useState(0);

  const t = copy[lang];

  const navigate = useCallback((url: string) => {
    window.history.pushState({}, '', url);
    const nextRoute = parseLocation();
    if (nextRoute.view === 'apply' && !nextRoute.draftToken) {
      setApplyNonce((n) => n + 1);
    }
    setRoute(nextRoute);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const loadActivePortal = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/public/portal');
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error(
          'Portal API is unreachable or returned a non-JSON response. Please check your serverless/API configuration.'
        );
      }
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to load recruitment portal');
      }
      setActiveTenant(data.tenant);
      setJobs(data.jobs || []);
      setIsClosed(Boolean(data.isClosed));
      setClosedReason(data.closedReason || null);
    } catch (err: any) {
      setLoadError(err.message || 'Unable to connect to portal.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadActivePortal();
  }, [loadActivePortal]);

  useEffect(() => {
    const onPop = () => setRoute(parseLocation());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Hidden Trigger Helpers
  const openClientAdminTrigger = useCallback(() => {
    if (clientAuth) {
      setRoute({ view: 'admin' });
    } else {
      setAuthModalMode('client_admin');
    }
  }, [clientAuth]);

  const openSuperAdminTrigger = useCallback(() => {
    if (superAuth) {
      setRoute({ view: 'super-admin' });
    } else {
      setAuthModalMode('super_admin');
    }
  }, [superAuth]);

  // Listen to Secret Hash Routes (#/admin, #/admin-login, #/super-admin)
  useEffect(() => {
    const checkHash = () => {
      const h = window.location.hash.toLowerCase();
      if (h === '#/super-admin') {
        openSuperAdminTrigger();
      } else if (h === '#/admin' || h === '#/admin-login') {
        openClientAdminTrigger();
      }
    };
    checkHash();
    window.addEventListener('hashchange', checkHash);
    return () => window.removeEventListener('hashchange', checkHash);
  }, [openClientAdminTrigger, openSuperAdminTrigger]);

  // Listen to Secret Keyboard Shortcuts (Ctrl+Shift+A / Ctrl+Shift+S)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || !e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (key === 'a') {
        e.preventDefault();
        openClientAdminTrigger();
      } else if (key === 's') {
        e.preventDefault();
        openSuperAdminTrigger();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openClientAdminTrigger, openSuperAdminTrigger]);

  // Apply dynamic per-tenant CSS variables & document title
  const dynamicThemeStyle = activeTenant
    ? ({
        '--brand-primary': activeTenant.primaryColor,
        '--brand-navy': activeTenant.navyColor,
      } as React.CSSProperties)
    : undefined;

  useEffect(() => {
    if (activeTenant) {
      const bankTitle = lang === 'bn' ? activeTenant.nameBn : activeTenant.nameEn;
      document.title = `AB Bank Job Apply — ${bankTitle}`;
      const iconUrl = activeTenant.faviconUrl || activeTenant.logoUrl;
      if (iconUrl) {
        let link = document.querySelector("link[rel='icon']") as HTMLLinkElement | null;
        if (!link) {
          link = document.createElement('link');
          link.rel = 'icon';
          document.head.appendChild(link);
        }
        link.href = iconUrl;
      }
    } else {
      document.title = 'AB Bank Job Apply';
    }
  }, [activeTenant, lang]);

  const currentSlug = activeTenant?.slug || 'ab-bank-plc';

  const trustBadgeConfig = React.useMemo(() => {
    if (!activeTenant) {
      return { enabled: true, text: 'Powered by AB Bank' };
    }
    let cf: Record<string, any> = {};
    try {
      cf = JSON.parse(activeTenant.customFieldsJson || '{}');
    } catch {
      cf = {};
    }
    const enabled = cf.poweredByEnabled !== false;
    const defaultText = activeTenant.nameEn.toLowerCase().includes('ab bank')
      ? 'Powered by AB Bank'
      : `Powered by ${activeTenant.nameEn}`;
    const text =
      typeof cf.poweredByText === 'string' && cf.poweredByText.trim()
        ? cf.poweredByText.trim()
        : defaultText;
    return { enabled, text };
  }, [activeTenant]);

  const clearHashAndGoHome = () => {
    if (window.location.hash) {
      window.history.replaceState({}, '', '/');
    } else {
      window.history.pushState({}, '', '/');
    }
    setRoute({ view: 'portal' });
  };

  const navigateToCirculars = () => {
    if (window.location.hash) {
      window.history.replaceState({}, '', '/');
    } else if (window.location.pathname !== '/') {
      window.history.pushState({}, '', '/');
    }
    setRoute({ view: 'portal' });
    window.setTimeout(() => {
      document.getElementById('circulars')?.scrollIntoView({ behavior: 'smooth' });
    }, 60);
  };

  return (
    <div style={dynamicThemeStyle} className="min-h-screen bg-[var(--surface-canvas)] text-[var(--text-primary)]">
      {/* 3-Zone Top Bar Contract — Strictly Public Navigation (Zero Admin Links) */}
      <header className="no-print sticky top-0 z-40 border-b border-[var(--border-hairline)] bg-[var(--surface-card)]/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-[1360px] items-center justify-between gap-8 px-4 py-3 sm:px-6">
          {/* Zone 1: Single-line Brand Logo & Wordmark */}
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              clearHashAndGoHome();
            }}
            className="flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap shrink-0"
          >
            <img
              src={activeTenant?.logoUrl || '/assets/aistudio/AB_Bank_logo_5403eb8a.png'}
              alt={activeTenant ? (lang === 'bn' ? activeTenant.nameBn : activeTenant.nameEn) : 'AB Bank PLC'}
              width={32}
              height={32}
              decoding="async"
              fetchPriority="high"
              className="h-8 w-8 rounded-lg border border-[var(--border-hairline)] bg-white object-contain p-0.5"
            />
            <span>
              {activeTenant
                ? lang === 'bn'
                  ? activeTenant.nameBn
                  : activeTenant.nameEn
                : 'AB Bank Job Apply'}
            </span>
          </a>

          {/* Zone 2: Concise single-line public navigation links (Home first, then Circular) */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[var(--text-secondary)]">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                clearHashAndGoHome();
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="hover:text-[var(--text-primary)] hover:underline whitespace-nowrap shrink-0"
            >
              {t.navHome}
            </a>
            <a
              href="/#circulars"
              onClick={(e) => {
                e.preventDefault();
                navigateToCirculars();
              }}
              className="hover:text-[var(--text-primary)] hover:underline whitespace-nowrap shrink-0"
            >
              {t.navCircular}
            </a>
            <a
              href="/status"
              onClick={(e) => {
                e.preventDefault();
                navigate('/status');
              }}
              className="hover:text-[var(--text-primary)] hover:underline whitespace-nowrap shrink-0"
            >
              {t.navStatus}
            </a>
            <button
              type="button"
              onClick={() => setLang((prev) => (prev === 'bn' ? 'en' : 'bn'))}
              className="hover:text-[var(--text-primary)] hover:underline whitespace-nowrap shrink-0"
            >
              {t.langToggle}
            </button>
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLang((prev) => (prev === 'bn' ? 'en' : 'bn'))}
              className="min-h-[40px] rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-semibold md:hidden whitespace-nowrap shrink-0"
            >
              {t.langToggle}
            </button>
            <button
              type="button"
              disabled={isClosed}
              onClick={() => navigate(`/j/${currentSlug}/apply`)}
              className="btn-primary min-h-[40px] px-4 text-xs sm:text-sm whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {t.navApply}
            </button>
          </div>
        </div>

        {/* Compact mobile navigation row */}
        <div className="flex items-center gap-4 overflow-x-auto border-t border-[var(--border-hairline)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] md:hidden">
          <button
            type="button"
            onClick={() => {
              clearHashAndGoHome();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="whitespace-nowrap shrink-0"
          >
            {t.navHome}
          </button>
          <button
            type="button"
            onClick={navigateToCirculars}
            className="whitespace-nowrap shrink-0"
          >
            {t.navCircular}
          </button>
          <button
            type="button"
            onClick={() => navigate('/status')}
            className="whitespace-nowrap shrink-0"
          >
            {t.navStatus}
          </button>
        </div>
      </header>

      {/* Main Content */}
      {loadError ? (
        <div className="mx-auto max-w-[640px] px-4 py-12">
          <div className="card-surface p-8 text-center">
            <p className="text-sm font-medium text-[var(--status-danger)]">{loadError}</p>
            <button
              type="button"
              onClick={loadActivePortal}
              className="btn-primary mt-4 px-5 text-sm"
            >
              Retry
            </button>
          </div>
        </div>
      ) : loading && !activeTenant && route.view === 'portal' ? (
        <div className="mx-auto max-w-[1200px] px-4 py-10">
          <div className="card-surface h-80 animate-pulse p-8" />
        </div>
      ) : (
        <>
          {route.view === 'portal' && activeTenant && (
            <PublicPortal
              lang={lang}
              tenant={activeTenant}
              jobs={jobs}
              isClosed={isClosed}
              closedReason={closedReason}
              onStartApply={(jobId) =>
                navigate(
                  jobId
                    ? `/j/${activeTenant.slug}/apply?job=${jobId}`
                    : `/j/${activeTenant.slug}/apply`
                )
              }
              onResumeDraft={(draftToken) =>
                navigate(`/j/${activeTenant.slug}/apply/${draftToken}`)
              }
              onOpenTrackCopy={() => setShowTrackModal(true)}
              onSecretLogoTrigger={openClientAdminTrigger}
            />
          )}

          {route.view !== 'portal' && (
            <Suspense fallback={<RouteLoadingFallback />}>
              {route.view === 'apply' && activeTenant && (
                <div className="animate-fade-slide-up">
                  <ApplicationWizard
                    key={`apply-${route.draftToken || `fresh-${applyNonce}`}-${route.jobPostId || 'default'}`}
                    lang={lang}
                    tenant={activeTenant}
                    jobs={jobs}
                    initialDraftToken={route.draftToken}
                    initialJobPostId={route.jobPostId}
                    onCancelToPortal={clearHashAndGoHome}
                    onSubmittedSuccess={(successToken) =>
                      navigate(`/j/${activeTenant.slug}/success/${successToken}`)
                    }
                  />
                </div>
              )}

              {route.view === 'success' && (
                <div className="animate-fade-slide-up">
                  <SuccessScreen
                    lang={lang}
                    token={route.token}
                    onGoStatusCheck={(code) =>
                      navigate(code ? `/status?id=${encodeURIComponent(code)}` : '/status')
                    }
                    onBackHome={clearHashAndGoHome}
                  />
                </div>
              )}

              {route.view === 'status' && (
                <div className="animate-fade-slide-up">
                  <StatusCheck lang={lang} initialId={route.queryId} />
                </div>
              )}

              {route.view === 'admin' && (clientAuth || superAuth) && activeTenant && (() => {
                const activeAdminSession =
                  superFocusTenantId !== null && superAuth ? superAuth : clientAuth || superAuth!;
                return (
                  <AdminConsole
                    lang={lang}
                    token={activeAdminSession.token}
                    adminUser={activeAdminSession.user}
                    initialTenants={[activeTenant]}
                    initialSelectedTenantId={superFocusTenantId || undefined}
                    onBackToSuperAdmin={
                      superAuth && superFocusTenantId !== null
                        ? () => {
                            setSuperFocusTenantId(null);
                            setRoute({ view: 'super-admin' });
                          }
                        : undefined
                    }
                    onTenantsUpdated={loadActivePortal}
                    onSignOut={() => {
                      setClientAuth(null);
                      setSuperFocusTenantId(null);
                      clearHashAndGoHome();
                    }}
                    onSessionExpired={() => {
                      if (superFocusTenantId !== null && superAuth) {
                        setSuperAuth(null);
                        setSuperFocusTenantId(null);
                        setAuthModalMode('super_admin');
                      } else {
                        setClientAuth(null);
                        setAuthModalMode('client_admin');
                      }
                    }}
                  />
                );
              })()}

              {route.view === 'super-admin' && superAuth && (
                <SuperAdminConsole
                  lang={lang}
                  token={superAuth.token}
                  onOpenTenantAdmin={(tenantId) => {
                    setSuperFocusTenantId(tenantId);
                    setRoute({ view: 'admin' });
                  }}
                  onPreviewPublicPortal={() => clearHashAndGoHome()}
                  onPublicPortalChanged={loadActivePortal}
                  onSignOut={() => {
                    setSuperAuth(null);
                    setSuperFocusTenantId(null);
                    clearHashAndGoHome();
                  }}
                  onSessionExpired={() => {
                    setSuperAuth(null);
                    setSuperFocusTenantId(null);
                    setAuthModalMode('super_admin');
                  }}
                />
              )}
            </Suspense>
          )}
        </>
      )}

      {/* Track / Download Applicant Copy Quick Modal */}
      {showTrackModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="card-surface animate-modal-in max-h-[90vh] w-full max-w-3xl overflow-y-auto p-6">
            <div className="mb-4 flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <h2 className="text-lg font-bold text-[var(--text-primary)]">{t.checkStatusTitle}</h2>
              <button
                type="button"
                onClick={() => setShowTrackModal(false)}
                className="min-h-[40px] min-w-[40px] rounded-lg p-2 text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <Suspense fallback={<RouteLoadingFallback />}>
              <StatusCheck lang={lang} compact />
            </Suspense>
          </div>
        </div>
      )}

      {/* Hidden Client Admin / Super Admin Login Modal */}
      {authModalMode && (
        <Suspense fallback={null}>
          <SecretAuthModal
            lang={lang}
            mode={authModalMode}
            onClose={() => {
              setAuthModalMode(null);
              if (window.location.hash) {
                window.history.replaceState({}, '', window.location.pathname);
              }
            }}
            onSuccess={(payload) => {
              if (authModalMode === 'super_admin') {
                setSuperAuth({ token: payload.token, user: payload.user });
                setAuthModalMode(null);
                setRoute({ view: 'super-admin' });
              } else {
                setClientAuth({ token: payload.token, user: payload.user });
                setAuthModalMode(null);
                setRoute({ view: 'admin' });
              }
            }}
          />
        </Suspense>
      )}

      {/* Clean Public Footer (Zero Admin Links) */}
      <footer className="no-print border-t border-[var(--border-hairline)] bg-[var(--surface-card)] pt-6 pb-20 sm:pb-16 text-center text-xs text-[var(--text-muted)]">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3 px-4 sm:px-6">
          <span>
            {activeTenant
              ? `${lang === 'bn' ? activeTenant.nameBn : activeTenant.nameEn} · ${activeTenant.subdomain}`
              : 'Recruitment Portal'}
          </span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => navigate('/status')}
              className="hover:text-[var(--text-primary)] hover:underline"
            >
              {t.navStatus}
            </button>
          </div>
        </div>
      </footer>

      {/* Responsive Fixed Bottom-Right Organization Trust Badge (covers host attribution badge) */}
      {trustBadgeConfig.enabled && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          title={trustBadgeConfig.text}
          className="no-print fixed bottom-2.5 right-2.5 sm:bottom-3.5 sm:right-3.5 z-[2147483647] inline-flex min-h-[46px] sm:min-h-[48px] min-w-[225px] sm:min-w-[248px] max-w-[calc(100vw-20px)] items-center justify-center gap-2.5 rounded-full border border-white/25 bg-[var(--brand-navy,#0B1F3A)] px-5 py-2.5 text-white shadow-[0_10px_28px_rgba(11,31,58,0.42)] transition-transform duration-150 hover:scale-[1.02] focus:outline-none"
        >
          <img
            src={activeTenant?.logoUrl || '/assets/aistudio/AB_Bank_logo_5403eb8a.png'}
            alt=""
            className="h-6 w-6 shrink-0 rounded-full bg-white object-contain p-0.5"
          />
          <span className="truncate whitespace-nowrap text-xs sm:text-sm font-bold tracking-tight">
            {trustBadgeConfig.text}
          </span>
        </button>
      )}
    </div>
  );
}
