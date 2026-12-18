'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type { CanonicalHouseholdSummary } from '@/lib/canonicalPortfolio';

const fmt$ = (n: number) => '$' + Math.round(n || 0).toLocaleString('en-AU');
const fmtM = (n: number) =>
  Math.abs(n) >= 1_000_000 ? '$' + (n / 1_000_000).toFixed(2) + 'M' : '$' + Math.round(n / 1_000) + 'k';

const BUCKET_META: Record<string, { label: string; cls: string }> = {
  sat_6m: { label: 'Sat <6m', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  due_6_12m: { label: 'Due 6–12m', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  overdue_12m: { label: 'Overdue >12m', cls: 'bg-red-50 text-red-800 border-red-200' },
  rebook: { label: 'No-Show / Rebook', cls: 'bg-orange-50 text-orange-800 border-orange-200' },
  never: { label: 'Never Reviewed', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
};

function estEquityGrowth(h: CanonicalHouseholdSummary, annualGrowthPct: number): { growth: number; isEstimated: boolean; yearsHeld: number } {
  const curYr = new Date().getFullYear();
  const yrs = h.earliest_purchase_year ? Math.max(0, curYr - h.earliest_purchase_year) : 1;
  // Use actual appraised growth for valued properties + compound assumed growth for unvalued active properties
  const actualGrowth = h.valued_count > 0 ? h.total_valuation - h.valued_purchase_cost : 0;
  const unvaluedCost = Math.max(0, h.active_purchase_cost - h.valued_purchase_cost);
  const g = annualGrowthPct / 100;
  const estUnvalued = unvaluedCost > 0 ? unvaluedCost * (Math.pow(1 + g, Math.min(yrs, 8)) - 1) : 0;
  return {
    growth: actualGrowth + estUnvalued,
    isEstimated: unvaluedCost > 0,
    yearsHeld: yrs,
  };
}

function outcomeStyle(raw: string): { dot: string; pill: string; bucket: 'sat' | 'noshow' | 'cancel' | 'invalid' | 'booked' } {
  const s = String(raw || '').toLowerCase();
  if (s.startsWith('showed') || s.includes('sat') && !s.includes('not sat')) {
    return { dot: 'bg-emerald-500', pill: 'bg-emerald-50 text-emerald-900 border-emerald-200', bucket: 'sat' };
  }
  if (s.includes('no show') || s.includes('not sat')) {
    return { dot: 'bg-red-500', pill: 'bg-red-50 text-red-900 border-red-200', bucket: 'noshow' };
  }
  if (s.includes('cancel') || s.includes('resched')) {
    return { dot: 'bg-amber-500', pill: 'bg-amber-50 text-amber-900 border-amber-200', bucket: 'cancel' };
  }
  if (s.includes('invalid') || s.includes('dnq')) {
    return { dot: 'bg-slate-400', pill: 'bg-slate-100 text-slate-600 border-slate-200', bucket: 'invalid' };
  }
  return { dot: 'bg-blue-500', pill: 'bg-blue-50 text-blue-900 border-blue-200', bucket: 'booked' };
}

function fmtYmLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return new Date(y, m - 1, 1).toLocaleDateString('en-AU', { month: 'short', year: 'numeric' });
}

export default function CadencePlannerPage() {
  const [view, setView] = useState<'matrix' | 'monthly'>('matrix');
  const [loading, setLoading] = useState(true);
  const [households, setHouseholds] = useState<CanonicalHouseholdSummary[]>([]);
  const [assumedGrowth, setAssumedGrowth] = useState<number>(6.0);
  const [selectedCon, setSelectedCon] = useState<string>(''); // '' = All, '__UNASSIGNED__' = Unassigned
  const [selectedBucket, setSelectedBucket] = useState<string>('__CALL_QUEUE__'); // default: Overdue + Rebook + Never
  const [sortBy, setSortBy] = useState<'equity' | 'cost' | 'last_sat' | 'name'>('equity');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(60);

  // Rolling Monthly Bookings state
  const [monthWindow, setMonthWindow] = useState<number>(12);
  const [monthlyRows, setMonthlyRows] = useState<any[]>([]);
  const [monthlyLoading, setMonthlyLoading] = useState(false);
  const [monthlyCon, setMonthlyCon] = useState('');
  const [monthlyStatus, setMonthlyStatus] = useState('');

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const res = await fetch('/api/canonical-portfolio/households', { cache: 'no-store' });
        const data = await res.json();
        if (res.ok) setHouseholds(data.households || []);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (view !== 'monthly') return;
    (async () => {
      setMonthlyLoading(true);
      try {
        const res = await fetch(`/api/canonical-portfolio/cadence-monthly?months=${monthWindow}`, { cache: 'no-store' });
        const data = await res.json();
        if (res.ok) setMonthlyRows(data.rows || []);
      } finally {
        setMonthlyLoading(false);
      }
    })();
  }, [view, monthWindow]);

  const monthlyGroups = useMemo(() => {
    const filtered = monthlyRows.filter((r) => {
      if (monthlyCon && r.consultant_name !== monthlyCon) return false;
      if (monthlyStatus && outcomeStyle(r.eff_outcome).bucket !== monthlyStatus) return false;
      return true;
    });
    const byYm = new Map<string, any[]>();
    for (const r of filtered) {
      const arr = byYm.get(r.ym) || [];
      arr.push(r);
      byYm.set(r.ym, arr);
    }
    return Array.from(byYm.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([ym, items]) => {
        let sat = 0, noshow = 0, cancel = 0, booked = 0, invalid = 0;
        for (const it of items) {
          const b = outcomeStyle(it.eff_outcome).bucket;
          if (b === 'sat') sat++;
          else if (b === 'noshow') noshow++;
          else if (b === 'cancel') cancel++;
          else if (b === 'invalid') invalid++;
          else booked++;
        }
        return { ym, label: fmtYmLabel(ym), items, sat, noshow, cancel, booked, invalid };
      });
  }, [monthlyRows, monthlyCon, monthlyStatus]);

  // Consultant Overview Matrix (includes ALL households, even Never Reviewed!)
  const consultantRows = useMemo(() => {
    const map = new Map<
      string,
      {
        consultant: string;
        key: string;
        total: number;
        upcoming: number;
        sat_6m: number;
        due_6_12m: number;
        overdue_12m: number;
        rebook: number;
        never: number;
        purchased: number;
        estGrowth: number;
      }
    >();

    for (const h of households) {
      const key = h.consultant_name || '__UNASSIGNED__';
      const label = h.consultant_name || 'Unassigned (No Owner)';
      const row = map.get(key) || {
        consultant: label,
        key,
        total: 0,
        upcoming: 0,
        sat_6m: 0,
        due_6_12m: 0,
        overdue_12m: 0,
        rebook: 0,
        never: 0,
        purchased: 0,
        estGrowth: 0,
      };
      row.total++;
      row[h.review_bucket]++;
      row.purchased += h.active_purchase_cost || 0;
      row.estGrowth += estEquityGrowth(h, assumedGrowth).growth;
      map.set(key, row);
    }

    return Array.from(map.values()).sort((a, b) => {
      if (a.key === '__UNASSIGNED__') return 1;
      if (b.key === '__UNASSIGNED__') return -1;
      return b.total - a.total;
    });
  }, [households, assumedGrowth]);

  const grandTotal = useMemo(
    () =>
      consultantRows.reduce(
        (acc, r) => ({
          total: acc.total + r.total,
          sat_6m: acc.sat_6m + r.sat_6m,
          due_6_12m: acc.due_6_12m + r.due_6_12m,
          overdue_12m: acc.overdue_12m + r.overdue_12m,
          rebook: acc.rebook + r.rebook,
          never: acc.never + r.never,
          purchased: acc.purchased + r.purchased,
          estGrowth: acc.estGrowth + r.estGrowth,
        }),
        { total: 0, sat_6m: 0, due_6_12m: 0, overdue_12m: 0, rebook: 0, never: 0, purchased: 0, estGrowth: 0 }
      ),
    [consultantRows]
  );

  // Filtered Calling Queue underneath
  const queue = useMemo(() => {
    const ql = q.trim().toLowerCase();
    const list = households
      .filter((h) => {
        if (selectedCon === '__UNASSIGNED__' && h.consultant_name) return false;
        if (selectedCon && selectedCon !== '__UNASSIGNED__' && h.consultant_name !== selectedCon) return false;
        if (selectedBucket === '__CALL_QUEUE__') {
          if (!['overdue_12m', 'rebook', 'never'].includes(h.review_bucket)) return false;
        } else if (selectedBucket && h.review_bucket !== selectedBucket) {
          return false;
        }
        if (ql) {
          const hay = `${h.display_name} ${h.household_id} ${h.consultant_name || ''} ${h.search_tags}`.toLowerCase();
          if (!hay.includes(ql)) return false;
        }
        return true;
      })
      .map((h) => ({ ...h, eq: estEquityGrowth(h, assumedGrowth) }));

    list.sort((a, b) => {
      if (sortBy === 'cost') return b.active_purchase_cost - a.active_purchase_cost;
      if (sortBy === 'name') return a.display_name.localeCompare(b.display_name);
      if (sortBy === 'last_sat') return (a.last_sat_at || '0000').localeCompare(b.last_sat_at || '0000');
      return b.eq.growth - a.eq.growth;
    });
    return list;
  }, [households, selectedCon, selectedBucket, q, sortBy, assumedGrowth]);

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
                <span className="px-2 py-0.5 text-[11px] font-bold rounded bg-[#FFD60A] text-[#1A1A1A]">CADENCE</span>
                <h1 className="text-xl font-bold tracking-tight">Booking &amp; Cadence Planner</h1>
              </div>
              <p className="text-xs text-neutral-400 mt-0.5">
                Consultant-level Portfolio Review coverage (including Never Reviewed) &amp; equity-prioritised 6–12 month calling queue
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setView('matrix')}
              className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition ${
                view === 'matrix' ? 'bg-[#FFD60A] text-[#1A1A1A]' : 'bg-neutral-800 text-neutral-200 hover:bg-neutral-700'
              }`}
            >
              Consultant Coverage &amp; Queue
            </button>
            <button
              onClick={() => setView('monthly')}
              className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition ${
                view === 'monthly' ? 'bg-[#FFD60A] text-[#1A1A1A]' : 'bg-neutral-800 text-neutral-200 hover:bg-neutral-700'
              }`}
            >
              Rolling Monthly Bookings
            </button>
            {view === 'matrix' && (
              <div className="flex items-center gap-1.5 bg-neutral-800 px-3 py-1 rounded-full text-xs ml-1">
                <span className="text-neutral-400">Growth:</span>
                {[5, 6, 7, 8].map((r) => (
                  <button
                    key={r}
                    onClick={() => setAssumedGrowth(r)}
                    className={`px-2 py-0.5 rounded-full font-bold text-[11px] ${
                      assumedGrowth === r ? 'bg-[#FFD60A] text-[#1A1A1A]' : 'bg-neutral-700 text-neutral-200 hover:bg-neutral-600'
                    }`}
                  >
                    {r}%
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-6 py-5 space-y-5">
        {view === 'monthly' ? (
          <div className="space-y-4">
            {/* Monthly Filter Bar + Legend */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-700">Rolling Window:</span>
                {[6, 12, 18].map((m) => (
                  <button
                    key={m}
                    onClick={() => setMonthWindow(m)}
                    className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                      monthWindow === m ? 'bg-[#1A1A1A] text-[#FFD60A]' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    Last {m}m
                  </button>
                ))}
                <select
                  value={monthlyCon}
                  onChange={(e) => setMonthlyCon(e.target.value)}
                  className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg bg-white ml-2"
                >
                  <option value="">All Consultants</option>
                  {consultantRows.map((c) => (
                    <option key={c.key} value={c.key === '__UNASSIGNED__' ? 'Unassigned' : c.consultant}>
                      {c.consultant}
                    </option>
                  ))}
                </select>
                <select
                  value={monthlyStatus}
                  onChange={(e) => setMonthlyStatus(e.target.value)}
                  className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">All Outcomes</option>
                  <option value="sat">Sat / Showed</option>
                  <option value="noshow">No-Show / Not Sat</option>
                  <option value="cancel">Cancelled / Rescheduled</option>
                  <option value="booked">Booked / Upcoming</option>
                  <option value="invalid">Invalid (DNQ)</option>
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold">
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Sat</span>
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-red-500" /> No-Show / Not Sat</span>
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Cancelled / Resched</span>
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-blue-500" /> Booked</span>
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-slate-400" /> Invalid</span>
              </div>
            </div>

            {monthlyLoading ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-xs text-slate-500">
                Loading rolling monthly Portfolio Review bookings…
              </div>
            ) : monthlyGroups.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-xs text-slate-400">
                No Portfolio Review bookings matched for this filter.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {monthlyGroups.map((mg) => {
                  const total = mg.items.length || 1;
                  const satPct = Math.round((mg.sat / total) * 100);
                  return (
                    <div key={mg.ym} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col">
                      <div className="flex items-center justify-between mb-2">
                        <div>
                          <h3 className="text-sm font-extrabold text-slate-900">{mg.label}</h3>
                          <div className="text-[11px] text-slate-500">
                            <strong>{mg.items.length}</strong> booked · <span className="text-emerald-700 font-semibold">{mg.sat} sat ({satPct}%)</span>
                            {mg.noshow > 0 && <span className="text-red-600 font-semibold"> · {mg.noshow} no-show</span>}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700">{mg.ym}</span>
                      </div>

                      {/* Stacked Outcome Bar */}
                      <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden flex mb-3">
                        <div style={{ width: `${(mg.sat / total) * 100}%` }} className="bg-emerald-500 h-full" />
                        <div style={{ width: `${(mg.noshow / total) * 100}%` }} className="bg-red-500 h-full" />
                        <div style={{ width: `${(mg.cancel / total) * 100}%` }} className="bg-amber-500 h-full" />
                        <div style={{ width: `${(mg.booked / total) * 100}%` }} className="bg-blue-500 h-full" />
                        <div style={{ width: `${(mg.invalid / total) * 100}%` }} className="bg-slate-400 h-full" />
                      </div>

                      {/* Scrollable Client Pills */}
                      <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                        {mg.items.map((it: any) => {
                          const st = outcomeStyle(it.eff_outcome);
                          const inner = (
                            <div className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${st.pill}`}>
                              <div className="flex items-center gap-2 min-w-0">
                                <span className={`w-2 h-2 rounded-full shrink-0 ${st.dot}`} />
                                <div className="truncate">
                                  <span className="font-semibold">{it.client_name}</span>
                                  <span className="text-[10px] opacity-75 ml-1.5">{it.consultant_name}</span>
                                </div>
                              </div>
                              <div className="text-[10px] font-semibold whitespace-nowrap shrink-0">
                                {it.day_label} · {it.eff_outcome}
                              </div>
                            </div>
                          );
                          return it.household_id ? (
                            <Link key={it.appointment_id} href={`/portfolio-reviews/${encodeURIComponent(it.household_id)}/pack`} className="block hover:opacity-85">
                              {inner}
                            </Link>
                          ) : (
                            <div key={it.appointment_id}>{inner}</div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
        <>
        {/* 1. CONSULTANT OVERVIEW MATRIX */}
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="px-4 py-3 bg-slate-100 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Portfolio Review Coverage by Consultant</h2>
              <p className="text-[11px] text-slate-500">
                Click any Consultant row or status count to filter the calling queue below. Includes all 1,501 households (even those never reviewed).
              </p>
            </div>
            {(selectedCon || selectedBucket !== '__CALL_QUEUE__') && (
              <button
                onClick={() => {
                  setSelectedCon('');
                  setSelectedBucket('__CALL_QUEUE__');
                }}
                className="px-3 py-1 rounded-full text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50"
              >
                Reset Selection
              </button>
            )}
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading consultant coverage matrix…</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] text-slate-600 bg-slate-50">
                    <th className="p-2.5 text-left">Consultant</th>
                    <th className="p-2.5 text-right">Total HH</th>
                    <th className="p-2.5 text-right text-emerald-700">Sat &lt;6m</th>
                    <th className="p-2.5 text-right text-amber-700">Due 6–12m</th>
                    <th className="p-2.5 text-right text-red-700">Overdue &gt;12m</th>
                    <th className="p-2.5 text-right text-orange-700">No-Show</th>
                    <th className="p-2.5 text-right text-slate-700">Never Reviewed</th>
                    <th className="p-2.5 text-right">Purchased Value</th>
                    <th className="p-2.5 text-right text-emerald-800">Est. Equity Growth ({assumedGrowth}% p.a.)</th>
                  </tr>
                </thead>
                <tbody>
                  {consultantRows.map((r) => {
                    const isSel = selectedCon === r.key;
                    return (
                      <tr
                        key={r.key}
                        onClick={() => setSelectedCon(isSel ? '' : r.key)}
                        className={`border-b border-slate-100 cursor-pointer transition ${
                          isSel ? 'bg-amber-50 font-semibold' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="p-2.5 font-semibold text-slate-900">{r.consultant}</td>
                        <td className="p-2.5 text-right tabular-nums font-bold">{r.total}</td>
                        <td
                          onClick={(e) => { e.stopPropagation(); setSelectedCon(r.key); setSelectedBucket('sat_6m'); }}
                          className="p-2.5 text-right tabular-nums text-emerald-700 hover:underline"
                        >
                          {r.sat_6m}
                        </td>
                        <td
                          onClick={(e) => { e.stopPropagation(); setSelectedCon(r.key); setSelectedBucket('due_6_12m'); }}
                          className="p-2.5 text-right tabular-nums text-amber-700 hover:underline"
                        >
                          {r.due_6_12m}
                        </td>
                        <td
                          onClick={(e) => { e.stopPropagation(); setSelectedCon(r.key); setSelectedBucket('overdue_12m'); }}
                          className="p-2.5 text-right tabular-nums font-bold text-red-700 hover:underline"
                        >
                          {r.overdue_12m}
                        </td>
                        <td
                          onClick={(e) => { e.stopPropagation(); setSelectedCon(r.key); setSelectedBucket('rebook'); }}
                          className="p-2.5 text-right tabular-nums text-orange-700 hover:underline"
                        >
                          {r.rebook}
                        </td>
                        <td
                          onClick={(e) => { e.stopPropagation(); setSelectedCon(r.key); setSelectedBucket('never'); }}
                          className="p-2.5 text-right tabular-nums font-semibold text-slate-700 hover:underline"
                        >
                          {r.never}
                        </td>
                        <td className="p-2.5 text-right tabular-nums text-slate-600">{fmtM(r.purchased)}</td>
                        <td className="p-2.5 text-right tabular-nums font-bold text-emerald-700">+{fmtM(r.estGrowth)}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-[#1A1A1A] text-white font-bold text-xs">
                    <td className="p-2.5">ALL BUYERS CLUB</td>
                    <td className="p-2.5 text-right tabular-nums">{grandTotal.total.toLocaleString()}</td>
                    <td className="p-2.5 text-right tabular-nums text-emerald-400">{grandTotal.sat_6m}</td>
                    <td className="p-2.5 text-right tabular-nums text-amber-300">{grandTotal.due_6_12m}</td>
                    <td className="p-2.5 text-right tabular-nums text-red-400">{grandTotal.overdue_12m}</td>
                    <td className="p-2.5 text-right tabular-nums text-orange-300">{grandTotal.rebook}</td>
                    <td className="p-2.5 text-right tabular-nums text-neutral-300">{grandTotal.never}</td>
                    <td className="p-2.5 text-right tabular-nums">{fmtM(grandTotal.purchased)}</td>
                    <td className="p-2.5 text-right tabular-nums text-[#FFD60A]">+{fmtM(grandTotal.estGrowth)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>

        {/* 2. PRIORITISED CALLING & BOOKING QUEUE */}
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="px-4 py-3 bg-slate-100 border-b border-slate-200 flex flex-wrap items-center gap-2.5">
            <h2 className="text-sm font-bold text-slate-900 mr-2">
              Calling &amp; Booking Queue ({queue.length.toLocaleString()})
            </h2>
            <select
              value={selectedBucket}
              onChange={(e) => setSelectedBucket(e.target.value)}
              className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg bg-white font-medium"
            >
              <option value="__CALL_QUEUE__">Needs Booking (Overdue + No-Show + Never)</option>
              <option value="">All Households (incl. Sat &lt;6m)</option>
              <option value="overdue_12m">Overdue (&gt;12m)</option>
              <option value="rebook">No-Show / Rebook</option>
              <option value="never">Never Reviewed</option>
              <option value="due_6_12m">Coming Due (6–12m)</option>
              <option value="sat_6m">Sat &lt;6m</option>
            </select>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search client or address…"
              className="px-3 py-1 text-xs border border-slate-300 rounded-lg bg-white flex-1 min-w-[180px]"
            />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="equity">Sort: Highest Est. Equity Growth</option>
              <option value="cost">Sort: Highest Purchased Value</option>
              <option value="last_sat">Sort: Longest Since Last Review</option>
              <option value="name">Sort: Client Name (A–Z)</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-500 text-left">
                  <th className="p-2.5">Client / Household</th>
                  <th className="p-2.5">Consultant</th>
                  <th className="p-2.5 text-right">Active Props</th>
                  <th className="p-2.5 text-right">Purchased Value</th>
                  <th className="p-2.5 text-right">Est. Equity Growth</th>
                  <th className="p-2.5">Review Status / Last Sat</th>
                  <th className="p-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {queue.slice(0, limit).map((h) => {
                  const bm = BUCKET_META[h.review_bucket] || BUCKET_META.never;
                  return (
                    <tr key={h.household_id} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className="p-2.5">
                        <div className="font-bold text-slate-900">{h.display_name}</div>
                        <div className="text-[10px] text-slate-400">
                          {h.household_id}{h.earliest_purchase_year ? ` · Client since ${h.earliest_purchase_year}` : ''}
                        </div>
                      </td>
                      <td className="p-2.5">
                        <div className="font-medium">{h.consultant_name || <span className="text-slate-400 italic">Unassigned</span>}</div>
                        {h.review_month && <div className="text-[10px] text-slate-400">{h.review_month}</div>}
                      </td>
                      <td className="p-2.5 text-right tabular-nums font-bold">
                        {h.active_deals}
                        <div className="text-[10px] font-normal text-slate-400">{h.settled_deals}S · {h.inflight_deals}IF</div>
                      </td>
                      <td className="p-2.5 text-right tabular-nums font-semibold">{fmt$(h.active_purchase_cost)}</td>
                      <td className="p-2.5 text-right tabular-nums">
                        <div className="font-bold text-emerald-700">+{fmt$(h.eq.growth)}</div>
                        <div className="text-[10px] text-slate-400">
                          {h.eq.isEstimated ? `Est. @ ${assumedGrowth}% (${h.eq.yearsHeld}y)` : 'Appraised'}
                        </div>
                      </td>
                      <td className="p-2.5">
                        <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold border ${bm.cls}`}>
                          {bm.label}
                        </span>
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          {h.last_sat_at ? `Last sat: ${h.last_sat_at}` : h.last_meeting_at ? `Last mtg: ${h.last_meeting_at}` : 'Never had review'}
                        </div>
                      </td>
                      <td className="p-2.5 text-right">
                        <Link
                          href={`/portfolio-reviews/${encodeURIComponent(h.household_id)}/pack`}
                          className="px-3 py-1 rounded-full text-[11px] font-bold bg-[#FFD60A] text-[#1A1A1A] hover:bg-[#F2CB00] whitespace-nowrap"
                        >
                          Create Pack →
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {queue.length > limit && (
            <div className="p-3 text-center bg-slate-50 border-t border-slate-200">
              <button
                onClick={() => setLimit((l) => l + 100)}
                className="px-4 py-1.5 rounded-full text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-100"
              >
                Load more ({queue.length - limit} remaining)
              </button>
            </div>
          )}
        </div>
        </>
        )}
      </div>
    </div>
  );
}
