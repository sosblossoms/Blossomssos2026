'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  PauseCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  ToggleLeft,
  ToggleRight,
} from 'lucide-react';
import type { FutureSelfRecord } from '@/lib/new-year/schema';

interface AdminSummary {
  total: number;
  sent: number;
  pending: number;
  paused: number;
  errored: number;
}

type FilterTab = 'all' | 'pending' | 'sent' | 'paused' | 'errors';

interface FutureSelfAdminViewProps {
  initialConfigured: boolean;
  initialAuthenticated: boolean;
}

export function FutureSelfAdminView({
  initialConfigured,
  initialAuthenticated,
}: FutureSelfAdminViewProps) {
  const [authenticated, setAuthenticated] = useState(initialAuthenticated);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [records, setRecords] = useState<FutureSelfRecord[]>([]);
  const [summary, setSummary] = useState<AdminSummary>({
    total: 0,
    sent: 0,
    pending: 0,
    paused: 0,
    errored: 0,
  });
  const [backend, setBackend] = useState<string>('');
  const [loadingList, setLoadingList] = useState(initialAuthenticated);
  const [listError, setListError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<FilterTab>('all');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [editingTimeId, setEditingTimeId] = useState<string | null>(null);
  const [timeDraft, setTimeDraft] = useState('');

  const loadResponsesData = useCallback(async () => {
    const res = await fetch('/api/new-year-messages/admin', {
      method: 'GET',
      cache: 'no-store',
    });
    if (res.status === 401) {
      return { unauthorized: true as const };
    }
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      backend?: string;
      summary?: AdminSummary;
      records?: FutureSelfRecord[];
      error?: string;
    } | null;

    return { unauthorized: false as const, ok: res.ok && Boolean(data?.ok), data };
  }, []);

  const fetchResponses = useCallback(async () => {
    setLoadingList(true);
    setListError(null);
    try {
      const result = await loadResponsesData();
      if (result.unauthorized) {
        setAuthenticated(false);
        setRecords([]);
        return;
      }
      if (!result.ok) {
        setListError(result.data?.error || 'Could not load submissions.');
        return;
      }

      setBackend(result.data?.backend || 'unknown');
      setSummary(
        result.data?.summary ?? { total: 0, sent: 0, pending: 0, paused: 0, errored: 0 },
      );
      setRecords(result.data?.records ?? []);
    } catch {
      setListError('Network error while loading submissions.');
    } finally {
      setLoadingList(false);
    }
  }, [loadResponsesData]);

  useEffect(() => {
    if (!authenticated) return;
    let cancelled = false;

    void loadResponsesData()
      .then((result) => {
        if (cancelled) return;
        if (result.unauthorized) {
          setAuthenticated(false);
          setRecords([]);
          return;
        }
        if (!result.ok) {
          setListError(result.data?.error || 'Could not load submissions.');
          return;
        }
        setBackend(result.data?.backend || 'unknown');
        setSummary(
          result.data?.summary ?? { total: 0, sent: 0, pending: 0, paused: 0, errored: 0 },
        );
        setRecords(result.data?.records ?? []);
      })
      .catch(() => {
        if (!cancelled) {
          setListError('Network error while loading submissions.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingList(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [authenticated, loadResponsesData]);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoginError(null);
    if (!password.trim()) {
      setLoginError('Please enter the admin password.');
      return;
    }

    setLoginLoading(true);
    try {
      const res = await fetch('/api/new-year-messages/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;

      if (!res.ok || !data?.ok) {
        setLoginError(data?.error || 'Authentication failed.');
        return;
      }

      setPassword('');
      setLoadingList(true);
      setAuthenticated(true);
    } catch {
      setLoginError('Network error while signing in.');
    } finally {
      setLoginLoading(false);
    }
  }

  async function handleLogout() {
    await fetch('/api/new-year-messages/admin/logout', { method: 'POST' }).catch(() => undefined);
    setAuthenticated(false);
    setRecords([]);
  }

  async function patchRecord(
    id: string,
    body: { sendToggle?: 'YES' | 'NO'; scheduleTime?: string; clearError?: boolean },
  ) {
    setUpdatingId(id);
    setListError(null);
    try {
      const res = await fetch('/api/new-year-messages/admin', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...body }),
      });
      if (res.status === 401) {
        setAuthenticated(false);
        return;
      }
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        setListError(data?.error || 'Failed to update submission.');
        return;
      }
      setEditingTimeId(null);
      await fetchResponses();
    } catch {
      setListError('Network error while updating submission.');
    } finally {
      setUpdatingId(null);
    }
  }

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((record) => {
      if (activeTab === 'sent' && !record.mailSent) return false;
      if (activeTab === 'pending' && (record.mailSent || record.sendToggle !== 'YES' || Boolean(record.error))) {
        return false;
      }
      if (activeTab === 'paused' && (record.mailSent || record.sendToggle !== 'NO')) return false;
      if (activeTab === 'errors' && (record.mailSent || !record.error)) return false;

      if (!q) return true;
      return (
        record.name.toLowerCase().includes(q) ||
        record.email.toLowerCase().includes(q) ||
        record.theme.toLowerCase().includes(q) ||
        record.message.toLowerCase().includes(q) ||
        record.id.toLowerCase().includes(q)
      );
    });
  }, [records, activeTab, searchQuery]);

  if (!authenticated) {
    return (
      <div className="min-h-[75vh] bg-[#FFDBC3] pt-36 pb-20 px-4 sm:px-6 lg:px-8">
        <div className="max-w-md mx-auto rounded-2xl bg-[#FFFCF5] border border-[#3D246C]/20 p-6 sm:p-8 shadow-xl">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-11 h-11 rounded-xl bg-[#5C4B99] text-white flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <span className="text-xs font-tech font-bold uppercase tracking-[0.16em] text-[#4C3C82] block">
                Protected Vault
              </span>
              <h1 className="font-angular text-2xl font-extrabold text-[#3D246C] tracking-tight">
                Capsule Admin
              </h1>
            </div>
          </div>

          <p className="font-body text-sm text-[#3D246C]/85 leading-relaxed mb-6">
            Enter your admin password to inspect New Year 2027 submissions, verify delivery status
            (`MailSent`), adjust schedules, or export `.xlsx`.
          </p>

          {!initialConfigured ? (
            <div
              role="alert"
              className="mb-5 rounded-xl border border-amber-700/30 bg-amber-50 p-4 text-xs sm:text-sm font-body text-amber-950"
            >
              <strong>Admin password not configured yet.</strong> Set{' '}
              <code className="font-tech font-bold">NEW_YEAR_ADMIN_PASSWORD</code> in{' '}
              <code className="font-tech font-bold">.env.local</code> or Vercel Environment Variables
              and redeploy.
            </div>
          ) : null}

          {loginError ? (
            <div
              role="alert"
              className="mb-5 rounded-xl border border-rose-700/30 bg-rose-50 p-3.5 text-sm font-body font-medium text-rose-900"
            >
              {loginError}
            </div>
          ) : null}

          <form onSubmit={handleLogin} noValidate className="space-y-4">
            <div>
              <label
                htmlFor="admin-password-input"
                className="block text-sm font-tech font-bold text-[#3D246C] mb-1.5"
              >
                Admin password
              </label>
              <div className="relative">
                <input
                  id="admin-password-input"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter NEW_YEAR_ADMIN_PASSWORD"
                  className="w-full min-h-[44px] rounded-xl border border-[#3D246C]/25 bg-white pl-3.5 pr-12 py-2.5 font-body text-base text-[#3D246C] placeholder:text-[#3D246C]/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5C4B99]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-10 h-10 rounded-lg text-[#4C3C82] hover:bg-[#9F91CC]/20 flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5C4B99]"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loginLoading || !initialConfigured}
              className="clay-btn-primary w-full min-h-[48px] px-6 py-3 rounded-xl bg-[#5C4B99] hover:bg-[#4C3C82] disabled:opacity-55 disabled:cursor-not-allowed text-white font-tech font-bold text-sm sm:text-base flex items-center justify-center gap-2 shadow-lg transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3D246C]"
            >
              <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{loginLoading ? 'Verifying...' : 'Unlock Responses'}</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  const tabs: Array<{ id: FilterTab; label: string; count: number }> = [
    { id: 'all', label: 'All', count: summary.total },
    { id: 'pending', label: 'Pending', count: summary.pending },
    { id: 'sent', label: 'Sent', count: summary.sent },
    { id: 'paused', label: 'Paused (NO)', count: summary.paused },
    { id: 'errors', label: 'Errors', count: summary.errored },
  ];

  return (
    <div className="min-h-screen bg-[#FFDBC3] pt-36 pb-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header Bar */}
        <div className="rounded-2xl bg-[#FFFCF5] border border-[#3D246C]/20 p-6 shadow-md flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-xs font-tech font-bold uppercase tracking-[0.16em] text-[#4C3C82]">
                New Year 2027 Capsule Responses
              </span>
              {backend ? (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#9F91CC]/25 text-[#3D246C] text-xs font-tech font-bold">
                  Store: {backend}
                </span>
              ) : null}
            </div>
            <h1 className="font-angular text-2xl sm:text-4xl font-extrabold text-[#3D246C] tracking-tight">
              Future Self Admin Dashboard
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void fetchResponses()}
              disabled={loadingList}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-[#3D246C]/20 bg-white hover:bg-[#FFDBC3]/40 text-[#3D246C] font-tech text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5C4B99]"
            >
              <RefreshCw
                className={`w-4 h-4 ${loadingList ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>

            <a
              href="/api/new-year-messages/admin?format=xlsx"
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#5C4B99] hover:bg-[#4C3C82] text-white font-tech text-xs sm:text-sm font-bold inline-flex items-center gap-2 shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3D246C]"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              <span>Export .xlsx</span>
            </a>

            <button
              type="button"
              onClick={() => void handleLogout()}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-[#3D246C]/25 bg-[#3D246C] hover:bg-[#4C3C82] text-white font-tech text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5C4B99]"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span>Lock</span>
            </button>
          </div>
        </div>

        {/* Metrics Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-xl bg-[#FFFCF5] border border-[#3D246C]/15 p-4 shadow-sm">
            <span className="text-xs font-tech font-bold uppercase tracking-wider text-[#4C3C82] block">
              Total Notes
            </span>
            <span className="mt-1 font-angular text-3xl font-black text-[#3D246C] tabular-nums block">
              {summary.total}
            </span>
          </div>
          <div className="rounded-xl bg-[#FFFCF5] border border-[#3D246C]/15 p-4 shadow-sm">
            <span className="text-xs font-tech font-bold uppercase tracking-wider text-[#4C3C82] block">
              Pending Send
            </span>
            <span className="mt-1 font-angular text-3xl font-black text-[#5C4B99] tabular-nums block">
              {summary.pending}
            </span>
          </div>
          <div className="rounded-xl bg-[#FFFCF5] border border-emerald-700/25 p-4 shadow-sm">
            <span className="text-xs font-tech font-bold uppercase tracking-wider text-emerald-800 block">
              MailSent = TRUE
            </span>
            <span className="mt-1 font-angular text-3xl font-black text-emerald-800 tabular-nums block">
              {summary.sent}
            </span>
          </div>
          <div className="rounded-xl bg-[#FFFCF5] border border-[#3D246C]/15 p-4 shadow-sm">
            <span className="text-xs font-tech font-bold uppercase tracking-wider text-[#4C3C82] block">
              Paused / Errors
            </span>
            <span className="mt-1 font-angular text-3xl font-black text-[#3D246C] tabular-nums block">
              {summary.paused + summary.errored}
            </span>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="rounded-2xl bg-[#FFFCF5] border border-[#3D246C]/15 p-4 sm:p-5 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter submissions">
            {tabs.map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`min-h-[44px] px-4 py-2 rounded-xl font-tech text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5C4B99] ${
                    selected
                      ? 'bg-[#3D246C] text-white shadow-sm'
                      : 'bg-white text-[#3D246C] border border-[#3D246C]/15 hover:bg-[#9F91CC]/15'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className="tabular-nums opacity-85">({tab.count})</span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full lg:w-80">
            <Search
              className="w-4 h-4 text-[#4C3C82] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, email, theme, note..."
              aria-label="Search capsule responses"
              className="w-full min-h-[44px] rounded-xl border border-[#3D246C]/20 bg-white pl-10 pr-3.5 py-2 font-body text-sm text-[#3D246C] placeholder:text-[#3D246C]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5C4B99]"
            />
          </div>
        </div>

        {listError ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-700/30 bg-rose-50 p-4 text-sm font-body font-medium text-rose-900"
          >
            {listError}
          </div>
        ) : null}

        {/* Responses List */}
        {loadingList && records.length === 0 ? (
          <div className="rounded-2xl bg-[#FFFCF5] border border-[#3D246C]/15 p-10 text-center font-body text-sm text-[#4C3C82]">
            Loading responses...
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="rounded-2xl bg-[#FFFCF5] border border-[#3D246C]/15 p-10 text-center font-body text-sm text-[#4C3C82]">
            No responses match your current filter.
          </div>
        ) : (
          <div className="space-y-4">
            {filteredRecords.map((record) => {
              const isExpanded = Boolean(expandedIds[record.id]);
              const isLong = record.message.length > 260;
              const displayMessage =
                isLong && !isExpanded
                  ? `${record.message.slice(0, 260)}...`
                  : record.message;
              const isBusy = updatingId === record.id;
              const isEditingTime = editingTimeId === record.id;

              return (
                <article
                  key={record.id}
                  className="rounded-2xl bg-[#FFFCF5] border border-[#3D246C]/20 p-5 sm:p-6 shadow-sm space-y-4"
                >
                  <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3 pb-3 border-b border-[#3D246C]/12">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-tech text-base sm:text-lg font-bold text-[#3D246C]">
                          {record.name || 'Unnamed'}
                        </h2>
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#9F91CC]/25 text-[#3D246C] text-xs font-tech font-bold">
                          {record.theme || 'General'}
                        </span>
                        {record.mailSent ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-900 text-xs font-tech font-bold">
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>MailSent: TRUE</span>
                          </span>
                        ) : record.error ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-900 text-xs font-tech font-bold">
                            <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Error: {record.error}</span>
                          </span>
                        ) : record.sendToggle === 'NO' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-xs font-tech font-bold">
                            <PauseCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Paused (NO)</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#5C4B99]/15 text-[#4C3C82] text-xs font-tech font-bold">
                            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Pending (MailSent: FALSE)</span>
                          </span>
                        )}
                      </div>
                      <p className="font-body text-sm text-[#4C3C82] break-all">
                        {record.email}
                      </p>
                      <p className="font-tech text-xs text-[#3D246C]/65 tabular-nums">
                        ID: {record.id}
                      </p>
                    </div>

                    {!record.mailSent ? (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void patchRecord(record.id, {
                              sendToggle: record.sendToggle === 'YES' ? 'NO' : 'YES',
                            })
                          }
                          className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#3D246C]/20 bg-white hover:bg-[#FFDBC3]/40 text-[#3D246C] font-tech text-xs font-bold inline-flex items-center gap-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5C4B99]"
                        >
                          {record.sendToggle === 'YES' ? (
                            <ToggleRight className="w-4 h-4 text-[#5C4B99]" aria-hidden="true" />
                          ) : (
                            <ToggleLeft className="w-4 h-4 text-[#4C3C82]" aria-hidden="true" />
                          )}
                          <span>SendToggle: {record.sendToggle}</span>
                        </button>

                        {record.error ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void patchRecord(record.id, { clearError: true })}
                            className="min-h-[44px] px-3.5 py-2 rounded-xl border border-rose-700/25 bg-rose-50 hover:bg-rose-100 text-rose-900 font-tech text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5C4B99]"
                          >
                            Clear Error
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  {/* Message Body */}
                  <div className="rounded-xl border border-[#3D246C]/15 bg-white p-4 font-body text-sm sm:text-base text-[#3D246C] whitespace-pre-wrap leading-relaxed">
                    {displayMessage}
                    {isLong ? (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedIds((prev) => ({
                            ...prev,
                            [record.id]: !isExpanded,
                          }))
                        }
                        className="ml-2 font-tech text-xs font-bold text-[#5C4B99] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5C4B99]"
                      >
                        {isExpanded ? 'Show less' : 'Read full letter'}
                      </button>
                    ) : null}
                  </div>

                  {/* Schedule & Delivery Metadata Row */}
                  <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-tech text-[#4C3C82]">
                    <div className="flex flex-wrap items-center gap-4">
                      {isEditingTime ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={timeDraft}
                            onChange={(e) => setTimeDraft(e.target.value)}
                            placeholder="YYYY-MM-DD HH:MM:SS or NOW"
                            aria-label="Edit delivery time"
                            className="min-h-[44px] px-3 py-1.5 rounded-lg border border-[#3D246C]/30 bg-white text-[#3D246C] text-xs font-tech"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void patchRecord(record.id, { scheduleTime: timeDraft })
                            }
                            className="min-h-[44px] px-3.5 py-1.5 rounded-lg bg-[#5C4B99] text-white font-bold"
                          >
                            Save Time
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingTimeId(null)}
                            className="min-h-[44px] px-3 py-1.5 rounded-lg border border-[#3D246C]/20 bg-white text-[#3D246C]"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-2">
                          <span className="tabular-nums">
                            <strong>Time:</strong> {record.scheduleTime}
                          </span>
                          {!record.mailSent ? (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTimeId(record.id);
                                setTimeDraft(record.scheduleTime);
                              }}
                              className="min-h-[44px] px-3 py-1.5 rounded-lg border border-[#3D246C]/20 bg-white hover:bg-[#FFDBC3]/40 text-[#3D246C] font-bold"
                            >
                              Edit Time
                            </button>
                          ) : null}
                        </div>
                      )}

                      {record.sentAt ? (
                        <span className="tabular-nums">
                          <strong>SentAt:</strong> {record.sentAt}
                        </span>
                      ) : null}
                    </div>

                    {record.messageId ? (
                      <span className="tabular-nums break-all">
                        <strong>SES MessageId:</strong> {record.messageId}
                      </span>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
