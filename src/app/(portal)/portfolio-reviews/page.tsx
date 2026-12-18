'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type { CanonicalHouseholdSummary } from '@/lib/canonicalPortfolio';
import CallListsPoc from './CallListsPoc';

const fmtMoney = (n: number | null | undefined) =>
  n == null || !isFinite(Number(n)) ? '—' : '$' + Math.round(Number(n)).toLocaleString('en-AU');

const BUCKET_META: Record<string, { label: string; cls: string }> = {
  upcoming: { label: 'Booked (Upcoming)', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  sat_6m: { label: 'Sat <6m', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  due_6_12m: { label: 'Due 6–12m', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  overdue_12m: { label: 'Overdue >12m', cls: 'bg-red-50 text-red-800 border-red-200' },
  rebook: { label: 'No-Show / Rebook', cls: 'bg-orange-50 text-orange-800 border-orange-200' },
  never: { label: 'Never Reviewed', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
};

function InfoTip({ text }: { text: string }) {
  return (
    <span
      className="relative group inline-flex items-center ml-1 align-middle"
      onClick={(e) => e.stopPropagation()}
    >
      <span
        tabIndex={0}
        className="w-3.5 h-3.5 rounded-full border border-slate-300 text-slate-500 text-[9px] font-bold inline-flex items-center justify-center cursor-help hover:bg-slate-900 hover:text-white hover:border-slate-900 transition"
        aria-label={text}
      >
        i
      </span>
      <span className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150 absolute left-1/2 -translate-x-1/2 top-full mt-1.5 z-40 w-60 p-2.5 rounded-lg bg-[#1A1A1A] text-white text-[11px] font-normal leading-snug shadow-xl text-left">
        {text}
      </span>
    </span>
  );
}

export default function PortfolioReviewsPage() {
  const [tab, setTab] = useState<'directory' | 'calls' | 'history'>('directory');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [households, setHouseholds] = useState<CanonicalHouseholdSummary[]>([]);
  const [consultants, setConsultants] = useState<string[]>([]);
  const [kpis, setKpis] = useState<any>(null);

  // Filters
  const [q, setQ] = useState('');
  const [conFilter, setConFilter] = useState('');
  const [bucketFilter, setBucketFilter] = useState('');
  const [healthFilter, setHealthFilter] = useState('');
  const [sortBy, setSortBy] = useState<'deals' | 'health' | 'cost' | 'name' | 'owner' | 'cadence'>('deals');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const handleHeaderSort = (col: 'deals' | 'cost' | 'name' | 'owner' | 'cadence') => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir(col === 'name' || col === 'owner' ? 'asc' : 'desc');
    }
  };
  const [limit, setLimit] = useState(60);

  // Expanded household detail cache
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Inline edit state
  const [editorEmail, setEditorEmail] = useState('john.t@buyersclub.com.au');
  const [ownerInput, setOwnerInput] = useState('');
  const [editingDealId, setEditingDealId] = useState<string | null>(null);
  const [dealForm, setDealForm] = useState<any>({});
  const [soldDealId, setSoldDealId] = useState<string | null>(null);
  const [soldForm, setSoldForm] = useState({ sold_date: '', sold_price: '', sold_notes: '' });
  const [relForm, setRelForm] = useState({ related_name: '', relationship_type: 'Joint Investment', ownership_pct: '', notes: '' });
  const [toast, setToast] = useState<string | null>(null);

  // Edit History state
  const [histTool, setHistTool] = useState('ALL');
  const [histTools, setHistTools] = useState<string[]>(['canonical-portfolio-reviews']);
  const [histRows, setHistRows] = useState<any[]>([]);
  const [histQ, setHistQ] = useState('');
  const [histLoading, setHistLoading] = useState(false);

  const [mode, setMode] = useState<'directory' | 'cadence'>('directory');
  const [kpiOpen, setKpiOpen] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem('property-review-user-email');
      if (saved && saved.includes('@')) setEditorEmail(saved);
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('mode') === 'cadence') {
        setMode('cadence');
        setBucketFilter('overdue_12m');
      }
    } catch {}
    loadHouseholds();
  }, []);

  async function loadHouseholds() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/canonical-portfolio/households', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load');
      setHouseholds(data.households || []);
      setConsultants(data.consultants || []);
      setKpis(data.kpis || null);
    } catch (e: any) {
      setError(e?.message || 'Error loading households');
    } finally {
      setLoading(false);
    }
  }

  async function loadDetail(hhId: string) {
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/canonical-portfolio/households/${encodeURIComponent(hhId)}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load detail');
      setDetail(data);
      setOwnerInput(data.household?.consultant_name || '');
    } catch (e: any) {
      showToast('Error: ' + (e?.message || 'failed'));
    } finally {
      setDetailLoading(false);
    }
  }

  async function loadHistory(tool = histTool, search = histQ) {
    setHistLoading(true);
    try {
      const res = await fetch(`/api/canonical-portfolio/history?tool=${encodeURIComponent(tool)}&q=${encodeURIComponent(search)}`, { cache: 'no-store' });
      const data = await res.json();
      if (res.ok) {
        setHistTools(data.tools?.length ? data.tools : ['canonical-portfolio-reviews']);
        setHistRows(data.rows || []);
      }
    } finally {
      setHistLoading(false);
    }
  }

  useEffect(() => {
    if (tab === 'history') loadHistory(histTool, histQ);
  }, [tab, histTool]);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  }

  function toggleExpand(hhId: string) {
    if (expandedId === hhId) {
      setExpandedId(null);
      setDetail(null);
      return;
    }
    setExpandedId(hhId);
    setEditingDealId(null);
    setSoldDealId(null);
    loadDetail(hhId);
  }

  async function saveOwner(hhId: string, forceApprove = false, claimId?: number, overrideOwner?: string) {
    const targetOwner = overrideOwner !== undefined ? overrideOwner : ownerInput;
    const res = await fetch(`/api/canonical-portfolio/households/${encodeURIComponent(hhId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'set_owner',
        consultant_name: targetOwner,
        force_approve: forceApprove,
        claim_id: claimId,
        editor_email: editorEmail,
        editor_name: editorEmail.split('@')[0],
      }),
    });
    const data = await res.json();
    if (!res.ok) return showToast('Failed: ' + (data.error || 'error'));
    showToast(data.queued ? 'Owner conflict claim queued for approval.' : 'Consultant owner saved to Source of Truth.');
    await Promise.all([loadDetail(hhId), loadHouseholds()]);
  }

  async function saveDealMetrics(dealId: string, hhId: string) {
    const res = await fetch(`/api/canonical-portfolio/deals/${encodeURIComponent(dealId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'save_metrics',
        ...dealForm,
        editor_email: editorEmail,
        editor_name: editorEmail.split('@')[0],
      }),
    });
    const data = await res.json();
    if (!res.ok) return showToast('Failed: ' + (data.error || 'error'));
    setEditingDealId(null);
    showToast('Valuation / Rent / Loan saved to Source of Truth.');
    await Promise.all([loadDetail(hhId), loadHouseholds()]);
  }

  async function toggleSold(dealId: string, hhId: string, isSold: boolean) {
    const res = await fetch(`/api/canonical-portfolio/deals/${encodeURIComponent(dealId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'set_sold',
        is_sold: isSold,
        ...soldForm,
        editor_email: editorEmail,
        editor_name: editorEmail.split('@')[0],
      }),
    });
    if (!res.ok) return showToast('Failed to update SOLD status');
    setSoldDealId(null);
    setSoldForm({ sold_date: '', sold_price: '', sold_notes: '' });
    showToast(isSold ? 'Property marked SOLD (removed from active totals).' : 'Reverted to Still Owned.');
    await Promise.all([loadDetail(hhId), loadHouseholds()]);
  }

  async function addRelationship(hhId: string) {
    if (!relForm.related_name.trim()) return;
    const res = await fetch(`/api/canonical-portfolio/households/${encodeURIComponent(hhId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'add_relationship',
        ...relForm,
        editor_email: editorEmail,
        editor_name: editorEmail.split('@')[0],
      }),
    });
    if (!res.ok) return showToast('Failed to add relationship');
    setRelForm({ related_name: '', relationship_type: 'Joint Investment', ownership_pct: '', notes: '' });
    showToast('Relationship linked in Source of Truth.');
    await loadDetail(hhId);
  }

  async function undoEdit(logId: number) {
    const res = await fetch('/api/canonical-portfolio/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ log_id: logId, editor_email: editorEmail, editor_name: editorEmail.split('@')[0] }),
    });
    const data = await res.json();
    if (!res.ok) return showToast('Undo failed: ' + (data.error || 'error'));
    showToast(`Undid edit #${logId}.`);
    await Promise.all([loadHistory(histTool, histQ), loadHouseholds()]);
  }

  const filtered = useMemo(() => {
    const ql = q.trim().toLowerCase();
    let list = households.filter((h) => {
      if (ql) {
        const hay = `${h.display_name} ${h.household_id} ${h.consultant_name || ''} ${h.search_tags} ${(h.linked_emails || []).join(' ')}`.toLowerCase();
        if (!hay.includes(ql)) return false;
      }
      if (conFilter === '__UNASSIGNED__' && h.consultant_name) return false;
      if (conFilter === '__CONFLICT__' && !h.health_flags.includes('Owner Conflict')) return false;
      if (conFilter && !conFilter.startsWith('__') && h.consultant_name !== conFilter) return false;
      if (bucketFilter && h.review_bucket !== bucketFilter) return false;
      if (healthFilter && !h.health_flags.includes(healthFilter)) return false;
      return true;
    });

    const CADENCE_RANK: Record<string, number> = {
      overdue_12m: 6,
      due_6_12m: 5,
      never: 4,
      booked_noshow: 3,
      sat_0_6m: 2,
    };
    const mult = sortDir === 'asc' ? 1 : -1;
    list = [...list].sort((a, b) => {
      if (sortBy === 'health') return (a.health_score - b.health_score) * mult || b.active_deals - a.active_deals;
      if (sortBy === 'cost') return (a.active_purchase_cost - b.active_purchase_cost) * mult;
      if (sortBy === 'name') return a.display_name.localeCompare(b.display_name) * mult;
      if (sortBy === 'owner') return (a.consultant_name || 'zzz').localeCompare(b.consultant_name || 'zzz') * mult || a.display_name.localeCompare(b.display_name);
      if (sortBy === 'cadence') {
        const ra = CADENCE_RANK[a.review_bucket] || 0;
        const rb = CADENCE_RANK[b.review_bucket] || 0;
        return (ra - rb) * mult || (a.last_meeting_at || '').localeCompare(b.last_meeting_at || '') * mult;
      }
      return (a.active_deals - b.active_deals) * mult || (a.active_purchase_cost - b.active_purchase_cost) * mult;
    });
    return list;
  }, [households, q, conFilter, bucketFilter, healthFilter, sortBy, sortDir]);

  const liveKpis = useMemo(() => {
    let activeDeals = 0;
    let totalPurchased = 0;
    let valuedCount = 0;
    let valuedPurchaseCost = 0;
    let totalValuation = 0;
    let y2026 = 0;
    let ownerConflicts = 0;
    let unassigned = 0;
    let pendingClaims = 0;
    const buckets: Record<string, number> = { sat_6m: 0, due_6_12m: 0, overdue_12m: 0, rebook: 0, never: 0 };

    for (const h of filtered) {
      activeDeals += h.active_deals || 0;
      totalPurchased += h.active_purchase_cost || 0;
      valuedCount += h.valued_count || 0;
      valuedPurchaseCost += h.valued_purchase_cost || 0;
      totalValuation += h.total_valuation || 0;
      y2026 += h.y2026_unconditionals || 0;
      if (h.health_flags.includes('Owner Conflict')) ownerConflicts++;
      if (!h.consultant_name) unassigned++;
      pendingClaims += h.pending_claim_count || 0;
      if (buckets[h.review_bucket] !== undefined) buckets[h.review_bucket]++;
    }

    const growth$ = totalValuation - valuedPurchaseCost;
    const growthPct = valuedPurchaseCost > 0 ? (growth$ / valuedPurchaseCost) * 100 : null;
    const scopeLabel =
      conFilter === '__CONFLICT__'
        ? 'Owner Conflicts'
        : conFilter === '__UNASSIGNED__'
          ? 'Unassigned'
          : conFilter
            ? conFilter
            : q || bucketFilter || healthFilter
              ? 'Filtered View'
              : 'All Buyers Club';

    return {
      totalHouseholds: filtered.length,
      activeDeals,
      totalPurchased,
      valuedCount,
      valuedPurchaseCost,
      totalValuation,
      growth$,
      growthPct,
      y2026,
      ownerConflicts,
      unassigned,
      pendingClaims,
      buckets,
      scopeLabel,
    };
  }, [filtered, conFilter, q, bucketFilter, healthFilter]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Header */}
      <div className="bg-[#1A1A1A] text-white px-6 py-4 border-b border-neutral-800">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/team/sales/portfolio-reviews"
              className="px-3 py-1.5 rounded-full text-xs font-semibold border border-neutral-600 text-neutral-200 hover:bg-neutral-800 whitespace-nowrap"
            >
              ← Portfolio Reviews Hub
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 text-[11px] font-bold rounded bg-[#FFD60A] text-[#1A1A1A]">SALES</span>
                <h1 className="text-xl font-bold tracking-tight">
                  {mode === 'cadence' ? 'Booking & Cadence Planner (6–12m Queue)' : 'Portfolio Reviews & Client Directory'}
                </h1>
              </div>
              <p className="text-xs text-neutral-400 mt-0.5">
                Client portfolios, valuations, and review packs · All edits logged in Edit History
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setTab('directory')}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
                tab === 'directory' ? 'bg-[#FFD60A] text-[#1A1A1A]' : 'bg-neutral-800 text-neutral-200 hover:bg-neutral-700'
              }`}
            >
              Client Directory ({households.length.toLocaleString()})
            </button>
            <button
              onClick={() => setTab('calls')}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
                tab === 'calls' ? 'bg-[#FFD60A] text-[#1A1A1A]' : 'bg-neutral-800 text-neutral-200 hover:bg-neutral-700'
              }`}
            >
              Call Lists (POC)
            </button>
            <button
              onClick={() => setTab('history')}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
                tab === 'history' ? 'bg-[#FFD60A] text-[#1A1A1A]' : 'bg-neutral-800 text-neutral-200 hover:bg-neutral-700'
              }`}
            >
              Edit History
            </button>
          </div>
        </div>
      </div>

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 bg-[#1A1A1A] text-[#FFD60A] border border-[#FFD60A]/40 px-4 py-2.5 rounded-lg shadow-xl text-xs font-semibold">
          {toast}
        </div>
      )}

      <div className="max-w-7xl mx-auto px-6 py-5">
        {tab === 'directory' ? (
          <>
            {/* Dynamic Consultant-Aware KPI Strip with Info Definitions (Collapsible) */}
            {!loading && (
              <div className="mb-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div className="text-[11px] font-semibold text-slate-500 flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => setKpiOpen((o) => !o)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 text-[11px] font-semibold"
                    >
                      <span>{kpiOpen ? '▼ Hide KPIs' : '▶ Show KPIs'}</span>
                    </button>
                    <span>KPI Scope:</span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-900 text-[#FFD60A] text-[10px] font-bold">
                      {liveKpis.scopeLabel}
                    </span>
                    {!kpiOpen && (
                      <span className="text-[11px] text-slate-600 font-normal">
                        <strong>{liveKpis.totalHouseholds.toLocaleString()}</strong> HH ·{' '}
                        <strong>{fmtMoney(liveKpis.totalPurchased)}</strong> purchased ·{' '}
                        <strong className="text-amber-700">{liveKpis.ownerConflicts}</strong> conflicts ·{' '}
                        <strong className="text-red-700">{liveKpis.buckets.overdue_12m}</strong> overdue
                      </span>
                    )}
                    {(conFilter || bucketFilter || healthFilter || q) && (
                      <button
                        onClick={() => {
                          setQ('');
                          setConFilter('');
                          setBucketFilter('');
                          setHealthFilter('');
                        }}
                        className="text-[11px] text-slate-500 underline hover:text-slate-900"
                      >
                        Reset filters
                      </button>
                    )}
                  </div>
                </div>

                {kpiOpen && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {/* 1. Households */}
                  <div className="bg-white border border-slate-200 rounded-xl p-3">
                    <div className="text-[11px] text-slate-500 font-medium flex items-center">
                      Households
                      <InfoTip text="Unique client households in the current filtered view, plus their total active (non-resold) Settled and In-Flight properties." />
                    </div>
                    <div className="text-xl font-extrabold">{liveKpis.totalHouseholds.toLocaleString()}</div>
                    <div className="text-[11px] text-slate-400">{liveKpis.activeDeals.toLocaleString()} active properties</div>
                  </div>

                  {/* 2. Total Purchased Value */}
                  <div className="bg-white border border-slate-200 rounded-xl p-3">
                    <div className="text-[11px] text-slate-500 font-medium flex items-center">
                      Total Purchased Value
                      <InfoTip text="Combined purchase price of all active (non-resold) Settled and In-Flight properties in the current filtered view." />
                    </div>
                    <div className="text-xl font-extrabold text-slate-900">{fmtMoney(liveKpis.totalPurchased)}</div>
                    <div className="text-[11px] text-slate-400">Across {liveKpis.activeDeals.toLocaleString()} active props</div>
                  </div>

                  {/* 3. Recent Appraised Value (Like-for-Like) */}
                  <div className="bg-white border border-emerald-200 rounded-xl p-3">
                    <div className="text-[11px] text-emerald-800 font-semibold flex items-center">
                      Appraised Value (Like-for-Like)
                      <InfoTip text="Sum of latest appraisals for valued properties only, compared strictly against the purchase price of those exact same valued properties so growth % and $ are true like-for-like." />
                    </div>
                    <div className="text-xl font-extrabold text-emerald-700">
                      {liveKpis.valuedCount > 0 ? fmtMoney(liveKpis.totalValuation) : '—'}
                    </div>
                    <div className="text-[11px] text-emerald-700">
                      {liveKpis.valuedCount > 0 && liveKpis.growthPct !== null ? (
                        <>
                          <strong>
                            {liveKpis.growth$ >= 0 ? '+' : ''}
                            {fmtMoney(liveKpis.growth$)} ({liveKpis.growthPct >= 0 ? '+' : ''}
                            {liveKpis.growthPct.toFixed(1)}%)
                          </strong>{' '}
                          · {liveKpis.valuedCount}/{liveKpis.activeDeals} valued
                        </>
                      ) : (
                        <span className="text-slate-400">0/{liveKpis.activeDeals} properties valued yet</span>
                      )}
                    </div>
                  </div>

                  {/* 4. 2026 Unconditionals */}
                  <div className="bg-white border border-slate-200 rounded-xl p-3">
                    <div className="text-[11px] text-slate-500 font-medium flex items-center">
                      2026 Unconditionals
                      <InfoTip text="Pure verified 2026 unconditional deals (In Year Summary? = Yes) from the canonical deals table. Matches 2026 Year Wrapped 1-for-1 (487 company-wide)." />
                    </div>
                    <div className="text-xl font-extrabold text-emerald-700">{liveKpis.y2026}</div>
                    <div className="text-[11px] text-slate-400">Live canonical SQL truth</div>
                  </div>

                  {/* 5. Owner Conflicts */}
                  <button
                    onClick={() => setConFilter(conFilter === '__CONFLICT__' ? '' : '__CONFLICT__')}
                    className="bg-white border border-amber-200 rounded-xl p-3 text-left hover:bg-amber-50/50"
                  >
                    <div className="text-[11px] text-amber-700 font-semibold flex items-center">
                      Owner Conflicts
                      <InfoTip text="Households where GHL shows 2+ different consultant owners across Portfolio Review, Property Team, Contact, or Active Clients. Click to filter and approve the true owner." />
                    </div>
                    <div className="text-xl font-extrabold text-amber-700">{liveKpis.ownerConflicts}</div>
                    <div className="text-[11px] text-amber-600">{liveKpis.pendingClaims} pending approval claims</div>
                  </button>

                  {/* 6. No Owner */}
                  <button
                    onClick={() => setConFilter(conFilter === '__UNASSIGNED__' ? '' : '__UNASSIGNED__')}
                    className="bg-white border border-slate-200 rounded-xl p-3 text-left hover:bg-slate-50"
                  >
                    <div className="text-[11px] text-slate-500 font-medium flex items-center">
                      No Owner
                      <InfoTip text="Households with no assigned consultant owner in the canonical database. Click to filter and claim your clients directly." />
                    </div>
                    <div className="text-xl font-extrabold">{liveKpis.unassigned}</div>
                    <div className="text-[11px] text-slate-400">Click to filter &amp; claim</div>
                  </button>

                  {/* 7. Review Overdue (>12m) */}
                  <button
                    onClick={() => setBucketFilter(bucketFilter === 'overdue_12m' ? '' : 'overdue_12m')}
                    className="bg-white border border-red-200 rounded-xl p-3 text-left hover:bg-red-50/40"
                  >
                    <div className="text-[11px] text-red-700 font-semibold flex items-center">
                      Review Overdue (&gt;12m)
                      <InfoTip text="Households whose last sat Portfolio Review was more than 12 months ago, plus the count who booked a review but no-showed/cancelled and need rebooking." />
                    </div>
                    <div className="text-xl font-extrabold text-red-700">{liveKpis.buckets.overdue_12m}</div>
                    <div className="text-[11px] text-red-500">+{liveKpis.buckets.rebook} no-show rebook</div>
                  </button>

                  {/* 8. Never Reviewed */}
                  <button
                    onClick={() => setBucketFilter(bucketFilter === 'never' ? '' : 'never')}
                    className="bg-white border border-slate-200 rounded-xl p-3 text-left hover:bg-slate-50"
                  >
                    <div className="text-[11px] text-slate-500 font-medium flex items-center">
                      Never Reviewed
                      <InfoTip text="Households with zero matched Portfolio Review calendar meetings on record. The green sub-figure shows households sat within the last 6 months." />
                    </div>
                    <div className="text-xl font-extrabold">{liveKpis.buckets.never}</div>
                    <div className="text-[11px] text-emerald-700">{liveKpis.buckets.sat_6m} sat &lt;6m · {liveKpis.buckets.due_6_12m} due 6–12m</div>
                  </button>
                </div>
                )}
              </div>
            )}

            {/* Filters */}
            <div className="bg-white border border-slate-200 rounded-xl p-3 mb-4 flex flex-wrap gap-2.5 items-center">
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search client, email, entity, raw GHL opportunity name, or address…"
                className="flex-1 min-w-[240px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
              />
              <select
                value={conFilter}
                onChange={(e) => setConFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All Consultants</option>
                <option value="__CONFLICT__">⚠ Owner Conflicts Only</option>
                <option value="__UNASSIGNED__">Unassigned (No Owner)</option>
                {consultants.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <select
                value={bucketFilter}
                onChange={(e) => setBucketFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All Review Cadence</option>
                <option value="upcoming">Booked (Upcoming)</option>
                <option value="never">Never Reviewed</option>
                <option value="overdue_12m">Overdue (&gt;12 months)</option>
                <option value="rebook">No-Show / Rebook</option>
                <option value="due_6_12m">Coming Due (6–12m)</option>
                <option value="sat_6m">Sat &lt;6 months</option>
              </select>
              <select
                value={healthFilter}
                onChange={(e) => setHealthFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All Data Health</option>
                <option value="Priority Booking">★ Priority Review Booking</option>
                <option value="Owner Conflict">Owner Conflict</option>
                <option value="No Owner">No Owner</option>
                <option value="Unknown Entity">Unknown Entity</option>
                <option value="Missing Valuation">Missing Valuation</option>
                <option value="No Rent">No Rent</option>
                <option value="Review Overdue">Review Overdue</option>
              </select>
              <select
                value={sortBy}
                onChange={(e) => {
                  const v = e.target.value as any;
                  setSortBy(v);
                  setSortDir(v === 'name' || v === 'owner' || v === 'health' ? 'asc' : 'desc');
                }}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="deals">Sort: Most Active Props</option>
                <option value="health">Sort: Worst Data Health</option>
                <option value="cost">Sort: Highest Cost</option>
                <option value="name">Sort: Client Name (A–Z)</option>
                <option value="owner">Sort: Consultant Owner</option>
                <option value="cadence">Sort: Review Cadence</option>
              </select>
              <span className="text-xs text-slate-500 ml-auto">
                Showing <strong>{Math.min(limit, filtered.length)}</strong> of <strong>{filtered.length}</strong>
              </span>
            </div>

            {error && <div className="bg-red-50 border border-red-200 text-red-800 rounded-lg p-3 mb-4 text-xs">{error}</div>}
            {loading ? (
              <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
                Loading client portfolios…
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
                <div className="grid grid-cols-12 gap-2 px-4 py-2.5 bg-slate-100 border-b border-slate-200 text-[11px] font-semibold text-slate-600 select-none">
                  <button type="button" onClick={() => handleHeaderSort('name')} className="col-span-3 text-left hover:text-slate-900 flex items-center gap-1">
                    Client / Household <span className="text-[10px] opacity-70">{sortBy === 'name' ? (sortDir === 'asc' ? '▲' : '▼') : '⇅'}</span>
                  </button>
                  <button type="button" onClick={() => handleHeaderSort('owner')} className="col-span-2 text-left hover:text-slate-900 flex items-center gap-1">
                    Consultant Owner <span className="text-[10px] opacity-70">{sortBy === 'owner' ? (sortDir === 'asc' ? '▲' : '▼') : '⇅'}</span>
                  </button>
                  <button type="button" onClick={() => handleHeaderSort('deals')} className="col-span-1 text-right hover:text-slate-900 flex items-center justify-end gap-1">
                    Active <span className="text-[10px] opacity-70">{sortBy === 'deals' ? (sortDir === 'asc' ? '▲' : '▼') : '⇅'}</span>
                  </button>
                  <button type="button" onClick={() => handleHeaderSort('cost')} className="col-span-2 text-right hover:text-slate-900 flex items-center justify-end gap-1">
                    Purchase / Val <span className="text-[10px] opacity-70">{sortBy === 'cost' ? (sortDir === 'asc' ? '▲' : '▼') : '⇅'}</span>
                  </button>
                  <button type="button" onClick={() => handleHeaderSort('cadence')} className="col-span-2 text-left hover:text-slate-900 flex items-center gap-1">
                    Review Cadence <span className="text-[10px] opacity-70">{sortBy === 'cadence' ? (sortDir === 'asc' ? '▲' : '▼') : '⇅'}</span>
                  </button>
                  <div className="col-span-2 text-right">Action</div>
                </div>

                {filtered.slice(0, limit).map((h) => {
                  const isOpen = expandedId === h.household_id;
                  const bm = BUCKET_META[h.review_bucket] || BUCKET_META.never;
                  return (
                    <div key={h.household_id} className="border-b border-slate-100 last:border-b-0">
                      <div
                        onClick={() => toggleExpand(h.household_id)}
                        className={`grid grid-cols-12 gap-2 px-4 py-3 items-center text-xs cursor-pointer transition ${
                          isOpen ? 'bg-amber-50/40' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="col-span-3">
                          <div className="font-bold text-slate-900 flex items-center gap-1.5">
                            <span className="text-slate-400 text-[10px]">{isOpen ? '▼' : '▶'}</span>
                            <span>{h.display_name}</span>
                          </div>
                          <div className="flex flex-wrap gap-1 mt-1">
                            <span className="text-[10px] text-slate-400">{h.household_id}</span>
                            {h.health_flags.slice(0, 2).map((fl) => (
                              <span key={fl} className="px-1.5 py-0.2 rounded text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-200">
                                {fl}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="col-span-2">
                          <div className="font-medium text-slate-800">{h.consultant_name || <span className="text-slate-400 italic">Unassigned</span>}</div>
                          <div className="text-[10px] text-slate-500">
                            {h.owner_confirmed_at ? (
                              <span className="text-emerald-700 font-semibold">✓ Confirmed</span>
                            ) : h.health_flags.includes('Owner Conflict') ? (
                              <span className="text-amber-700 font-semibold">⚠ Conflict</span>
                            ) : null}
                          </div>
                        </div>

                        <div className="col-span-1 text-right tabular-nums">
                          <div className="font-bold">{h.active_deals}</div>
                          <div className="text-[10px] text-slate-400">
                            {h.settled_deals}S · {h.inflight_deals}IF{h.resold_deals > 0 ? ` · ${h.resold_deals}R` : ''}
                          </div>
                        </div>

                        <div className="col-span-2 text-right tabular-nums">
                          <div className="font-semibold">{fmtMoney(h.active_purchase_cost)}</div>
                          <div className="text-[10px] text-emerald-700">
                            {h.valued_count > 0 ? `Val: ${fmtMoney(h.total_valuation)}` : 'No valuation yet'}
                          </div>
                        </div>

                        <div className="col-span-2">
                          <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold border ${bm.cls}`}>
                            {bm.label}
                          </span>
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            {h.review_bucket === 'upcoming' && h.last_meeting_at ? `Next mtg: ${h.last_meeting_at}` : h.last_sat_at ? `Last sat: ${h.last_sat_at}` : h.last_meeting_at ? `Last mtg: ${h.last_meeting_at}` : 'No meetings'}
                          </div>
                        </div>

                        <div className="col-span-2 text-right flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                          <button
                            onClick={async () => {
                              const nextVal = !h.priority_review_booking;
                              setHouseholds((prev) =>
                                prev.map((row) =>
                                  row.household_id === h.household_id
                                    ? {
                                        ...row,
                                        priority_review_booking: nextVal,
                                        health_flags: nextVal
                                          ? Array.from(new Set([...row.health_flags, 'Priority Booking']))
                                          : row.health_flags.filter((f) => f !== 'Priority Booking'),
                                      }
                                    : row
                                )
                              );
                              await fetch(`/api/canonical-portfolio/households/${encodeURIComponent(h.household_id)}`, {
                                method: 'PATCH',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                  action: 'toggle_priority_booking',
                                  priority_review_booking: nextVal,
                                  editor_email: editorEmail,
                                }),
                              });
                              showToast(
                                nextVal
                                  ? `★ Prioritised ${h.display_name} for Portfolio Review booking`
                                  : `Removed priority booking flag from ${h.display_name}`
                              );
                            }}
                            title={h.priority_review_booking ? 'Prioritised for Portfolio Review booking (click to clear)' : 'Prioritise Portfolio Review booking for Call Centre'}
                            className={`px-2.5 py-1.5 rounded-full text-[11px] font-bold border whitespace-nowrap transition ${
                              h.priority_review_booking
                                ? 'bg-amber-100 text-amber-950 border-amber-400 shadow-sm'
                                : 'bg-white text-slate-600 border-slate-300 hover:border-amber-400 hover:text-amber-900'
                            }`}
                          >
                            {h.priority_review_booking ? '★ Priority' : '☆ Priority'}
                          </button>
                          <Link
                            href={`/portfolio-reviews/${encodeURIComponent(h.household_id)}/pack`}
                            className="px-3 py-1.5 rounded-full text-[11px] font-bold bg-[#FFD60A] text-[#1A1A1A] hover:bg-[#F2CB00] whitespace-nowrap shadow-sm"
                          >
                            Create Pack →
                          </Link>
                        </div>
                      </div>

                      {/* Expanded Panel */}
                      {isOpen && (
                        <div className="bg-slate-50 border-t border-slate-200 px-5 py-4 space-y-4">
                          {detailLoading || !detail ? (
                            <div className="text-xs text-slate-500 py-4">Loading live household detail…</div>
                          ) : (
                            <>
                              {/* Owner & Conflict Cleanup Strip */}
                              <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
                                <div className="text-xs">
                                  <span className="font-bold text-slate-700">Client Owner:</span>{' '}
                                  <span className="font-semibold">{detail.household.consultant_name || 'Unassigned'}</span>
                                  {detail.household.consultant_conflict_detail && !detail.household.owner_confirmed_at && (
                                    <span className="ml-2 px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[11px] font-semibold">
                                      GHL Conflict: {detail.household.consultant_conflict_detail}
                                    </span>
                                  )}
                                  {detail.household.linked_emails?.length > 0 && (
                                    <div className="text-[11px] text-slate-500 mt-0.5">
                                      Emails: {detail.household.linked_emails.join(', ')}
                                    </div>
                                  )}
                                </div>
                                <div className="flex items-center gap-2">
                                  <select
                                    value={ownerInput}
                                    onChange={(e) => setOwnerInput(e.target.value)}
                                    className="px-2.5 py-1 text-xs border border-slate-300 rounded-md w-48 bg-white font-medium"
                                  >
                                    <option value="">Unassigned (No Owner)</option>
                                    {consultants.map((c) => (
                                      <option key={c} value={c}>{c}</option>
                                    ))}
                                  </select>
                                  <button
                                    onClick={() => saveOwner(h.household_id, false)}
                                    className="px-2.5 py-1 rounded-md text-xs font-semibold bg-slate-900 text-white hover:bg-slate-700"
                                  >
                                    {h.consultant_name ? 'Request / Confirm Owner' : 'Claim Owner'}
                                  </button>
                                  <button
                                    onClick={() => saveOwner(h.household_id, true)}
                                    title="Admin direct confirm (resolves conflict immediately)"
                                    className="px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-700 text-white hover:bg-emerald-600"
                                  >
                                    Approve Owner
                                  </button>
                                </div>
                              </div>

                              {/* Pending Claims */}
                              {detail.claims?.filter((c: any) => c.status === 'pending').length > 0 && (
                                <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs space-y-1.5">
                                  <div className="font-bold text-amber-900">Pending Owner Claims (Awaiting Approval)</div>
                                  {detail.claims.filter((c: any) => c.status === 'pending').map((cl: any) => (
                                    <div key={cl.id} className="flex items-center justify-between gap-2">
                                      <span>
                                        <strong>{cl.requested_by}</strong> requested <strong>{cl.requested_consultant}</strong> (was: {cl.current_consultant || 'Unassigned'})
                                      </span>
                                      <button
                                        onClick={() => saveOwner(h.household_id, true, cl.id, cl.requested_consultant)}
                                        className="px-2 py-0.5 rounded bg-emerald-700 text-white text-[11px] font-semibold"
                                      >
                                        Approve
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {/* Properties / Deals Table */}
                              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                                <div className="px-3 py-2 bg-slate-100 border-b border-slate-200 text-xs font-bold flex justify-between">
                                  <span>Properties &amp; Deals ({detail.deals.length})</span>
                                  <span className="text-[11px] font-normal text-slate-500">Click Edit to update Valuation, Rent, Loan, or SOLD?</span>
                                </div>
                                <div className="overflow-x-auto">
                                  <table className="w-full text-xs">
                                    <thead>
                                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500 text-left">
                                        <th className="p-2">Property / Raw GHL Opp</th>
                                        <th className="p-2">Status / Entity</th>
                                        <th className="p-2 text-right">Purchase</th>
                                        <th className="p-2 text-right">Valuation</th>
                                        <th className="p-2 text-right">Rent / Loan</th>
                                        <th className="p-2 text-right">Actions</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {detail.deals.map((d: any) => {
                                        const isResold = String(d.sold_or_resold || '').toLowerCase().startsWith('yes');
                                        return (
                                          <React.Fragment key={d.deal_id}>
                                            <tr className={`border-b border-slate-100 ${isResold ? 'bg-slate-50/80 text-slate-400' : ''}`}>
                                              <td className="p-2">
                                                <div className="font-semibold text-slate-900">{d.property_address || '(No address)'}</div>
                                                <div className="text-[11px] text-slate-500">
                                                  {d.raw_opportunity_name || d.client_name} · {d.unconditional_year || 'Undated'}
                                                </div>
                                              </td>
                                              <td className="p-2">
                                                <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold mr-1 ${
                                                  isResold ? 'bg-red-100 text-red-800' : d.settled_or_inflight === 'Settled' ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'
                                                }`}>
                                                  {isResold ? d.sold_or_resold : d.settled_or_inflight}
                                                </span>
                                                {d.purchased_through_bc === false && (
                                                  <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold mr-1 bg-orange-50 text-orange-800 border border-orange-200" title="Client-owned property not facilitated by Buyers Club (excluded from Year Wrapped)">
                                                    External (Non-BC)
                                                  </span>
                                                )}
                                                {d.property_use === 'PPOR' && (
                                                  <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200">
                                                    PPOR
                                                  </span>
                                                )}
                                                <div className="text-[10px] mt-0.5 flex items-center gap-1 flex-wrap">
                                                  <span className={`px-1.5 py-0.2 rounded font-semibold ${
                                                    !d.entity_type || d.entity_type === 'Unknown'
                                                      ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                                      : d.entity_type === 'SMSF'
                                                        ? 'bg-purple-100 text-purple-900'
                                                        : d.entity_type === 'Trust or Company'
                                                          ? 'bg-blue-100 text-blue-900'
                                                          : 'bg-slate-100 text-slate-700'
                                                  }`}>
                                                    {d.entity_type || 'Unknown'}
                                                  </span>
                                                  {d.entity_name && <span className="text-slate-500 truncate max-w-[180px]">{d.entity_name}</span>}
                                                </div>
                                                {d.is_shared && (
                                                  <div className="mt-1">
                                                    <span className="inline-block px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-semibold">
                                                      Joint{d.co_owner_names ? ` with ${d.co_owner_names}` : ''} · {d.ownership_pct != null ? `${d.ownership_pct}%` : 'Ownership % Unconfirmed'}
                                                    </span>
                                                  </div>
                                                )}
                                              </td>
                                              <td className="p-2 text-right tabular-nums font-medium">{fmtMoney(d.purchase_price)}</td>
                                              <td className="p-2 text-right tabular-nums">
                                                <div className="font-semibold text-emerald-700">{fmtMoney(d.value_mid)}</div>
                                                {d.val_source && <div className="text-[10px] text-slate-400">{d.val_source}</div>}
                                              </td>
                                              <td className="p-2 text-right tabular-nums">
                                                <div>{d.current_rent_pw ? `$${d.current_rent_pw}/wk` : '—'}</div>
                                                <div className="text-[10px] text-slate-400">{d.loan_balance ? `Loan ${fmtMoney(d.loan_balance)}` : 'No loan'}</div>
                                              </td>
                                              <td className="p-2 text-right whitespace-nowrap space-x-1">
                                                <button
                                                  onClick={() => {
                                                    setEditingDealId(editingDealId === d.deal_id ? null : d.deal_id);
                                                    setDealForm({
                                                      entity_type: d.entity_type || 'Unknown',
                                                      purchased_through_bc: d.purchased_through_bc !== false,
                                                      property_use: d.property_use || 'Investment',
                                                      value_mid: d.value_mid ?? '',
                                                      val_source: d.val_source || 'Consultant entered',
                                                      current_rent_pw: d.current_rent_pw ?? '',
                                                      loan_balance: d.loan_balance ?? '',
                                                      loan_type: d.loan_type || 'IO',
                                                      interest_rate: d.interest_rate ?? '6.2',
                                                      property_type: d.property_type || 'Standalone house',
                                                    });
                                                  }}
                                                  className="px-2 py-0.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-medium"
                                                >
                                                  Edit
                                                </button>
                                                <button
                                                  onClick={() => {
                                                    if (isResold) toggleSold(d.deal_id, h.household_id, false);
                                                    else setSoldDealId(soldDealId === d.deal_id ? null : d.deal_id);
                                                  }}
                                                  className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                                    isResold ? 'bg-slate-200 text-slate-700' : 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
                                                  }`}
                                                >
                                                  {isResold ? 'Unmark Sold' : 'SOLD?'}
                                                </button>
                                              </td>
                                            </tr>

                                            {editingDealId === d.deal_id && (
                                              <tr className="bg-blue-50/70">
                                                <td colSpan={6} className="p-3">
                                                  <div className="flex flex-wrap gap-2 items-end">
                                                    <div>
                                                      <label className="block text-[10px] font-semibold text-slate-600">Purchasing Type</label>
                                                      <select
                                                        value={dealForm.entity_type || 'Unknown'}
                                                        onChange={(e) => setDealForm({ ...dealForm, entity_type: e.target.value })}
                                                        className="w-36 px-2 py-1 text-xs border rounded bg-white font-semibold"
                                                      >
                                                        <option value="Unknown">Unknown (Needs Review)</option>
                                                        <option value="Personal">Personal</option>
                                                        <option value="Trust or Company">Trust or Company</option>
                                                        <option value="SMSF">SMSF</option>
                                                      </select>
                                                    </div>
                                                    <div>
                                                      <label className="block text-[10px] font-semibold text-slate-600">Facilitated by BC?</label>
                                                      <select
                                                        value={dealForm.purchased_through_bc === false ? 'false' : 'true'}
                                                        onChange={(e) => setDealForm({ ...dealForm, purchased_through_bc: e.target.value === 'true' })}
                                                        className="w-36 px-2 py-1 text-xs border rounded bg-white font-semibold"
                                                      >
                                                        <option value="true">Yes — BC Deal</option>
                                                        <option value="false">No — External</option>
                                                      </select>
                                                    </div>
                                                    <div>
                                                      <label className="block text-[10px] font-semibold text-slate-600">Use</label>
                                                      <select
                                                        value={dealForm.property_use || 'Investment'}
                                                        onChange={(e) => setDealForm({ ...dealForm, property_use: e.target.value })}
                                                        className="w-28 px-2 py-1 text-xs border rounded bg-white"
                                                      >
                                                        <option value="Investment">Investment</option>
                                                        <option value="PPOR">PPOR</option>
                                                      </select>
                                                    </div>
                                                    <div>
                                                      <label className="block text-[10px] font-semibold text-slate-600">Current Value ($)</label>
                                                      <input type="number" value={dealForm.value_mid} onChange={(e) => setDealForm({ ...dealForm, value_mid: e.target.value })} className="w-28 px-2 py-1 text-xs border rounded bg-white" />
                                                    </div>
                                                    <div>
                                                      <label className="block text-[10px] font-semibold text-slate-600">Val Source</label>
                                                      <input value={dealForm.val_source} onChange={(e) => setDealForm({ ...dealForm, val_source: e.target.value })} className="w-36 px-2 py-1 text-xs border rounded bg-white" />
                                                    </div>
                                                    <div>
                                                      <label className="block text-[10px] font-semibold text-slate-600">Rent ($/wk)</label>
                                                      <input type="number" value={dealForm.current_rent_pw} onChange={(e) => setDealForm({ ...dealForm, current_rent_pw: e.target.value })} className="w-24 px-2 py-1 text-xs border rounded bg-white" />
                                                    </div>
                                                    <div>
                                                      <label className="block text-[10px] font-semibold text-slate-600">Loan Balance ($)</label>
                                                      <input type="number" value={dealForm.loan_balance} onChange={(e) => setDealForm({ ...dealForm, loan_balance: e.target.value })} className="w-28 px-2 py-1 text-xs border rounded bg-white" />
                                                    </div>
                                                    <div>
                                                      <label className="block text-[10px] font-semibold text-slate-600">Rate (%)</label>
                                                      <input type="number" step="0.05" value={dealForm.interest_rate} onChange={(e) => setDealForm({ ...dealForm, interest_rate: e.target.value })} className="w-20 px-2 py-1 text-xs border rounded bg-white" />
                                                    </div>
                                                    <button onClick={() => saveDealMetrics(d.deal_id, h.household_id)} className="px-3 py-1 rounded bg-slate-900 text-white text-xs font-semibold">Save</button>
                                                    <button onClick={() => setEditingDealId(null)} className="px-2 py-1 text-xs text-slate-600">Cancel</button>
                                                  </div>
                                                </td>
                                              </tr>
                                            )}

                                            {soldDealId === d.deal_id && (
                                              <tr className="bg-red-50/70">
                                                <td colSpan={6} className="p-3">
                                                  <div className="flex flex-wrap gap-2 items-end">
                                                    <div>
                                                      <label className="block text-[10px] font-semibold text-red-800">Month/Year Sold (optional)</label>
                                                      <input placeholder="e.g. 2026-08" value={soldForm.sold_date} onChange={(e) => setSoldForm({ ...soldForm, sold_date: e.target.value })} className="w-28 px-2 py-1 text-xs border rounded bg-white" />
                                                    </div>
                                                    <div>
                                                      <label className="block text-[10px] font-semibold text-red-800">Sale Price ($, optional)</label>
                                                      <input type="number" value={soldForm.sold_price} onChange={(e) => setSoldForm({ ...soldForm, sold_price: e.target.value })} className="w-28 px-2 py-1 text-xs border rounded bg-white" />
                                                    </div>
                                                    <div className="flex-1 min-w-[160px]">
                                                      <label className="block text-[10px] font-semibold text-red-800">Notes</label>
                                                      <input placeholder="Reason / resold to…" value={soldForm.sold_notes} onChange={(e) => setSoldForm({ ...soldForm, sold_notes: e.target.value })} className="w-full px-2 py-1 text-xs border rounded bg-white" />
                                                    </div>
                                                    <button onClick={() => toggleSold(d.deal_id, h.household_id, true)} className="px-3 py-1 rounded bg-red-700 text-white text-xs font-semibold">Confirm SOLD</button>
                                                    <button onClick={() => setSoldDealId(null)} className="px-2 py-1 text-xs text-slate-600">Cancel</button>
                                                  </div>
                                                </td>
                                              </tr>
                                            )}
                                          </React.Fragment>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              </div>

                              {/* Bottom row: Relationships + Live Meetings + Frozen Packs */}
                              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                <div className="bg-white border border-slate-200 rounded-lg p-3">
                                  <div className="text-xs font-bold mb-2">Related Clients ({detail.relationships.length})</div>
                                  {detail.relationships.map((r: any) => (
                                    <div key={r.id} className="text-xs py-1.5 border-b border-slate-100">
                                      <div className="flex items-center justify-between gap-2">
                                        {r.related_household_id ? (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setQ(r.related_household_id);
                                              toggleExpand(r.related_household_id);
                                            }}
                                            className="font-semibold text-blue-700 hover:underline text-left"
                                            title={`Jump to ${r.related_household_id}`}
                                          >
                                            {r.related_name} →
                                          </button>
                                        ) : (
                                          <span className="font-medium">{r.related_name}</span>
                                        )}
                                        <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 text-[10px] font-semibold shrink-0">{r.relationship_type}</span>
                                      </div>
                                      {(r.notes || r.include_in_rollup === false) && (
                                        <div className="text-[10px] text-slate-500 mt-0.5">
                                          {r.include_in_rollup === false && <span className="font-semibold text-amber-700 mr-1">$0 in portfolio total ·</span>}
                                          {r.notes}
                                        </div>
                                      )}
                                    </div>
                                  ))}
                                  <div className="flex gap-1 mt-2">
                                    <input
                                      placeholder="Co-buyer / related name"
                                      value={relForm.related_name}
                                      onChange={(e) => setRelForm({ ...relForm, related_name: e.target.value })}
                                      className="flex-1 px-2 py-1 text-[11px] border rounded"
                                    />
                                    <select
                                      value={relForm.relationship_type}
                                      onChange={(e) => setRelForm({ ...relForm, relationship_type: e.target.value })}
                                      className="px-1.5 py-1 text-[11px] border rounded bg-white"
                                    >
                                      <option>Joint Investment</option>
                                      <option>Indirect / POC</option>
                                      <option>Direct</option>
                                    </select>
                                    <button onClick={() => addRelationship(h.household_id)} className="px-2 py-1 rounded bg-slate-900 text-white text-[11px]">Add</button>
                                  </div>
                                </div>

                                <div className="bg-white border border-slate-200 rounded-lg p-3">
                                  <div className="text-xs font-bold mb-2">Portfolio Review Meetings ({detail.meetings.length})</div>
                                  {detail.meetings.length === 0 ? (
                                    <div className="text-[11px] text-slate-400">No Portfolio Review calendar meetings matched yet.</div>
                                  ) : (
                                    detail.meetings.slice(0, 5).map((m: any) => (
                                      <div key={m.appointment_id} className="text-[11px] flex justify-between py-1 border-b border-slate-100">
                                        <span>{String(m.start_at).slice(0, 10)}</span>
                                        <span className="font-semibold">{m.effective_outcome}</span>
                                      </div>
                                    ))
                                  )}
                                </div>

                                <div className="bg-white border border-slate-200 rounded-lg p-3">
                                  <div className="text-xs font-bold mb-2">Frozen PDF Packs ({detail.packs.length})</div>
                                  {detail.packs.length === 0 ? (
                                    <div className="text-[11px] text-slate-400">No packs generated yet — click Create Pack above.</div>
                                  ) : (
                                    detail.packs.slice(0, 5).map((p: any) => (
                                      <div key={p.pack_id} className="text-[11px] py-1 border-b border-slate-100">
                                        <div className="font-semibold">{p.pack_title}</div>
                                        <div className="text-[10px] text-slate-400">{String(p.created_at).slice(0, 10)} · {p.created_by}</div>
                                      </div>
                                    ))
                                  )}
                                </div>
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {filtered.length > limit && (
                  <div className="p-3 text-center bg-slate-50 border-t border-slate-200">
                    <button
                      onClick={() => setLimit((l) => l + 100)}
                      className="px-4 py-1.5 rounded-full text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-100"
                    >
                      Load more ({filtered.length - limit} remaining)
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        ) : tab === 'calls' ? (
          <CallListsPoc
            households={households}
            consultants={consultants}
            editorEmail={editorEmail}
            onJumpToHousehold={(hhId) => {
              setTab('directory');
              setQ(hhId);
              setConFilter('');
              setBucketFilter('');
              setHealthFilter('');
              toggleExpand(hhId);
            }}
            onToast={showToast}
          />
        ) : (
          /* Edit History Tab */
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-sm font-bold">Baseline Edit History</h2>
                <p className="text-xs text-slate-500">Reads from shared <code>app_edit_log</code> — filter by tool to review edits across any baseline tool.</p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={histTool}
                  onChange={(e) => setHistTool(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-medium"
                >
                  <option value="ALL">All Tools</option>
                  {histTools.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
                <input
                  value={histQ}
                  onChange={(e) => setHistQ(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && loadHistory(histTool, histQ)}
                  placeholder="Filter by client, field, or user…"
                  className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg w-56"
                />
                <button
                  onClick={() => loadHistory(histTool, histQ)}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                >
                  Refresh
                </button>
              </div>
            </div>

            {histLoading ? (
              <div className="py-8 text-center text-xs text-slate-500">Loading edit history…</div>
            ) : histRows.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">No edits logged for this tool yet.</div>
            ) : (
              <div className="w-full">
                <table className="w-full table-fixed text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500 text-left">
                      <th className="p-2 w-[20%]">When (Sydney) &amp; Who</th>
                      <th className="p-2 w-[25%]">Record / Field</th>
                      <th className="p-2 w-[55%]">Before → After &amp; Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {histRows.map((r: any) => {
                      const sydneyTime = r.edited_at
                        ? new Date(r.edited_at).toLocaleString('en-AU', {
                            timeZone: 'Australia/Sydney',
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: true,
                          })
                        : '—';
                      const isGrp = typeof r.entity_id === 'string' && r.entity_id.startsWith('GRP-');
                      return (
                      <tr key={r.id} className="border-b border-slate-100 align-top">
                        <td className="p-2 break-words">
                          <div className="text-slate-700 font-medium">{sydneyTime} <span className="text-[10px] text-slate-400">SYD</span></div>
                          <div className="text-[11px] text-slate-600 mt-0.5">{r.edited_by_name || r.edited_by_email}</div>
                          <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-slate-100 text-[10px] text-slate-500">{r.tool_name}</span>
                        </td>
                        <td className="p-2 break-words">
                          <div className="font-medium text-slate-900">{r.entity_label || r.entity_id}</div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                            {r.entity_id && (
                              isGrp ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTab('directory');
                                    setQ(r.entity_id);
                                    setExpandedId(r.entity_id);
                                    loadDetail(r.entity_id);
                                  }}
                                  className="font-mono text-[10px] text-blue-700 hover:underline"
                                  title={`Open ${r.entity_id} in Client Directory`}
                                >
                                  {r.entity_id} →
                                </button>
                              ) : (
                                <span className="font-mono text-[10px] text-slate-500">{r.entity_id}</span>
                              )
                            )}
                            <span className="font-mono text-[10px] px-1 py-0.5 rounded bg-slate-100 text-slate-600">{r.field_name}</span>
                          </div>
                        </td>
                        <td className="p-2 text-[11px] break-words">
                          <div className="break-all">
                            <span className="text-slate-400 line-through mr-1">{JSON.stringify(r.old_value)}</span>
                            → <span className="font-semibold text-slate-900">{JSON.stringify(r.new_value)}</span>
                          </div>
                          {r.reason && (
                            <div className="text-[10px] text-slate-500 mt-1">{r.reason}</div>
                          )}
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
