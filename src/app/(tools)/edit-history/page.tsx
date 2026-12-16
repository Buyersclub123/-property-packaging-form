'use client';

import { useEffect, useState } from 'react';
import TopNavBar from '@/components/portal/TopNavBar';
import BackLink from '@/components/BackLink';
import type { HistoryRow } from '@/lib/editHistory';

// Edit history (JT 15/12): who changed what and when, newest first, in Sydney time. Read-only.
// Status (JT 16/12): Requested (reached the tool, still being tried), Saved (GHL accepted it), Failed (with the reason).

const TIMERS = new Set(['Nightly timer', 'Link sweep timer']);
const SHORT = 90;
const STATUS_STYLE: Record<HistoryRow['status'], string> = {
  Requested: 'bg-amber-100 text-amber-800',
  Saved: 'bg-green-100 text-green-800',
  Failed: 'bg-red-100 text-red-800',
};

type Filters = { status: string; person: string; opportunity: string; address: string; recordId: string; field: string; from: string; to: string; repeats: boolean; opp: string };
const EMPTY: Filters = { status: '', person: '', opportunity: '', address: '', recordId: '', field: '', from: '', to: '', repeats: false, opp: '' };

const sydneyTime = (iso: string) =>
  new Date(iso).toLocaleString('en-AU', { timeZone: 'Australia/Sydney', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });

function Value({ text, muted }: { text: string; muted?: boolean }) {
  const [open, setOpen] = useState(false);
  const long = text.length > SHORT;
  return (
    <span
      className={`${muted ? 'text-gray-400' : ''} ${long ? 'cursor-pointer' : ''} whitespace-pre-wrap break-words`}
      title={long && !open ? 'Click to show the full text' : undefined}
      onClick={() => long && setOpen(!open)}
    >
      {long && !open ? `${text.slice(0, SHORT)}…` : text}
    </span>
  );
}

function Who({ row }: { row: HistoryRow }) {
  if (!row.automation) return <span className={row.whoEmail ? '' : 'text-gray-400'}>{row.who}</span>;
  return (
    <span className="text-purple-700">
      Automation: {row.automation}
      <br />
      <span className="text-[11px] text-gray-500">{TIMERS.has(row.who) ? row.who : row.whoEmail ? `from ${row.who}'s save` : 'from a save with no login'}</span>
    </span>
  );
}

