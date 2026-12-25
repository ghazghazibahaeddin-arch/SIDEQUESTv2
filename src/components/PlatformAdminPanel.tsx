'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ShieldAlert, UserCheck, UserX, Search, RefreshCw, KeyRound, ScrollText, Scale } from 'lucide-react';
import { ALL_PLATFORM_ROLES } from '../types/platform';

interface AdminUserRow {
  id: number;
  displayName: string;
  handle: string;
  email: string;
  emailVerified: boolean;
  roles: string[];
  accountStatus: 'active' | 'suspended' | 'banned';
  statusReason: string | null;
  statusUpdatedAt: string | null;
  createdAt: string;
}

interface AdminAuditRow {
  id: number;
  actorUserId: number | null;
  action: string;
  targetType: string;
  targetId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export function PlatformAdminPanel({ isAdmin }: { isAdmin: boolean }) {
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditRow[]>([]);
  const [auditScope, setAuditScope] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reasonDrafts, setReasonDrafts] = useState<Record<number, string>>({});
  const [roleDrafts, setRoleDrafts] = useState<Record<number, string>>({});
  const [entitlementForm, setEntitlementForm] = useState({ resourceId: '', userId: '', reason: '' });

  const loadAdminData = useCallback(async (search = '') => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = search.trim() ? `&q=${encodeURIComponent(search.trim())}` : '';
      const [auditRes, usersRes] = await Promise.all([
        fetch('/api/admin?section=audit', { cache: 'no-store' }),
        isAdmin ? fetch(`/api/admin?section=users${qs}`, { cache: 'no-store' }) : Promise.resolve(null),
      ]);
      const auditJson = await auditRes.json().catch(() => ({}));
      if (auditRes.ok) {
        setAuditLogs(Array.isArray(auditJson.auditLogs) ? auditJson.auditLogs : []);
        setAuditScope(String(auditJson.scope || ''));
      } else if (auditJson.error) {
        setErrorMsg(auditJson.error);
      }
      if (usersRes) {
        const usersJson = await usersRes.json().catch(() => ({}));
        if (usersRes.ok) {
          setUsers(Array.isArray(usersJson.users) ? usersJson.users : []);
        } else if (usersJson.error) {
          setErrorMsg(usersJson.error);
        }
      }
    } catch {
      setErrorMsg('Failed to load platform administration data.');
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadAdminData('');
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadAdminData]);

  const handleAccountAction = async (
    userId: number,
    action: 'suspend_user' | 'ban_user' | 'reactivate_user'
  ) => {
    const reason = (reasonDrafts[userId] || '').trim();
    if (action !== 'reactivate_user' && reason.length < 5) {
      setErrorMsg('Please enter a moderation reason (minimum 5 characters) before suspending or banning.');
      return;
    }
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, userId, reason }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json.error || 'Action failed.');
        return;
      }
      setFeedback(`Updated user #${userId} status to ${json.user?.accountStatus}.`);
      setReasonDrafts((prev) => ({ ...prev, [userId]: '' }));
      void loadAdminData(query);
    } catch {
      setErrorMsg('Network error executing account moderation action.');
    }
  };

  const handleAddRole = async (u: AdminUserRow) => {
    const roleToAdd = roleDrafts[u.id] || '';
    if (!roleToAdd) return;
    const nextRoles = Array.from(new Set([...u.roles, roleToAdd]));
    setErrorMsg(null);
    setFeedback(null);
    const res = await fetch('/api/admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'update_user_roles',
        userId: u.id,
        roles: nextRoles,
        reason: reasonDrafts[u.id] || `Granted ${roleToAdd}`,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErrorMsg(json.error || 'Role update failed.');
      return;
    }
    setFeedback(`Added role "${roleToAdd}" to @${u.handle}.`);
    void loadAdminData(query);
  };

  const handleRemoveRole = async (u: AdminUserRow, roleToRemove: string) => {
    const nextRoles = u.roles.filter((r) => r !== roleToRemove);
    if (nextRoles.length === 0) {
      setErrorMsg('A user must retain at least one role.');
      return;
    }
    setErrorMsg(null);
    setFeedback(null);
    const res = await fetch('/api/admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'update_user_roles',
        userId: u.id,
        roles: nextRoles,
        reason: reasonDrafts[u.id] || `Revoked ${roleToRemove}`,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErrorMsg(json.error || 'Role update failed.');
      return;
    }
    setFeedback(`Removed role "${roleToRemove}" from @${u.handle}.`);
    void loadAdminData(query);
  };

  const handleGrantEntitlement = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setFeedback(null);
    const res = await fetch('/api/admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'grant_resource_entitlement',
        resourceId: Number(entitlementForm.resourceId),
        userId: Number(entitlementForm.userId),
        reason: entitlementForm.reason || 'Granted from Platform Admin panel',
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErrorMsg(json.error || 'Failed to grant resource entitlement.');
      return;
    }
    setFeedback(`Granted entitlement #${json.entitlement?.id} for resource #${entitlementForm.resourceId}.`);
    setEntitlementForm({ resourceId: '', userId: '', reason: '' });
    void loadAdminData(query);
  };

  return (
    <div className="space-y-6">
      {errorMsg && (
        <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          {errorMsg}
        </div>
      )}
      {feedback && (
        <div role="status" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          {feedback}
        </div>
      )}

      {isAdmin && (
        <>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-semibold flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-blue-500" />
                  Platform Users, Roles &amp; Account Status
                </h3>
                <p className="text-[11px] text-slate-500">
                  SIDEQUEST Administrator only. All role changes, suspensions, bans, and reactivations are audit-logged.
                </p>
              </div>
              <Link
                href="/admin/commerce"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-medium hover:bg-amber-500/20 shrink-0"
              >
                <Scale className="w-3.5 h-3.5" />
                <span>FiveM Commerce Governance</span>
              </Link>
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void loadAdminData(query);
                }}
              >
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                  <input
                    type="search"
                    aria-label="Search platform users"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Email, handle, or name..."
                    className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-xs w-52"
                  />
                </div>
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-500"
                >
                  Search
                </button>
                <button
                  type="button"
                  aria-label="Refresh admin data"
                  onClick={() => void loadAdminData(query)}
                  className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-500 hover:text-white"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                </button>
              </form>
            </div>

            {users.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                {loading ? 'Loading accounts...' : 'No matching user accounts found.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {users.map((u) => (
                  <div key={u.id} className="py-3.5 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-slate-900 dark:text-white">{u.displayName}</span>{' '}
                        <span className="font-mono text-slate-500">@{u.handle} · #{u.id}</span>{' '}
                        <span className="text-slate-400">({u.email})</span>
                      </div>
                      <span
                        className={`font-mono px-2 py-0.5 rounded border text-[10px] uppercase ${
                          u.accountStatus === 'active'
                            ? 'border-emerald-500/40 text-emerald-400'
                            : u.accountStatus === 'suspended'
                            ? 'border-amber-500/40 text-amber-400'
                            : 'border-rose-500/40 text-rose-400'
                        }`}
                      >
                        {u.accountStatus}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {u.roles.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => void handleRemoveRole(u, r)}
                          title={`Remove ${r}`}
                          className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-[10px] font-mono hover:border-rose-500/50"
                        >
                          {r} ×
                        </button>
                      ))}
                      <select
                        aria-label={`Select role to grant to ${u.handle}`}
                        value={roleDrafts[u.id] || ''}
                        onChange={(e) => setRoleDrafts((prev) => ({ ...prev, [u.id]: e.target.value }))}
                        className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-[10px]"
                      >
                        <option value="">+ Add role...</option>
                        {ALL_PLATFORM_ROLES.filter((r) => !u.roles.includes(r)).map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                      {roleDrafts[u.id] && (
                        <button
                          type="button"
                          onClick={() => void handleAddRole(u)}
                          className="px-2 py-0.5 rounded bg-blue-600 text-white text-[10px]"
                        >
                          Assign
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        aria-label={`Moderation reason for ${u.handle}`}
                        value={reasonDrafts[u.id] || ''}
                        onChange={(e) => setReasonDrafts((prev) => ({ ...prev, [u.id]: e.target.value }))}
                        placeholder="Mandatory reason (for suspend/ban/role audit)"
                        className="flex-1 min-w-[200px] px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-[11px]"
                      />
                      {u.accountStatus === 'active' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleAccountAction(u.id, 'suspend_user')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-500/40 text-amber-400 hover:bg-amber-500/10"
                          >
                            <UserX className="w-3 h-3" /> Suspend
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleAccountAction(u.id, 'ban_user')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-500/40 text-rose-400 hover:bg-rose-500/10"
                          >
                            <UserX className="w-3 h-3" /> Ban
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleAccountAction(u.id, 'reactivate_user')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10"
                        >
                          <UserCheck className="w-3 h-3" /> Reactivate
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <form
            onSubmit={handleGrantEntitlement}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3"
          >
            <h3 className="font-display text-sm font-semibold flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-blue-500" />
              Grant Resource Download Entitlement
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
              <input
                type="number"
                required
                min={1}
                placeholder="Resource ID"
                value={entitlementForm.resourceId}
                onChange={(e) => setEntitlementForm((p) => ({ ...p, resourceId: e.target.value }))}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
              <input
                type="number"
                required
                min={1}
                placeholder="User ID"
                value={entitlementForm.userId}
                onChange={(e) => setEntitlementForm((p) => ({ ...p, userId: e.target.value }))}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
              <input
                type="text"
                placeholder="Grant reason / license ref"
                value={entitlementForm.reason}
                onChange={(e) => setEntitlementForm((p) => ({ ...p, reason: e.target.value }))}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-500"
              >
                Grant Access
              </button>
            </div>
          </form>
        </>
      )}

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-sm font-semibold flex items-center gap-2">
            <ScrollText className="w-4 h-4 text-blue-500" />
            Platform Audit Logs ({auditLogs.length})
          </h3>
          <span className="font-mono text-[10px] text-slate-400 uppercase">
            Scope: {auditScope || (isAdmin ? 'platform_full' : 'moderation_scoped')}
          </span>
        </div>
        {auditLogs.length === 0 ? (
          <p className="text-xs text-slate-500">No audit log records available in your scope.</p>
        ) : (
          <div className="max-h-80 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
            {auditLogs.map((log) => (
              <div key={log.id} className="py-2 text-[11px] flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <div className="font-mono min-w-0">
                  <span className="text-blue-400">{log.action}</span>{' '}
                  <span className="text-slate-400">
                    {log.targetType}#{log.targetId} · actor:{log.actorUserId ?? 'system'}
                  </span>
                </div>
                <span className="font-mono text-[10px] text-slate-500 shrink-0">
                  {new Date(log.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
