import React, { useState } from 'react';
import { Lock, Shield, X } from 'lucide-react';
import { copy } from '../shared/i18n';
import type { Lang, Tenant } from '../shared/types';

interface SecretAuthModalProps {
  lang: Lang;
  mode: 'client_admin' | 'super_admin';
  onClose: () => void;
  onSuccess: (payload: {
    token: string;
    user: {
      role: 'super_admin' | 'tenant_admin';
      username: string;
      tenantId: number | null;
      tenantSlug?: string;
      email: string;
    };
    tenant?: Tenant;
  }) => void;
}

export const SecretAuthModal: React.FC<SecretAuthModalProps> = ({
  lang,
  mode,
  onClose,
  onSuccess,
}) => {
  const t = copy[lang];
  const [username, setUsername] = useState(mode === 'super_admin' ? 'superadmin' : 'admin');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, username, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Authentication failed.');
      } else {
        onSuccess(data);
      }
    } catch {
      setError('Network error during sign in.');
    } finally {
      setBusy(false);
    }
  };

  const isSuper = mode === 'super_admin';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="secret-auth-title"
    >
      <div className="card-surface w-full max-w-md p-6 sm:p-7">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--brand-navy)] text-white">
              {isSuper ? <Shield className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
            </div>
            <div>
              <h2 id="secret-auth-title" className="text-base font-bold text-[var(--text-primary)]">
                {isSuper ? t.superAdminLoginTitle : t.clientAdminLoginTitle}
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                {isSuper
                  ? 'SaaS Multi-Tenant Root Access'
                  : 'Authorized Organization Control Center'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded-lg p-2 text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div className="floating-field">
            <input
              id="auth-username"
              type="text"
              required
              autoComplete="username"
              placeholder=" "
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="floating-input font-mono-tabular"
            />
            <label htmlFor="auth-username" className="floating-label">
              {t.username}
            </label>
          </div>

          <div className="floating-field">
            <input
              id="auth-password"
              type="password"
              required
              autoComplete="current-password"
              placeholder=" "
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="floating-input"
            />
            <label htmlFor="auth-password" className="floating-label">
              {t.password}
            </label>
          </div>

          {error && (
            <p className="rounded-lg bg-[var(--status-danger)]/10 p-3 text-xs font-medium text-[var(--status-danger)]">
              {error}
            </p>
          )}

          {/* Subtle demo credentials hint strictly inside hidden modal */}
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-3 py-2 text-[11px] text-[var(--text-muted)]">
            {isSuper ? (
              <span>
                Demo credentials: <strong className="font-mono-tabular text-[var(--text-primary)]">superadmin</strong> /{' '}
                <strong className="font-mono-tabular text-[var(--text-primary)]">super123</strong>
              </span>
            ) : (
              <span>
                Demo credentials: <strong className="font-mono-tabular text-[var(--text-primary)]">admin</strong> /{' '}
                <strong className="font-mono-tabular text-[var(--text-primary)]">admin123</strong>
              </span>
            )}
          </div>

          <button type="submit" disabled={busy} className="btn-primary w-full px-5 text-sm">
            {busy ? '...' : t.loginBtn}
          </button>
        </form>
      </div>
    </div>
  );
};
