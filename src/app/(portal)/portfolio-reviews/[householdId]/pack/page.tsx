'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';

const DISCLAIMER =
  'Past performance is not a guarantee of future results. Individual results vary. General information only, not financial, tax, or credit advice.';
const STATES = ['QLD', 'VIC', 'WA', 'SA', 'NSW', 'TAS', 'ACT', 'NT'];
const TYPES = ['Standalone house', 'Dual key', 'Duplex', 'Townhouse', 'Unit / apartment', 'Other'];
const ENTITIES = ['Personal', 'Trust or Company', 'SMSF', 'Unknown'] as const;
type PurchasingType = (typeof ENTITIES)[number];

const num = (v: any) => {
  const x = Number(String(v ?? '').replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(x) ? x : 0;
};
const fmt$ = (v: number) => '$' + Math.round(v || 0).toLocaleString('en-AU');
const fmtK = (v: number) =>
  Math.abs(v) >= 1_000_000
    ? '$' + (v / 1_000_000).toFixed(2) + 'M'
    : Math.abs(v) >= 1_000
      ? '$' + Math.round(v / 1_000) + 'k'
      : fmt$(v);

function normalizeEntity(raw: string | null | undefined): PurchasingType {
  const s = String(raw || '').toLowerCase().trim();
  if (!s || s === 'unknown') return 'Unknown';
  if (s.includes('smsf') || s.includes('super') || s.includes('custodian') || s.includes('bare trust')) return 'SMSF';
  if (s.includes('trust') || s.includes('family') || s.includes('unit') || s.includes('comp') || s.includes('pty') || s.includes('ltd')) {
    return 'Trust or Company';
  }
  if (s.includes('pers')) return 'Personal';
  return 'Unknown';
}

function yearsHeldFromDate(dateStr: string): number {
  if (!dateStr) return 0;
  let dt: Date | null = null;
  const dmy = dateStr.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmy) dt = new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
  else if (/^\d{4}-\d{2}-\d{2}/.test(dateStr)) dt = new Date(dateStr.slice(0, 10));
  else if (/^\d{4}$/.test(dateStr.trim())) dt = new Date(Number(dateStr.trim()), 5, 15);
  if (!dt || isNaN(dt.getTime())) return 0;
  return Math.max(0, Math.min(15, (Date.now() - dt.getTime()) / (365.25 * 86400_000)));
}

const ENTITY_BADGE: Record<PurchasingType, string> = {
  Personal: 'bg-slate-100 text-slate-800 border-slate-300',
  'Trust or Company': 'bg-blue-50 text-blue-800 border-blue-200',
  SMSF: 'bg-purple-100 text-purple-900 border-purple-300',
  Unknown: 'bg-amber-100 text-amber-900 border-amber-300',
};

function MoneyInput({
  value,
  onChange,
  placeholder,
  className = '',
}: {
  value: number | null;
  onChange: (n: number | null) => void;
  placeholder?: string;
  className?: string;
}) {
  const formatted = value == null ? '' : Math.round(value).toLocaleString('en-AU');
  return (
    <input
      type="text"
      inputMode="numeric"
      value={formatted}
      placeholder={placeholder}
      onChange={(e) => {
        const raw = e.target.value.replace(/[^0-9]/g, '');
        onChange(raw === '' ? null : Number(raw));
      }}
      className={`tabular-nums ${className}`}
    />
  );
}

function stampDuty(state: string, price: number): number {
  const V = Math.max(0, price);
  if (V <= 0) return 0;
  const cu100 = (amt: number, rate: number) => Math.ceil(amt / 100) * rate;
  switch (state) {
    case 'VIC': {
      let b = V <= 25000 ? V * 0.014 : V <= 130000 ? 350 + (V - 25000) * 0.024 : V <= 960000 ? 2870 + (V - 130000) * 0.06 : V <= 2000000 ? V * 0.055 : 110000 + (V - 2000000) * 0.065;
      return b + Math.ceil(Math.min(3614, 104.3 + 2.34 * Math.floor(V / 1000))) + 129.2;
    }
    case 'NSW': {
      let b = V <= 17000 ? V * 0.0125 : V <= 36000 ? 212 + cu100(V - 17000, 1.5) : V <= 97000 ? 497 + cu100(V - 36000, 1.75) : V <= 364000 ? 1564 + cu100(V - 97000, 3.5) : V <= 1212000 ? 10909 + cu100(V - 364000, 4.5) : 49069 + cu100(V - 1212000, 5.5);
      return b + 330.2;
    }
    case 'QLD': {
      let b = V <= 5000 ? 0 : V <= 75000 ? cu100(V - 5000, 1.5) : V <= 540000 ? 1050 + cu100(V - 75000, 3.5) : V <= 1000000 ? 17325 + cu100(V - 540000, 4.5) : 38025 + cu100(V - 1000000, 5.75);
      return b + 466;
    }
    case 'WA': {
      let b = V <= 120000 ? V * 0.019 : V <= 150000 ? 2280 + cu100(V - 120000, 2.85) : V <= 360000 ? 3135 + cu100(V - 150000, 3.8) : V <= 725000 ? 11115 + cu100(V - 360000, 4.75) : 28453 + cu100(V - 725000, 5.15);
      return b + 411.4;
    }
    case 'SA': {
      let b = V <= 200000 ? 2830 : V <= 250000 ? 6830 + cu100(V - 200000, 4.25) : V <= 300000 ? 8955 + cu100(V - 250000, 4.75) : V <= 500000 ? 11330 + cu100(V - 300000, 5) : 21330 + cu100(V - 500000, 5.5);
      return b + 380;
    }
    default:
      return V * 0.045;
  }
}

interface PackProp {
  deal_id: string;
  address: string;
  suburb: string;
  state: string;
  status: string;
  entity_type: PurchasingType;
  entity_name: string;
  purchased_through_bc: boolean;
  type: string;
  use: 'Investment' | 'PPOR';
  includeEquity: boolean; // Per-property equity ring-fence toggle!
  date: string;
  price: number;
  actualValue: number | null;
  customGrowth: number | null;
  val_source: string;
  val_date: string;
  rent: number;
  rent_source: string;
  actualLoan: number | null;
  customLvr: number | null;
  loanType: string;
  rate: number;
}