function Status({ row }: { row: HistoryRow }) {
  return (
    <div className="min-w-[90px] max-w-[220px]">
      <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[row.status]}`}>{row.status}</span>
      {row.statusNote && <div className="mt-0.5 text-[11px] text-gray-500"><Value text={row.statusNote} /></div>}
    </div>
  );
}

export default function EditHistoryPage() {
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [query, setQuery] = useState<Filters | null>(null);
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [total, setTotal] = useState(0);
  const [people, setPeople] = useState<string[]>([]);
  const [fields, setFields] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showInfo, setShowInfo] = useState(true);
  useEffect(() => {
    if (localStorage.getItem('editHistoryInfoHidden') === '1') setShowInfo(false);
  }, []);
  const toggleInfo = (show: boolean) => {
    setShowInfo(show);
    localStorage.setItem('editHistoryInfoHidden', show ? '0' : '1');
  };

  useEffect(() => {
    const opp = new URLSearchParams(window.location.search).get('opp') || '';
    setFilters({ ...EMPTY, opp });
  }, []);

  // Typed filters wait until typing pauses.
  useEffect(() => {
    const t = setTimeout(() => setQuery(filters), 400);
    return () => clearTimeout(t);
  }, [filters]);

  const load = async (q: Filters, offset: number) => {
    setLoading(true);
    setError('');
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v && k !== 'repeats') params.set(k, String(v));
    if (q.repeats) params.set('repeats', '1');
    params.set('offset', String(offset));
    try {
      const res = await fetch(`/api/edit-history?${params}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setRows((prev) => (offset ? [...prev, ...data.rows] : data.rows));
      setTotal(data.total);
      setPeople(data.people);
      setFields(data.fields);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      if (!offset) setRows([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (query) load(query, 0);
  }, [query]);

  const set = (k: keyof Filters, v: string | boolean) => setFilters((f) => ({ ...f, [k]: v }));
  const deal = filters.opp ? rows[0] : null;
  const input = 'w-full rounded border border-gray-300 px-2 py-1 text-[13px]';
  const box = (label: string, el: React.ReactNode) => (
    <label className="block min-w-[140px] flex-1 text-[11px] text-gray-500">
      {label}
      {el}
    </label>
  );

  return (
    <div className="min-h-screen bg-gray-50">
      <TopNavBar />
      <main className="px-6 py-4 text-[13px] text-gray-800">
        <div className="mb-3 flex items-center gap-4">
          <BackLink fallback="/team/resources/new-initiatives" />
          <h1 className="whitespace-nowrap text-xl font-semibold">Edit history</h1>
          {showInfo ? (
            <div className="flex flex-1 items-start gap-3 rounded border border-amber-300 bg-amber-50 px-3 py-1.5 text-[12px]">
              <div className="flex-1">
                Shows changes saved through CTRT and the tool&apos;s own automations, newest first.{' '}
                <b>Changes made directly in GHL are not shown here.</b> Times are Sydney time.{' '}
                Status: <b>Requested</b> = reached the tool and still being sent to GHL; <b>Saved</b> = GHL accepted it; <b>Failed</b> = not saved, with the reason.
              </div>
              <button className="whitespace-nowrap text-[12px] text-blue-600 hover:underline" onClick={() => toggleInfo(false)}>Hide</button>
            </div>
          ) : (
            <button className="mt-1 text-[12px] text-blue-600 hover:underline" onClick={() => toggleInfo(true)}>About this page</button>
          )}
        </div>

        <div className="mb-3 flex flex-wrap gap-3 rounded border border-gray-200 bg-white p-3">
          {box('Status', (
            <select className={input} value={filters.status} onChange={(e) => set('status', e.target.value)}>
              <option value="">All</option>
              <option value="Requested">Requested</option>
              <option value="Saved">Saved</option>
              <option value="Failed">Failed</option>
            </select>
          ))}
          {box('Person', (
            <select className={input} value={filters.person} onChange={(e) => set('person', e.target.value)}>
              <option value="">All</option>
              {people.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          ))}
          {box('Opportunity name', <input className={input} value={filters.opportunity} onChange={(e) => set('opportunity', e.target.value)} placeholder="Any" />)}
          {box('Property address', <input className={input} value={filters.address} onChange={(e) => set('address', e.target.value)} placeholder="Any" />)}
          {box('Record ID', <input className={input} value={filters.recordId} onChange={(e) => set('recordId', e.target.value)} placeholder="Any" />)}
          {box('Field', (
            <select className={input} value={filters.field} onChange={(e) => set('field', e.target.value)}>
              <option value="">All</option>
              {fields.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          ))}
          {box('From', <input type="date" className={input} value={filters.from} onChange={(e) => set('from', e.target.value)} />)}
          {box('To', <input type="date" className={input} value={filters.to} onChange={(e) => set('to', e.target.value)} />)}
          <label className="flex items-end gap-1 pb-1 text-[12px] text-gray-600">
            <input type="checkbox" checked={filters.repeats} onChange={(e) => set('repeats', e.target.checked)} />
            Show repeat saves (same value saved again)
          </label>
        </div>

        {filters.opp && (
          <div className="mb-3 flex items-center justify-between rounded border border-gray-200 bg-white px-3 py-2">
            <div>
              <b className="text-[15px]">{deal?.opportunityName || 'This deal'}</b>
              {deal?.propertyAddress ? <> · {deal.propertyAddress}</> : null}
              <span className="ml-2 text-[11px] text-gray-500">Opportunity ID {filters.opp}{deal?.recordId ? ` · Record ID ${deal.recordId}` : ''}</span>
            </div>
            <button className="text-[12px] text-blue-600 hover:underline" onClick={() => { set('opp', ''); window.history.replaceState(null, '', window.location.pathname); }}>
              Show all deals
            </button>
          </div>
        )}

        {error && <div className="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-red-700">Edit history could not be loaded: {error}</div>}
        <div className="mb-2 text-[12px] text-gray-500">{loading ? 'Loading…' : `Showing ${rows.length} of ${total} changes`}</div>

        <div className="overflow-x-auto rounded border border-gray-200 bg-white">
          <table className="w-full border-collapse">
            <thead>
              <tr className="bg-gray-100 text-left text-[12px]">
                {['When (Sydney)', 'Status', 'Who', 'Opportunity', 'Property address', 'Record ID', 'Field', 'Old value', 'New value', 'Report'].map((h) => (
                  <th key={h} className="whitespace-nowrap border-b border-gray-200 px-2 py-2">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-b border-gray-100 align-top">
                  <td className="whitespace-nowrap px-2 py-1.5">{sydneyTime(r.at)}</td>
                  <td className="px-2 py-1.5"><Status row={r} /></td>
                  <td className="px-2 py-1.5"><Who row={r} /></td>
                  <td className="px-2 py-1.5">
                    {r.opportunityId ? (
                      <a className="text-blue-600 hover:underline" href={`?opp=${encodeURIComponent(r.opportunityId)}`}>{r.opportunityName || r.opportunityId}</a>
                    ) : <span className="text-gray-400">(none)</span>}
                  </td>
                  <td className="px-2 py-1.5">{r.propertyAddress || <span className="text-gray-400">(not known)</span>}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-[11px] text-gray-600">{r.recordId || '-'}</td>
                  <td className="px-2 py-1.5">{r.field}</td>
                  <td className="max-w-[260px] px-2 py-1.5"><Value text={r.oldValue} muted /></td>
                  <td className="max-w-[260px] px-2 py-1.5"><Value text={r.newValue} /></td>
                  <td className="px-2 py-1.5">{r.report || <span className="text-gray-400">-</span>}</td>
                </tr>
              ))}
              {!loading && !rows.length && !error && (
                <tr><td colSpan={10} className="px-2 py-6 text-center text-gray-500">No changes match these filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {rows.length < total && (
          <button className="mt-3 rounded border border-gray-300 bg-white px-3 py-1 hover:bg-gray-100" disabled={loading} onClick={() => query && load(query, rows.length)}>
            {loading ? 'Loading…' : 'Show more'}
          </button>
        )}
        <p className="mt-2 text-[11px] text-gray-500">Long notes are shortened; click one to see the full text.</p>
      </main>
    </div>
  );
}
