'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Box, ShieldAlert, Plus, ExternalLink } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

interface RequestRow { id: number; title: string; assetType: string; framework: string; budgetNote: string; brief: string; status: string; }

const ASSET_CATEGORIES = ['ALL', 'MLO', 'Vehicle', 'EUP', 'Prop', 'Character', 'Texture', 'Animation', 'General 3D'] as const;

export function BlenderStudioExtras() {
  const { locale, isAuthenticated, apiFetch } = useAuth();
  const isAr = locale === 'ar';

  const [selectedCat, setSelectedCat] = useState<string>('ALL');
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [disclaimer, setDisclaimer] = useState('');
  const [setupRequired, setSetupRequired] = useState(false);

  const [title, setTitle] = useState('');
  const [assetType, setAssetType] = useState('MLO');
  const [framework, setFramework] = useState('Qbox');
  const [budgetNote, setBudgetNote] = useState('');
  const [brief, setBrief] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!isAuthenticated) return;
    const res = await apiFetch('/api/studio/asset-extras');
    if (res.ok) {
      const json = (await res.json()) as {
        requests?: RequestRow[];
        escrowDisclaimer?: string;
        setupRequired?: boolean;
      };
      setRequests(json.requests || []);
      setDisclaimer(json.escrowDisclaimer || '');
      setSetupRequired(Boolean(json.setupRequired));
    }
  }, [apiFetch, isAuthenticated]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadData]);

  const filteredRequests = requests.filter((r) => selectedCat === 'ALL' || r.assetType === selectedCat);

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = await apiFetch('/api/studio/asset-extras', {
      method: 'POST',
      body: JSON.stringify({ action: 'create_request', title, assetType, framework, budgetNote, brief }),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setFeedback(json.error || 'Failed to submit asset request.');
      return;
    }
    setTitle('');
    setBudgetNote('');
    setBrief('');
    setFeedback(isAr ? 'تم نشر طلب الأصل 3D بنجاح.' : 'Server asset request posted.');
    await loadData();
  };

  return (
    <section dir={isAr ? 'rtl' : 'ltr'} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-sm font-bold flex items-center gap-2">
            <Box className="w-4 h-4 text-indigo-500" />
            <span>{isAr ? 'SIDEQUEST Blender 3D Asset Studio — مكتبة الأصول وطلبات السيرفرات' : 'Blender 3D Asset Studio — Categories & Server Asset Requests'}</span>
          </h3>
          <p className="text-slate-500 mt-0.5">
            {isAr
              ? 'فحص QA الصادق: PASS / FAIL / WARNING / BLOCKED / NOT TESTED — الحصة المشتركة ضمن خطة Developer ($19/شهر) بدون اختراع خطوات FiveM غير موثقة.'
              : 'Honest Static QA states: PASS / FAIL / WARNING / BLOCKED / NOT TESTED. Shares the $19/mo Developer workspace quota.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/integrations" className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800">
            <ExternalLink className="w-3 h-3" /> Integrations
          </Link>
          <Link href="/developer-products" className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800">
            <ExternalLink className="w-3 h-3" /> Dev Bundles
          </Link>
        </div>
      </div>

      {/* Filterable Asset Categories */}
      <div className="flex flex-wrap gap-1.5">
        {ASSET_CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setSelectedCat(cat)}
            className={`px-2.5 py-1 rounded-lg font-mono text-[11px] border ${selectedCat === cat ? 'border-indigo-500 bg-indigo-600 text-white' : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
          >
            {cat}
          </button>
        ))}
      </div>

      <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 flex items-center gap-2 text-amber-800 dark:text-amber-200">
        <ShieldAlert className="w-4 h-4 shrink-0" />
        <span>
          {disclaimer || (isAr ? 'لا توفر SIDEQUEST خدمة ضمان مالي (Escrow) لطلبات الأصول — يتم الاتفاق مباشرة بين السيرفر والمصمم.' : 'SIDEQUEST does NOT hold escrow funds for Server Asset Requests. Coordinate agreements directly.')}
        </span>
      </div>

      {setupRequired && (
        <p className="text-[11px] font-mono text-amber-600 dark:text-amber-300">
          Run <code>supabase/migrations/0017_connect_growth_studio.sql</code> to persist Server Asset Requests.
        </p>
      )}

      <form onSubmit={handleSubmitRequest} className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
        <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Request title (e.g. Custom Pillbox Clinic MLO)" className="md:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2" />
        <select value={assetType} onChange={(e) => setAssetType(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] px-2.5 py-2">
          {ASSET_CATEGORIES.filter((c) => c !== 'ALL').map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={framework} onChange={(e) => setFramework(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] px-2.5 py-2">
          <option value="Qbox">Qbox</option>
          <option value="QBCore">QBCore</option>
          <option value="ESX">ESX</option>
          <option value="Standalone">Standalone</option>
        </select>
        <input value={budgetNote} onChange={(e) => setBudgetNote(e.target.value)} placeholder="Budget note (no escrow)" className="rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2" />
        <input required value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="Asset brief, LOD/collision targets, deadline..." className="md:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2" />
        <button type="submit" className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold px-3 py-2">
          <Plus className="w-3.5 h-3.5" />
          <span>{isAr ? 'نشر الطلب' : 'Post Request'}</span>
        </button>
      </form>
      {feedback && <p className="text-emerald-600 dark:text-emerald-400 font-medium">{feedback}</p>}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {filteredRequests.length === 0 ? (
          <p className="text-slate-500 col-span-full">{isAr ? 'لا توجد طلبات أصول ضمن هذا التصنيف حالياً.' : 'No open asset requests in this category yet.'}</p>
        ) : (
          filteredRequests.map((r) => (
            <div key={r.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{r.title}</span>
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-500">{r.assetType}</span>
              </div>
              <p className="text-slate-500 line-clamp-2">{r.brief}</p>
              <p className="font-mono text-[10px] text-slate-400">{r.framework}{r.budgetNote ? ` · ${r.budgetNote}` : ''} · {r.status}</p>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