export default function PortfolioReviewPackPage() {
  const params = useParams<{ householdId: string }>();
  const householdId = decodeURIComponent(params.householdId || '');

  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [editorEmail, setEditorEmail] = useState('john.t@buyersclub.com.au');

  const [household, setHousehold] = useState<any>(null);
  const [props, setProps] = useState<PackProp[]>([]);
  const [assumedLvr, setAssumedLvr] = useState<number>(80);
  const [assumedGrowth, setAssumedGrowth] = useState<number>(6);

  // Add External / PPOR Property drawer state
  const [showAddProp, setShowAddProp] = useState(false);
  const [newProp, setNewProp] = useState({
    property_address: '',
    state: 'QLD',
    property_use: 'PPOR' as 'PPOR' | 'Investment',
    entity_type: 'Personal' as PurchasingType,
    property_type: 'Standalone house',
    milestone_date: '',
    purchase_price: null as number | null,
    value_mid: null as number | null,
    loan_balance: null as number | null,
    current_rent_pw: null as number | null,
  });

  const [fin, setFin] = useState({
    p1_income: 120000,
    p1_age: 38,
    p2_income: 95000,
    p2_age: 36,
    dependants: 1,
    location: 'capital',
    living_monthly: 4200,
    savings: 60000,
    other_debt: 0,
    card_limits: 10000,
    growth_rate: 6.0,
  });
  const [nextBuy, setNextBuy] = useState({
    state: 'QLD',
    type: 'Standalone house',
    price: 750000,
    rent: 680,
    baFee: 16900,
    legals: 2500,
  });

  async function loadPackData() {
    setLoading(true);
    try {
      const res = await fetch(`/api/canonical-portfolio/households/${encodeURIComponent(householdId)}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load');
      setHousehold(data.household);

      const activeDeals = (data.deals || []).filter((d: any) => !String(d.sold_or_resold || '').toLowerCase().startsWith('yes'));
      setProps(
        activeDeals.map((d: any) => {
          const ent = normalizeEntity(d.entity_type || d.entity_name);
          const isPpor = String(d.property_use || '').toUpperCase() === 'PPOR' || String(d.property_use || '').toLowerCase() === 'home';
          return {
            deal_id: d.deal_id,
            address: d.property_address || '(Address TBC)',
            suburb: d.suburb || '',
            state: d.state || 'QLD',
            status: d.settled_or_inflight || 'Settled',
            entity_type: ent,
            entity_name: d.entity_name || '',
            purchased_through_bc: d.purchased_through_bc !== false,
            type: d.property_type || 'Standalone house',
            use: isPpor ? 'PPOR' : 'Investment',
            includeEquity: ent === 'Personal' || ent === 'Trust or Company', // SMSF and Unknown ring-fenced by default!
            date: d.milestone_date || (d.unconditional_year ? `${d.unconditional_year}` : ''),
            price: num(d.purchase_price),
            actualValue: d.value_mid != null && Number(d.value_mid) > 0 ? Number(d.value_mid) : null,
            customGrowth: null,
            val_source: d.val_source || (d.value_mid ? 'Canonical DB' : ''),
            val_date: d.val_date ? String(d.val_date).slice(0, 10) : new Date().toISOString().slice(0, 10),
            rent: num(d.current_rent_pw),
            rent_source: d.rent_source || (d.current_rent_pw ? 'Canonical DB' : 'Not set'),
            actualLoan: d.loan_balance != null && Number(d.loan_balance) > 0 ? Number(d.loan_balance) : null,
            customLvr: null,
            loanType: d.loan_type || (isPpor ? 'PI' : 'IO'),
            rate: num(d.interest_rate) || 6.2,
          };
        })
      );

      if (data.financials) {
        const f = data.financials;
        setFin((prev) => ({
          ...prev,
          p1_income: f.p1_income != null ? num(f.p1_income) : prev.p1_income,
          p1_age: f.p1_age != null ? num(f.p1_age) : prev.p1_age,
          p2_income: f.p2_income != null ? num(f.p2_income) : prev.p2_income,
          p2_age: f.p2_age != null ? num(f.p2_age) : prev.p2_age,
          dependants: f.dependants != null ? num(f.dependants) : prev.dependants,
          location: f.location || prev.location,
          living_monthly: f.living_monthly != null ? num(f.living_monthly) : prev.living_monthly,
          savings: f.savings != null ? num(f.savings) : prev.savings,
          other_debt: f.other_debt != null ? num(f.other_debt) : prev.other_debt,
          card_limits: f.card_limits != null ? num(f.card_limits) : prev.card_limits,
        }));
        if (f.next_purchase_json && Object.keys(f.next_purchase_json).length > 0) {
          setNextBuy((prev) => ({ ...prev, ...f.next_purchase_json }));
        }
      }
    } catch (e: any) {
      notify('Error: ' + (e?.message || 'load failed'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    try {
      const saved = localStorage.getItem('property-review-user-email');
      if (saved && saved.includes('@')) setEditorEmail(saved);
    } catch {}
    loadPackData();
  }, [householdId]);

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  }

  function updateProp(idx: number, patch: Partial<PackProp>) {
    setProps((prev) =>
      prev.map((p, i) => {
        if (i !== idx) return p;
        const next = { ...p, ...patch };
        if (patch.entity_type === 'SMSF' || patch.entity_type === 'Unknown') next.includeEquity = false;
        else if (patch.entity_type === 'Personal' || patch.entity_type === 'Trust or Company') next.includeEquity = true;
        return next;
      })
    );
  }

  function toggleTypeEquity(ent: PurchasingType) {
    const matching = props.filter((p) => p.entity_type === ent);
    const anyIncluded = matching.some((p) => p.includeEquity);
    setProps((prev) =>
      prev.map((p) => (p.entity_type === ent ? { ...p, includeEquity: !anyIncluded } : p))
    );
  }

  async function addExternalProperty() {
    if (!newProp.property_address.trim()) return notify('Please enter a property address');
    const res = await fetch('/api/canonical-portfolio/deals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        household_id: householdId,
        ...newProp,
        editor_email: editorEmail,
        editor_name: editorEmail.split('@')[0],
      }),
    });
    const data = await res.json();
    if (!res.ok) return notify('Failed: ' + (data.error || 'error'));
    setShowAddProp(false);
    setNewProp({
      property_address: '',
      state: 'QLD',
      property_use: 'PPOR',
      entity_type: 'Personal',
      property_type: 'Standalone house',
      milestone_date: '',
      purchase_price: null,
      value_mid: null,
      loan_balance: null,
      current_rent_pw: null,
    });
    notify('Added external / PPOR property to Source of Truth (excluded from BC Year Wrapped counts).');
    await loadPackData();
  }

  const enriched = useMemo(() => {
    return props.map((p) => {
      const price = num(p.price);
      const yrsHeld = yearsHeldFromDate(p.date);
      const effGrowthPct = p.customGrowth != null ? p.customGrowth : assumedGrowth;
      const isEstimatedVal = p.actualValue == null;
      const val = isEstimatedVal
        ? Math.round(price * Math.pow(1 + effGrowthPct / 100, yrsHeld))
        : num(p.actualValue);
      const effValSource = isEstimatedVal
        ? effGrowthPct > 0 && yrsHeld > 0.05
          ? `Est. ${effGrowthPct}% p.a. (${yrsHeld.toFixed(1)}y)`
          : 'Purchase baseline'
        : p.val_source || 'Consultant entered';

      const effLvrPct = p.customLvr != null ? p.customLvr : assumedLvr;
      const isAssumedLoan = p.actualLoan == null;
      const loanBasis = price > 0 ? price : val;
      const loan = isAssumedLoan ? Math.round((loanBasis * effLvrPct) / 100) : num(p.actualLoan);
      const actualLvrPct = val > 0 ? (loan / val) * 100 : 0;
      const netEquity = val - loan;
      const isSmsf = p.entity_type === 'SMSF';
      const isRingFenced = !p.includeEquity || isSmsf;
      const rawUsable80 = Math.max(0, val * 0.8 - loan);
      const usableEquity = isRingFenced ? 0 : rawUsable80;
      const growth = val - price;
      const growthPct = price > 0 ? (growth / price) * 100 : 0;
      const grossYield = val > 0 ? ((num(p.rent) * 52) / val) * 100 : 0;
      return {
        ...p,
        value: val,
        isEstimatedVal,
        yrsHeld,
        effGrowthPct,
        effValSource,
        loan,
        isAssumedLoan,
        actualLvrPct,
        netEquity,
        isSmsf,
        isRingFenced,
        rawUsable80,
        usableEquity,
        growth,
        growthPct,
        grossYield,
      };
    });
  }, [props, assumedLvr, assumedGrowth]);

  const totals = useMemo(() => {
    const purchase = enriched.reduce((s, p) => s + p.price, 0);
    const value = enriched.reduce((s, p) => s + p.value, 0);
    const debt = enriched.reduce((s, p) => s + p.loan, 0);
    const rentPw = enriched.reduce((s, p) => s + p.rent, 0);
    const equity = value - debt;
    const usableEquity = enriched.reduce((s, p) => s + p.usableEquity, 0);
    const ringFencedEquity = enriched.filter((p) => p.isRingFenced).reduce((s, p) => s + p.netEquity, 0);
    const ringFencedCount = enriched.filter((p) => p.isRingFenced).length;
    const smsfCount = enriched.filter((p) => p.isSmsf).length;
    const nonSmsfDebt = enriched.filter((p) => !p.isSmsf).reduce((s, p) => s + p.loan, 0);
    const portfolioLvr = value > 0 ? (debt / value) * 100 : 0;
    const growth = value - purchase;
    const growthPct = purchase > 0 ? (growth / purchase) * 100 : 0;
    const grossYield = value > 0 ? ((rentPw * 52) / value) * 100 : 0;

    const byEntity = ENTITIES.map((ent) => {
      const list = enriched.filter((p) => p.entity_type === ent);
      return {
        entity: ent,
        count: list.length,
        value: list.reduce((s, p) => s + p.value, 0),
        equity: list.reduce((s, p) => s + p.netEquity, 0),
        usable: list.reduce((s, p) => s + p.usableEquity, 0),
        anyIncluded: list.some((p) => !p.isRingFenced),
      };
    }).filter((e) => e.count > 0);

    const stateMap = new Map<string, { state: string; count: number; value: number }>();
    for (const p of enriched) {
      const st = p.state || 'Other';
      const cur = stateMap.get(st) || { state: st, count: 0, value: 0 };
      cur.count += 1;
      cur.value += p.value;
      stateMap.set(st, cur);
    }
    const byState = Array.from(stateMap.values()).sort((a, b) => b.value - a.value);

    const nonSmsfRentPw = enriched.filter((p) => !p.isSmsf).reduce((s, p) => s + p.rent, 0);
    const grossInc = num(fin.p1_income) + num(fin.p2_income) + nonSmsfRentPw * 52 * 0.75;
    const maxTotalDebt = Math.max(0, grossInc * 5.2 - num(fin.other_debt) - num(fin.card_limits) * 3.8);
    const borrowRoom = Math.max(0, maxTotalDebt - nonSmsfDebt);
    const duty = stampDuty(nextBuy.state, num(nextBuy.price));
    const cashNeeded = num(nextBuy.price) * 0.12 + duty + num(nextBuy.baFee) + num(nextBuy.legals);
    const availableFunds = num(fin.savings) + usableEquity;
    const canProceed = availableFunds >= cashNeeded && borrowRoom >= num(nextBuy.price) * 0.88;

    const g = (num(fin.growth_rate) || 6) / 100;
    const proj = Array.from({ length: 11 }, (_, yr) => {
      const valBefore = value * Math.pow(1 + g, yr);
      const eqBefore = valBefore - debt;
      const valAfter = (value + num(nextBuy.price)) * Math.pow(1 + g, yr);
      const eqAfter = valAfter - (debt + num(nextBuy.price) * 0.9);
      return { yr, valBefore, eqBefore, valAfter, eqAfter };
    });

    return {
      purchase, value, debt, equity, usableEquity, ringFencedEquity, ringFencedCount, smsfCount,
      nonSmsfDebt, portfolioLvr, growth, growthPct, rentPw, grossYield,
      byEntity, byState, borrowRoom, duty, cashNeeded, availableFunds, canProceed, proj,
    };
  }, [enriched, fin, nextBuy]);

  async function saveToSourceOfTruth() {
    setSaving(true);
    try {
      await fetch(`/api/canonical-portfolio/households/${encodeURIComponent(householdId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_financials',
          financials: { ...fin, next_purchase_json: nextBuy },
          editor_email: editorEmail,
          editor_name: editorEmail.split('@')[0],
        }),
      });
      await Promise.all(
        enriched.map((p) =>
          fetch(`/api/canonical-portfolio/deals/${encodeURIComponent(p.deal_id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'save_metrics',
              entity_type: p.entity_type,
              property_type: p.type,
              property_use: p.use,
              value_mid: p.actualValue,
              val_source: p.actualValue != null ? (p.val_source || 'Consultant entered') : undefined,
              val_date: p.val_date || new Date().toISOString().slice(0, 10),
              current_rent_pw: p.rent,
              rent_source: p.rent_source || 'Consultant entered',
              loan_balance: p.actualLoan,
              loan_type: p.loanType,
              interest_rate: p.rate,
              editor_email: editorEmail,
              editor_name: editorEmail.split('@')[0],
            }),
          })
        )
      );
      notify('Saved all figures straight back to the Canonical Source of Truth.');
    } catch (e: any) {
      notify('Save failed: ' + (e?.message || 'error'));
    } finally {
      setSaving(false);
    }
  }

  async function freezeAndPrintPdf() {
    await saveToSourceOfTruth();
    const sources: Record<string, string> = {};
    enriched.forEach((p) => {
      sources[p.deal_id] = `Valuation: ${p.effValSource} (${p.val_date}) | Loan: ${p.isAssumedLoan ? `Assumed ${p.customLvr ?? assumedLvr}% of Purchase` : 'Actual'} | Type: ${p.entity_type} | Use: ${p.use}`;
    });
    const res = await fetch('/api/canonical-portfolio/packs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        household_id: householdId,
        created_by: editorEmail.split('@')[0],
        editor_email: editorEmail,
        pack_title: `${household?.display_name || householdId} — Portfolio Review Pack (${new Date().toISOString().slice(0, 10)})`,
        snapshot_json: { household: household?.display_name, assumedLvr, assumedGrowth, fin, props: enriched, nextBuy, totals },
        sources_json: sources,
      }),
    });
    if (res.ok) notify('Pack snapshot frozen in DB — opening print / A4 PDF dialog.');
    setTimeout(() => window.print(), 300);
  }

  const STEPS = ['1. Current Position', '2. Performance & Equity', '3. Summary', '4. What Next & Before/After'];

  if (loading) {
    return <div className="p-10 text-center text-sm text-slate-500">Loading canonical household for Portfolio Review Pack…</div>;
  }

  const yr10Diff = (totals.proj[10]?.valAfter || 0) - (totals.proj[10]?.valBefore || 0);
  const yr10EqDiff = (totals.proj[10]?.eqAfter || 0) - (totals.proj[10]?.eqBefore || 0);

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#3B3838]">
      <style>{`
        @media print {
          .no-print { display: none !important; }
          .print-sheet { page-break-after: always; break-after: page; box-shadow: none !important; border: none !important; margin: 0 !important; }
          .print-sheet:last-child { page-break-after: auto; break-after: auto; }
        }
      `}</style>

      {/* Top Bar */}
      <div className="no-print bg-[#1A1A1A] text-white px-6 py-3.5 border-b border-neutral-800">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link href="/portfolio-reviews" className="px-3 py-1 rounded-full text-xs font-semibold border border-neutral-600 hover:bg-neutral-800">
              ← Client Directory
            </Link>
            <div>
              <h1 className="text-base font-bold leading-tight">
                Portfolio Review Pack — <span className="text-[#FFD60A]">{household?.display_name}</span>
              </h1>
              <div className="text-[11px] text-neutral-400">
                {householdId} · Consultant: {household?.consultant_name || 'Unassigned'} · {props.length} active properties
                {totals.ringFencedCount > 0 ? ` (${totals.ringFencedCount} ring-fenced)` : ''}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={saveToSourceOfTruth}
              disabled={saving}
              className="px-3.5 py-1.5 rounded-full text-xs font-semibold bg-white text-[#1A1A1A] hover:bg-neutral-200 disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save to Source of Truth'}
            </button>
            <button
              onClick={freezeAndPrintPdf}
              className="px-4 py-1.5 rounded-full text-xs font-bold bg-[#FFD60A] text-[#1A1A1A] hover:bg-[#F2CB00]"
            >
              Freeze Snapshot &amp; Print A4 PDF
            </button>
          </div>
        </div>
      </div>

      {/* 4-Step Nav + Visible Est. Growth & Assumed Orig. LVR (% of Purchase) Controls */}
      <div className="no-print bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-6 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {STEPS.map((label, idx) => (
              <button
                key={label}
                onClick={() => setStep(idx)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition ${
                  step === idx ? 'bg-[#FFD60A] text-[#1A1A1A]' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 text-xs bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200">
              <span className="font-semibold text-emerald-900">Est. Growth (unvalued):</span>
              {[0, 5, 6, 7, 8].map((pct) => (
                <button
                  key={pct}
                  onClick={() => setAssumedGrowth(pct)}
                  className={`px-1.5 py-0.5 rounded-full text-[11px] font-bold ${
                    assumedGrowth === pct ? 'bg-emerald-700 text-white' : 'bg-white text-emerald-800 hover:bg-emerald-100'
                  }`}
                >
                  {pct}%
                </button>
              ))}
              <input
                type="number"
                min={0}
                max={20}
                step={0.5}
                value={assumedGrowth}
                onChange={(e) => setAssumedGrowth(Math.max(0, Math.min(20, num(e.target.value))))}
                className="w-11 px-1 py-0.5 text-center border rounded bg-white text-xs font-bold"
              />
              <span className="text-emerald-700">%</span>
            </div>

            <div className="flex items-center gap-1 text-xs bg-slate-100 px-2.5 py-1 rounded-full border border-slate-200">
              <span className="font-semibold text-slate-800">Assumed Orig. LVR (% of Purchase):</span>
              {[70, 75, 80, 85].map((pct) => (
                <button
                  key={pct}
                  onClick={() => setAssumedLvr(pct)}
                  className={`px-1.5 py-0.5 rounded-full text-[11px] font-bold ${
                    assumedLvr === pct ? 'bg-[#1A1A1A] text-[#FFD60A]' : 'bg-white text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {pct}%
                </button>
              ))}
              <input
                type="number"
                min={0}
                max={95}
                value={assumedLvr}
                onChange={(e) => setAssumedLvr(Math.max(0, Math.min(95, num(e.target.value))))}
                className="w-11 px-1 py-0.5 text-center border rounded bg-white text-xs font-bold"
              />
              <span className="text-slate-500">%</span>
            </div>
          </div>
        </div>
      </div>

      {toast && (
        <div className="no-print fixed bottom-5 right-5 z-50 bg-[#1A1A1A] text-[#FFD60A] px-4 py-2.5 rounded-lg shadow-xl text-xs font-semibold">
          {toast}
        </div>
      )}

      <div className="max-w-6xl mx-auto px-6 py-6 space-y-6">
        {/* STEP 1: CURRENT POSITION */}
        <section className={`print-sheet bg-white border border-slate-200 rounded-2xl p-6 ${step === 0 ? '' : 'hidden print:block'}`}>
          <div className="flex justify-between items-center border-b-2 border-[#FFD60A] pb-3 mb-5">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Step 1 · Current Position</div>
              <h2 className="text-2xl font-extrabold text-[#1A1A1A]">{household?.display_name}</h2>
            </div>
            <div className="text-right text-xs text-slate-500">
              <div>Prepared: {new Date().toISOString().slice(0, 10)}</div>
              <div>Consultant: {household?.consultant_name || 'Buyers Club'}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
            <div>
              <label className="block text-[11px] font-semibold mb-1">Person 1 Income ($)</label>
              <MoneyInput value={fin.p1_income} onChange={(v) => setFin({ ...fin, p1_income: v || 0 })} className="w-full px-2.5 py-1.5 text-sm border rounded-lg" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">Person 2 Income ($)</label>
              <MoneyInput value={fin.p2_income} onChange={(v) => setFin({ ...fin, p2_income: v || 0 })} className="w-full px-2.5 py-1.5 text-sm border rounded-lg" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">Cash / Offset Savings ($)</label>
              <MoneyInput value={fin.savings} onChange={(v) => setFin({ ...fin, savings: v || 0 })} className="w-full px-2.5 py-1.5 text-sm border rounded-lg" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">Living Costs ($/mo)</label>
              <MoneyInput value={fin.living_monthly} onChange={(v) => setFin({ ...fin, living_monthly: v || 0 })} className="w-full px-2.5 py-1.5 text-sm border rounded-lg" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">Credit Card Limits ($)</label>
              <MoneyInput value={fin.card_limits} onChange={(v) => setFin({ ...fin, card_limits: v || 0 })} className="w-full px-2.5 py-1.5 text-sm border rounded-lg" />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-bold text-[#1A1A1A]">
                Active Properties ({props.length} loaded from Source of Truth)
              </h3>
              <div className="text-[11px] text-slate-500">
                Tick <strong>Use Equity</strong> to include or ring-fence any property · Assumed LVR is applied to <strong>Purchase Price</strong> when Actual Loan is blank.
              </div>
            </div>
            <button
              onClick={() => setShowAddProp((s) => !s)}
              className="no-print px-3.5 py-1.5 rounded-full text-xs font-bold bg-[#1A1A1A] text-[#FFD60A] hover:bg-neutral-800"
            >
              {showAddProp ? '✕ Cancel' : '+ Add Property (PPOR / External)'}
            </button>
          </div>

          {/* Add PPOR / External Property Form */}
          {showAddProp && (
            <div className="no-print bg-amber-50/70 border border-amber-200 rounded-xl p-4 mb-4">
              <div className="text-xs font-bold text-slate-900 mb-2.5">
                Add Client PPOR or External Property (saved to Source of Truth as <code>purchased_through_bc = FALSE</code> — never affects BC Year Wrapped)
              </div>
              <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5 items-end">
                <div className="col-span-2">
                  <label className="block text-[10px] font-semibold mb-0.5">Property Address *</label>
                  <input
                    value={newProp.property_address}
                    onChange={(e) => setNewProp({ ...newProp, property_address: e.target.value })}
                    placeholder="e.g. 12 Main St, Brisbane QLD 4000"
                    className="w-full px-2.5 py-1.5 text-xs border rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold mb-0.5">Property Use</label>
                  <select
                    value={newProp.property_use}
                    onChange={(e) => setNewProp({ ...newProp, property_use: e.target.value as any })}
                    className="w-full px-2 py-1.5 text-xs border rounded-lg bg-white font-semibold"
                  >
                    <option value="PPOR">PPOR (Home)</option>
                    <option value="Investment">External Investment</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold mb-0.5">Purchasing Type</label>
                  <select
                    value={newProp.entity_type}
                    onChange={(e) => setNewProp({ ...newProp, entity_type: e.target.value as any })}
                    className="w-full px-2 py-1.5 text-xs border rounded-lg bg-white"
                  >
                    {ENTITIES.map((ent) => <option key={ent} value={ent}>{ent}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold mb-0.5">State</label>
                  <select
                    value={newProp.state}
                    onChange={(e) => setNewProp({ ...newProp, state: e.target.value })}
                    className="w-full px-2 py-1.5 text-xs border rounded-lg bg-white"
                  >
                    {STATES.map((s) => <option key={s}>{s}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold mb-0.5">Year Bought</label>
                  <input
                    value={newProp.milestone_date}
                    onChange={(e) => setNewProp({ ...newProp, milestone_date: e.target.value })}
                    placeholder="e.g. 2021"
                    className="w-full px-2 py-1.5 text-xs border rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold mb-0.5">Purchase Price ($)</label>
                  <MoneyInput value={newProp.purchase_price} onChange={(v) => setNewProp({ ...newProp, purchase_price: v })} className="w-full px-2 py-1.5 text-xs border rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold mb-0.5">Current Value ($)</label>
                  <MoneyInput value={newProp.value_mid} onChange={(v) => setNewProp({ ...newProp, value_mid: v })} className="w-full px-2 py-1.5 text-xs border rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold mb-0.5">Loan Balance ($)</label>
                  <MoneyInput value={newProp.loan_balance} onChange={(v) => setNewProp({ ...newProp, loan_balance: v })} className="w-full px-2 py-1.5 text-xs border rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold mb-0.5">Rent ($/wk)</label>
                  <MoneyInput value={newProp.current_rent_pw} onChange={(v) => setNewProp({ ...newProp, current_rent_pw: v })} className="w-full px-2 py-1.5 text-xs border rounded-lg bg-white" />
                </div>
                <div className="col-span-2">
                  <button
                    onClick={addExternalProperty}
                    className="w-full px-4 py-1.5 rounded-lg bg-slate-900 text-[#FFD60A] text-xs font-bold hover:bg-slate-800"
                  >
                    Save Property to Source of Truth
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b-2 border-[#1A1A1A] text-[11px] text-slate-600 text-left">
                  <th className="py-2 pr-2 text-center">Use Equity</th>
                  <th className="py-2 pr-2">Property Address</th>
                  <th className="py-2 pr-2">Use / Type</th>
                  <th className="py-2 pr-2 text-right">Purchase ($)</th>
                  <th className="py-2 pr-2 text-right">Actual Value ($)</th>
                  <th className="py-2 pr-2 text-right">Growth %</th>
                  <th className="py-2 pr-2 text-right">Actual Loan ($)</th>
                  <th className="py-2 pr-2 text-right">Orig. LVR %</th>
                  <th className="py-2 text-right">Rent ($/wk)</th>
                </tr>
              </thead>
              <tbody>
                {enriched.map((p, idx) => (
                  <tr key={p.deal_id} className={`border-b border-slate-200 ${p.isSmsf ? 'bg-purple-50/40' : p.use === 'PPOR' ? 'bg-amber-50/40' : ''}`}>
                    <td className="py-2 pr-2 text-center">
                      <input
                        type="checkbox"
                        checked={!p.isRingFenced}
                        disabled={p.isSmsf}
                        title={p.isSmsf ? 'SMSF equity is legally ring-fenced' : 'Include or ring-fence this property from Usable Equity'}
                        onChange={(e) => updateProp(idx, { includeEquity: e.target.checked })}
                        className="w-4 h-4 accent-emerald-600 cursor-pointer disabled:opacity-40"
                      />
                    </td>
                    <td className="py-2 pr-2">
                      <div className="font-semibold text-[#1A1A1A] flex items-center gap-1.5 flex-wrap">
                        {p.use === 'PPOR' && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-extrabold bg-orange-500 text-white">PPOR</span>
                        )}
                        {!p.purchased_through_bc && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-slate-200 text-slate-700">External</span>
                        )}
                        <span>{p.address}</span>
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {p.status} · {p.date || 'Date TBC'}{p.entity_name ? ` · ${p.entity_name}` : ''}
                      </div>
                    </td>
                    <td className="py-2 pr-2 space-y-1">
                      <select
                        value={p.entity_type}
                        onChange={(e) => updateProp(idx, { entity_type: e.target.value as PurchasingType })}
                        className={`block w-36 px-1.5 py-0.5 border rounded text-[11px] font-semibold ${ENTITY_BADGE[p.entity_type]}`}
                      >
                        {ENTITIES.map((ent) => <option key={ent} value={ent}>{ent}</option>)}
                      </select>
                      <select
                        value={p.use}
                        onChange={(e) => updateProp(idx, { use: e.target.value as any })}
                        className="block w-36 px-1.5 py-0.5 border rounded text-[10px] bg-white"
                      >
                        <option value="Investment">Investment</option>
                        <option value="PPOR">PPOR (Home)</option>
                      </select>
                    </td>
                    <td className="py-2 pr-2 text-right tabular-nums font-medium">{fmt$(p.price)}</td>
                    <td className="py-2 pr-2 text-right">
                      <MoneyInput
                        value={p.actualValue}
                        placeholder={`Est. ${Math.round(p.value).toLocaleString('en-AU')}`}
                        onChange={(v) => updateProp(idx, { actualValue: v, val_source: v != null ? 'Consultant entered' : '' })}
                        className="w-24 px-2 py-1 border rounded text-right bg-white placeholder:text-emerald-700/70"
                      />
                    </td>
                    <td className="py-2 pr-2 text-right whitespace-nowrap">
                      {p.isEstimatedVal ? (
                        <div className="inline-flex items-center gap-0.5">
                          <input
                            type="number"
                            min={0}
                            max={20}
                            step={0.5}
                            value={p.customGrowth ?? assumedGrowth}
                            onChange={(e) => updateProp(idx, { customGrowth: num(e.target.value) })}
                            className="w-11 px-1 py-0.5 border rounded text-right text-[11px] bg-emerald-50 font-semibold"
                          />
                          <span className="text-[10px] text-emerald-700">%</span>
                        </div>
                      ) : (
                        <span className="font-semibold text-emerald-700 tabular-nums">+{p.growthPct.toFixed(0)}%</span>
                      )}
                    </td>
                    <td className="py-2 pr-2 text-right">
                      <MoneyInput
                        value={p.actualLoan}
                        placeholder={`Est. ${Math.round(p.loan).toLocaleString('en-AU')}`}
                        onChange={(v) => updateProp(idx, { actualLoan: v })}
                        className="w-24 px-2 py-1 border rounded text-right bg-white placeholder:text-slate-400"
                      />
                    </td>
                    <td className="py-2 pr-2 text-right whitespace-nowrap">
                      {p.isAssumedLoan ? (
                        <div className="inline-flex items-center gap-0.5">
                          <input
                            type="number"
                            min={0}
                            max={95}
                            value={p.customLvr ?? assumedLvr}
                            onChange={(e) => updateProp(idx, { customLvr: num(e.target.value) })}
                            className="w-11 px-1 py-0.5 border rounded text-right text-[11px] bg-amber-50 font-semibold"
                            title="Assumed Orig. LVR (% of Purchase Price)"
                          />
                          <span className="text-[10px] text-amber-700">%</span>
                        </div>
                      ) : (
                        <span className="font-semibold text-slate-700 tabular-nums">{p.actualLvrPct.toFixed(0)}%</span>
                      )}
                    </td>
                    <td className="py-2 text-right">
                      <MoneyInput value={p.rent} onChange={(v) => updateProp(idx, { rent: v || 0, rent_source: 'Consultant entered' })} className="w-16 px-1.5 py-1 border rounded text-right bg-white" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* STEP 2: VISUAL PERFORMANCE, LVR & FLEXIBLE RING-FENCING */}
        <section className={`print-sheet bg-white border border-slate-200 rounded-2xl p-6 ${step === 1 ? '' : 'hidden print:block'}`}>
          <div className="flex flex-wrap justify-between items-end border-b-2 border-[#FFD60A] pb-3 mb-5 gap-2">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Step 2 · Performance, LVR &amp; Equity Breakdown</div>
              <h2 className="text-2xl font-extrabold text-[#1A1A1A]">Portfolio Equity &amp; Purchasing Structure</h2>
            </div>
            <div className="text-xs text-slate-500">
              Portfolio LVR: <strong className="text-slate-900">{totals.portfolioLvr.toFixed(1)}%</strong> · Assumed Orig. LVR: <strong>{assumedLvr}% of Purchase</strong>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
            <div className="bg-[#1A1A1A] text-white rounded-xl p-3.5">
              <div className="text-[11px] text-neutral-400">Total Portfolio Value</div>
              <div className="text-xl font-black text-[#FFD60A] mt-0.5">{fmt$(totals.value)}</div>
              <div className="text-[11px] text-neutral-400">Purchased: {fmt$(totals.purchase)}</div>
            </div>
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5">
              <div className="text-[11px] text-emerald-800 font-semibold">Selected Usable Equity (@ 80%)</div>
              <div className="text-xl font-black text-emerald-800 mt-0.5">{fmt$(totals.usableEquity)}</div>
              <div className="text-[11px] text-emerald-700">Personal + Trust or Company (selected)</div>
            </div>
            <div className="bg-purple-50 border border-purple-200 rounded-xl p-3.5">
              <div className="text-[11px] text-purple-900 font-semibold">Ring-Fenced Equity (SMSF / Excluded)</div>
              <div className="text-xl font-black text-purple-900 mt-0.5">{fmt$(totals.ringFencedEquity)}</div>
              <div className="text-[11px] text-purple-700">
                {totals.ringFencedCount} ring-fenced prop{totals.ringFencedCount === 1 ? '' : 's'} ({totals.smsfCount} SMSF)
              </div>
            </div>
            <div className="bg-slate-100 rounded-xl p-3.5">
              <div className="text-[11px] text-slate-600">Total Net Equity</div>
              <div className="text-xl font-black text-slate-900 mt-0.5">{fmt$(totals.equity)}</div>
              <div className="text-[11px] text-slate-500">Total Debt: {fmt$(totals.debt)} ({totals.portfolioLvr.toFixed(0)}% LVR)</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 mb-6">
            <div className="lg:col-span-2 border border-slate-200 rounded-xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Loan vs Equity per Property (80% LVR Ceiling)
                </h3>
                <div className="flex items-center gap-3 text-[10px] text-slate-600">
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-slate-800 inline-block" /> Loan</span>
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> Usable (&lt;80%)</span>
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-[#FFD60A] inline-block" /> 20% Buffer</span>
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-purple-500 inline-block" /> Ring-Fenced</span>
                </div>
              </div>

              <div className="space-y-2.5">
                {enriched.map((p, idx) => {
                  const val = Math.max(1, p.value);
                  const loanPct = Math.min(100, (p.loan / val) * 100);
                  const usablePct = p.isRingFenced ? 0 : Math.max(0, Math.min(80 - loanPct, (p.usableEquity / val) * 100));
                  const remPct = Math.max(0, 100 - loanPct - usablePct);
                  return (
                    <div key={p.deal_id} className="text-xs">
                      <div className="flex justify-between items-center mb-1 gap-2">
                        <div className="truncate font-semibold text-slate-800 flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={!p.isRingFenced}
                            disabled={p.isSmsf}
                            onChange={(e) => updateProp(idx, { includeEquity: e.target.checked })}
                            className="no-print w-3.5 h-3.5 accent-emerald-600 cursor-pointer disabled:opacity-40"
                            title="Toggle equity ring-fence for this property"
                          />
                          {p.use === 'PPOR' && (
                            <span className="px-1.5 py-0.2 rounded text-[9px] font-extrabold bg-orange-500 text-white">PPOR</span>
                          )}
                          <span className={`px-1.5 py-0.2 rounded text-[9px] font-bold border ${ENTITY_BADGE[p.entity_type]}`}>
                            {p.entity_type}
                          </span>
                          <span className="truncate">{p.address}</span>
                        </div>
                        <div className="whitespace-nowrap tabular-nums text-[11px] text-slate-600">
                          <strong>{fmtK(p.value)}</strong> · LVR {p.actualLvrPct.toFixed(0)}%{p.isAssumedLoan ? ' (est)' : ''}
                        </div>
                      </div>
                      <div className="relative h-4 w-full bg-slate-100 rounded-md overflow-hidden flex">
                        <div style={{ width: `${loanPct}%` }} className="bg-slate-800 h-full" />
                        {!p.isRingFenced && usablePct > 0 && (
                          <div style={{ width: `${usablePct}%` }} className="bg-emerald-500 h-full" />
                        )}
                        <div style={{ width: `${remPct}%` }} className={`${p.isRingFenced ? 'bg-purple-400' : 'bg-[#FFD60A]'} h-full`} />
                        <div className="absolute top-0 bottom-0 left-[80%] w-0.5 bg-red-500/80" />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-4">
              <div className="border border-slate-200 rounded-xl p-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-3">
                  By Purchasing Type (Click to Ring-Fence)
                </h3>
                <div className="space-y-2.5">
                  {totals.byEntity.map((e) => {
                    const share = totals.value > 0 ? (e.value / totals.value) * 100 : 0;
                    return (
                      <div key={e.entity} className="text-xs">
                        <div className="flex justify-between items-center mb-1">
                          <span className="font-semibold flex items-center gap-1.5">
                            <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold border ${ENTITY_BADGE[e.entity]}`}>
                              {e.entity}
                            </span>
                            <span className="text-slate-500">({e.count})</span>
                          </span>
                          {e.entity !== 'SMSF' && (
                            <button
                              onClick={() => toggleTypeEquity(e.entity)}
                              className="no-print text-[10px] font-semibold underline text-slate-600 hover:text-slate-900"
                            >
                              {e.anyIncluded ? 'Ring-fence all' : 'Include all'}
                            </button>
                          )}
                        </div>
                        <div className="flex justify-between text-[11px] mb-1">
                          <span className="text-slate-500">{share.toFixed(0)}% of portfolio</span>
                          <span className="tabular-nums font-bold">{fmtK(e.value)}</span>
                        </div>
                        <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            style={{ width: `${share}%` }}
                            className={`h-full ${e.entity === 'SMSF' ? 'bg-purple-500' : e.entity === 'Trust or Company' ? 'bg-blue-500' : 'bg-slate-800'}`}
                          />
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          {e.entity === 'SMSF'
                            ? `Ring-fenced equity: ${fmt$(e.equity)} (SMSF cannot extract)`
                            : `Selected usable @ 80%: ${fmt$(e.usable)}`}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl p-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-3">
                  State Diversification
                </h3>
                <div className="space-y-2">
                  {totals.byState.map((s) => {
                    const share = totals.value > 0 ? (s.value / totals.value) * 100 : 0;
                    return (
                      <div key={s.state} className="text-xs">
                        <div className="flex justify-between mb-0.5">
                          <span className="font-bold text-slate-800">{s.state} <span className="font-normal text-slate-400">({s.count})</span></span>
                          <span className="tabular-nums">{fmtK(s.value)} ({share.toFixed(0)}%)</span>
                        </div>
                        <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                          <div style={{ width: `${share}%` }} className="h-full bg-[#FFD60A]" />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-200 text-[11px] text-slate-600 text-left">
                  <th className="p-2.5">Property</th>
                  <th className="p-2.5">Purchasing Type</th>
                  <th className="p-2.5 text-right">Purchase</th>
                  <th className="p-2.5 text-right">Value (Source)</th>
                  <th className="p-2.5 text-right">Loan (LVR)</th>
                  <th className="p-2.5 text-right">Net Equity</th>
                  <th className="p-2.5 text-right">Usable @ 80%</th>
                  <th className="p-2.5 text-right">Growth</th>
                </tr>
              </thead>
              <tbody>
                {enriched.map((p) => (
                  <tr key={p.deal_id} className={`border-b border-slate-100 ${p.isSmsf ? 'bg-purple-50/40' : p.use === 'PPOR' ? 'bg-amber-50/40' : ''}`}>
                    <td className="p-2.5">
                      <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                        {p.use === 'PPOR' && <span className="px-1.5 py-0.2 rounded text-[9px] font-extrabold bg-orange-500 text-white">PPOR</span>}
                        <span>{p.address}</span>
                      </div>
                      <div className="text-[10px] text-slate-500">{p.status} · {p.date || 'Active'}</div>
                    </td>
                    <td className="p-2.5">
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${ENTITY_BADGE[p.entity_type]}`}>
                        {p.entity_type}
                      </span>
                    </td>
                    <td className="p-2.5 text-right tabular-nums">{fmt$(p.price)}</td>
                    <td className="p-2.5 text-right tabular-nums">
                      <div className="font-bold">{fmt$(p.value)}</div>
                      <div className={`text-[10px] ${p.isEstimatedVal ? 'text-emerald-700' : 'text-slate-400'}`}>{p.effValSource}</div>
                    </td>
                    <td className="p-2.5 text-right tabular-nums">
                      <div>{fmt$(p.loan)}</div>
                      <div className={`text-[10px] ${p.isAssumedLoan ? 'text-amber-700' : 'text-slate-400'}`}>
                        {p.actualLvrPct.toFixed(0)}%{p.isAssumedLoan ? ' est.' : ' actual'}
                      </div>
                    </td>
                    <td className="p-2.5 text-right tabular-nums font-semibold">{fmt$(p.netEquity)}</td>
                    <td className="p-2.5 text-right tabular-nums">
                      {p.isRingFenced ? (
                        <span className="text-[10px] font-bold text-purple-800">{p.isSmsf ? 'SMSF Ring-fenced' : 'Excluded'}</span>
                      ) : (
                        <span className="font-bold text-emerald-700">{fmt$(p.usableEquity)}</span>
                      )}
                    </td>
                    <td className="p-2.5 text-right tabular-nums">
                      <div className={p.growth >= 0 ? 'font-bold text-emerald-700' : 'font-bold text-red-700'}>
                        {p.growth >= 0 ? '+' : ''}{fmt$(p.growth)}
                      </div>
                      <div className="text-[10px] text-slate-400">{p.growthPct >= 0 ? '+' : ''}{p.growthPct.toFixed(1)}%</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* STEP 3: HIGH-IMPACT PORTFOLIO SUMMARY & WEALTH-GAP CHART */}
        <section className={`print-sheet bg-white border border-slate-200 rounded-2xl p-6 ${step === 2 ? '' : 'hidden print:block'}`}>
          <div className="border-b-2 border-[#FFD60A] pb-3 mb-5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Step 3 · Portfolio Summary</div>
            <h2 className="text-2xl font-extrabold text-[#1A1A1A]">Your Portfolio Today &amp; 10-Year Wealth Trajectory</h2>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
            <div className="bg-[#1A1A1A] text-white rounded-2xl p-4">
              <div className="text-xs text-neutral-300">Total Portfolio Value</div>
              <div className="text-2xl font-black text-[#FFD60A] mt-1">{fmt$(totals.value)}</div>
              <div className="text-[11px] text-neutral-400">{props.length} active properties</div>
            </div>
            <div className="bg-[#FFD60A] text-[#1A1A1A] rounded-2xl p-4">
              <div className="text-xs font-semibold">Usable Equity (@ 80% LVR)</div>
              <div className="text-2xl font-black mt-1">{fmt$(totals.usableEquity)}</div>
              <div className="text-[11px]">
                Net: <strong>{fmt$(totals.equity)}</strong>{totals.ringFencedCount > 0 ? ` (excl. ${fmtK(totals.ringFencedEquity)} ring-fenced)` : ''}
              </div>
            </div>
            <div className="bg-slate-100 rounded-2xl p-4">
              <div className="text-xs text-slate-600">Total Capital Growth</div>
              <div className="text-2xl font-black text-emerald-700 mt-1">+{fmt$(totals.growth)}</div>
              <div className="text-[11px] text-slate-500">+{totals.growthPct.toFixed(1)}% vs purchase</div>
            </div>
            <div className="bg-slate-100 rounded-2xl p-4">
              <div className="text-xs text-slate-600">10-Year Wealth Uplift</div>
              <div className="text-2xl font-black text-amber-600 mt-1">+{fmtK(yr10Diff)}</div>
              <div className="text-[11px] text-slate-500">+{fmtK(yr10EqDiff)} extra net equity</div>
            </div>
          </div>

          {/* High-Impact Shaded Wealth-Gap Chart */}
          <div className="bg-gradient-to-b from-slate-50 to-white border border-slate-200 rounded-2xl p-5">
            <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
              <div>
                <h3 className="text-base font-extrabold text-[#1A1A1A]">
                  10-Year Wealth Gap: Standing Still vs Adding Your Next Property
                </h3>
                <div className="text-xs text-slate-500">
                  Illustrative at <strong>{fin.growth_rate}% p.a.</strong> compound growth · Next purchase modelled at <strong>{fmt$(nextBuy.price)}</strong>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span className="px-3 py-1 rounded-full bg-[#1A1A1A] text-[#FFD60A] text-xs font-extrabold">
                  +{fmt$(yr10Diff)} Extra Portfolio Value by Year 10
                </span>
                <div className="no-print flex items-center gap-1.5 text-xs">
                  <span>Growth:</span>
                  <input type="number" step="0.5" value={fin.growth_rate} onChange={(e) => setFin({ ...fin, growth_rate: num(e.target.value) })} className="w-14 px-2 py-0.5 border rounded bg-white font-bold" />
                  <span>%</span>
                </div>
              </div>
            </div>

            {(() => {
              const maxV = Math.max(1, ...totals.proj.map((p) => p.valAfter)) * 1.12;
              const xAt = (yr: number) => 75 + yr * 68;
              const yAt = (v: number) => 240 - (v / maxV) * 200;
              const beforePts = totals.proj.map((p) => `${xAt(p.yr)},${yAt(p.valBefore)}`).join(' ');
              const afterPts = totals.proj.map((p) => `${xAt(p.yr)},${yAt(p.valAfter)}`).join(' ');
              const gapPoly = [
                ...totals.proj.map((p) => `${xAt(p.yr)},${yAt(p.valAfter)}`),
                ...[...totals.proj].reverse().map((p) => `${xAt(p.yr)},${yAt(p.valBefore)}`),
              ].join(' ');
              const ticks = [0.25, 0.5, 0.75, 1].map((f) => maxV * f);
              return (
                <svg viewBox="0 0 820 275" className="w-full h-auto">
                  <defs>
                    <linearGradient id="bcGoldGap" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#FFD60A" stopOpacity="0.45" />
                      <stop offset="100%" stopColor="#FFD60A" stopOpacity="0.10" />
                    </linearGradient>
                  </defs>
                  {/* Y-axis Gridlines */}
                  {ticks.map((tv, i) => (
                    <g key={i}>
                      <line x1="75" y1={yAt(tv)} x2="765" y2={yAt(tv)} stroke="#E5E7EB" strokeDasharray="3 3" />
                      <text x="66" y={yAt(tv) + 4} fontSize="11" fill="#64748B" textAnchor="end">{fmtK(tv)}</text>
                    </g>
                  ))}
                  <line x1="75" y1="240" x2="765" y2="240" stroke="#94A3B8" strokeWidth="1.5" />

                  {/* Shaded Wealth Gap */}
                  <polygon points={gapPoly} fill="url(#bcGoldGap)" />

                  {/* Lines */}
                  <polyline fill="none" stroke="#1A1A1A" strokeWidth="3.5" points={beforePts} />
                  <polyline fill="none" stroke="#D97706" strokeWidth="4" points={afterPts} />

                  {/* Callout Dots & Labels at Year 0, 5, 10 */}
                  {[0, 5, 10].map((yr) => {
                    const pt = totals.proj[yr];
                    if (!pt) return null;
                    return (
                      <g key={yr}>
                        <circle cx={xAt(yr)} cy={yAt(pt.valAfter)} r="5.5" fill="#D97706" stroke="#fff" strokeWidth="2" />
                        <text x={xAt(yr)} y={yAt(pt.valAfter) - 10} fontSize="11" fontWeight="800" fill="#B45309" textAnchor="middle">
                          {fmtK(pt.valAfter)}
                        </text>
                        <circle cx={xAt(yr)} cy={yAt(pt.valBefore)} r="5" fill="#1A1A1A" stroke="#fff" strokeWidth="2" />
                        <text x={xAt(yr)} y={yAt(pt.valBefore) + 18} fontSize="11" fontWeight="700" fill="#1A1A1A" textAnchor="middle">
                          {fmtK(pt.valBefore)}
                        </text>
                      </g>
                    );
                  })}

                  {totals.proj.filter((_, i) => i % 2 === 0).map((p) => (
                    <text key={p.yr} x={xAt(p.yr)} y="262" fontSize="11" fontWeight="600" fill="#475569" textAnchor="middle">
                      Year {p.yr}
                    </text>
                  ))}
                </svg>
              );
            })()}
          </div>
        </section>

        {/* STEP 4: WHAT NEXT & BEFORE/AFTER COMPARISON */}
        <section className={`print-sheet bg-white border border-slate-200 rounded-2xl p-6 ${step === 3 ? '' : 'hidden print:block'}`}>
          <div className="border-b-2 border-[#FFD60A] pb-3 mb-5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Step 4 · What Next &amp; Before / After</div>
            <h2 className="text-2xl font-extrabold text-[#1A1A1A]">Next Purchase Capacity &amp; Before / After</h2>
          </div>

          <div className="no-print grid grid-cols-2 md:grid-cols-4 gap-3 mb-5 bg-[#F8F4E8] p-4 rounded-xl border border-[#ECE6D2]">
            <div>
              <label className="block text-[11px] font-semibold mb-1">Next Purchase State</label>
              <select value={nextBuy.state} onChange={(e) => setNextBuy({ ...nextBuy, state: e.target.value })} className="w-full px-2 py-1.5 text-sm border rounded-lg bg-white">
                {STATES.map((s) => <option key={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">Target Price ($)</label>
              <MoneyInput value={nextBuy.price} onChange={(v) => setNextBuy({ ...nextBuy, price: v || 0 })} className="w-full px-2 py-1.5 text-sm border rounded-lg bg-white" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">Est. Rent ($/wk)</label>
              <MoneyInput value={nextBuy.rent} onChange={(v) => setNextBuy({ ...nextBuy, rent: v || 0 })} className="w-full px-2 py-1.5 text-sm border rounded-lg bg-white" />
            </div>
            <div className="flex flex-col justify-end">
              <div className={`px-3 py-1.5 rounded-lg text-xs font-bold text-center ${totals.canProceed ? 'bg-emerald-100 text-emerald-900' : 'bg-amber-100 text-amber-900'}`}>
                {totals.canProceed ? '✓ Indicative Capacity Supports Purchase' : '⚠ Check Cash / Borrowing Room'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 mb-5">
            <div className="bg-slate-100 rounded-xl p-3">
              <div className="text-[11px] text-slate-500">Est. Borrowing Room (Non-SMSF)</div>
              <div className="text-xl font-extrabold text-[#1A1A1A]">{fmt$(totals.borrowRoom)}</div>
            </div>
            <div className="bg-slate-100 rounded-xl p-3">
              <div className="text-[11px] text-slate-500">Available Funds (Cash + Selected Usable Equity)</div>
              <div className="text-xl font-extrabold text-[#1A1A1A]">{fmt$(totals.availableFunds)}</div>
            </div>
            <div className="bg-slate-100 rounded-xl p-3">
              <div className="text-[11px] text-slate-500">Est. Funds Needed (12% + {nextBuy.state} Duty {fmt$(totals.duty)})</div>
              <div className="text-xl font-extrabold text-[#1A1A1A]">{fmt$(totals.cashNeeded)}</div>
            </div>
          </div>

          <table className="w-full text-sm border-collapse mb-6">
            <thead>
              <tr className="border-b-2 border-[#1A1A1A]">
                <th className="py-2.5 px-3 text-left">Metric</th>
                <th className="py-2.5 px-3 text-right">Today (Before)</th>
                <th className="py-2.5 px-3 text-right bg-[#FFF6C2]">With Next Property (After)</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-slate-200">
                <td className="py-2.5 px-3 font-semibold">Active Properties</td>
                <td className="py-2.5 px-3 text-right tabular-nums">{props.length}</td>
                <td className="py-2.5 px-3 text-right tabular-nums font-bold bg-[#FFF6C2]">{props.length + 1}</td>
              </tr>
              <tr className="border-b border-slate-200">
                <td className="py-2.5 px-3 font-semibold">Portfolio Value Today</td>
                <td className="py-2.5 px-3 text-right tabular-nums">{fmt$(totals.value)}</td>
                <td className="py-2.5 px-3 text-right tabular-nums font-bold bg-[#FFF6C2]">{fmt$(totals.value + num(nextBuy.price))}</td>
              </tr>
              <tr className="border-b border-slate-200">
                <td className="py-2.5 px-3 font-semibold">Weekly Rental Income</td>
                <td className="py-2.5 px-3 text-right tabular-nums">{fmt$(totals.rentPw)}/wk</td>
                <td className="py-2.5 px-3 text-right tabular-nums font-bold bg-[#FFF6C2]">{fmt$(totals.rentPw + num(nextBuy.rent))}/wk</td>
              </tr>
              <tr className="border-b border-slate-200">
                <td className="py-2.5 px-3 font-semibold">Projected Portfolio Value (Year 10 @ {fin.growth_rate}%)</td>
                <td className="py-2.5 px-3 text-right tabular-nums">{fmt$(totals.proj[10]?.valBefore || 0)}</td>
                <td className="py-2.5 px-3 text-right tabular-nums font-bold bg-[#FFF6C2]">{fmt$(totals.proj[10]?.valAfter || 0)}</td>
              </tr>
              <tr>
                <td className="py-2.5 px-3 font-semibold">Projected Net Equity (Year 10)</td>
                <td className="py-2.5 px-3 text-right tabular-nums">{fmt$(totals.proj[10]?.eqBefore || 0)}</td>
                <td className="py-2.5 px-3 text-right tabular-nums font-bold bg-[#FFF6C2]">{fmt$(totals.proj[10]?.eqAfter || 0)}</td>
              </tr>
            </tbody>
          </table>

          <div className="bg-[#1A1A1A] text-neutral-300 text-[11px] rounded-xl p-3 text-center">
            {DISCLAIMER}
          </div>
        </section>

        {/* Bottom Step Nav */}
        <div className="no-print flex justify-between pt-2">
          <button
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            disabled={step === 0}
            className="px-4 py-2 rounded-full text-xs font-semibold border border-slate-300 bg-white disabled:opacity-40"
          >
            ← Previous Step
          </button>
          <button
            onClick={() => setStep((s) => Math.min(3, s + 1))}
            disabled={step === 3}
            className="px-5 py-2 rounded-full text-xs font-bold bg-[#1A1A1A] text-white disabled:opacity-40"
          >
            Next Step →
          </button>
        </div>
      </div>
    </div>
  );
}
