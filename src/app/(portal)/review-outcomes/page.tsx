'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addDays, KIND_LABEL, MIN_YMD, NOTE_NEXT_ACTIONS, outcomeLabel, sydYmd, type ReviewData, type ReviewMeeting, type ReviewSettings } from '@/lib/reviewOutcomes/types';
import { demoData } from '@/lib/reviewOutcomes/demo';
import { meetingSourceTitle } from '@/lib/reviewOutcomes/meetingSource';
import MorePanel from '@/components/reviewOutcomes/MorePanel';
import ListsView from '@/components/reviewOutcomes/ListsView';
import SettingsView from '@/components/reviewOutcomes/SettingsView';
import StatsView from '@/components/reviewOutcomes/StatsView';
import SalesView from '@/components/reviewOutcomes/SalesView';
import { dmy, HelpDot, outcomeStyle, Stat, time, weekday } from '@/components/reviewOutcomes/ui';
import BackLink from '@/components/BackLink';
import AsAtRefresh, { asAtLabel } from '@/components/AsAtRefresh';
import { useLiveRefresh } from '@/lib/useLiveRefresh';

import { weekStart as statsWeekStart, WEEK_RULE } from '@/lib/reviewOutcomes/stats';

type Tab = 'day' | 'lists' | 'stats' | 'sales' | 'settings';

const GHL_NOTE_LABEL = "Posted to the client's contact notes (shows under the linked opportunity)";
const CONFIRM_TOAST = 'Demo: would put CONFIRMED in front of the GHL invite title (not written in demo)';
const who = (email: string | null) => (email ? email.split('@')[0].replace(/[._]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '');
const longDate = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const needsNextAction = (outcome: string | null) => /^cancelled$/i.test(outcome || '');

/** First non-blank line = the latest comment (Next Comment inserts at the top, as on CTRT). */
const latestLine = (note: string | null) => (note || '').split('\n').map((l) => l.trim()).find(Boolean) || '';

// Same as the CTRT "Latest Status Update" editor: title + x, textarea, "+ Next Comment", Done.
function NoteModal({ m, userName, onSave, onClose }: { m: ReviewMeeting; userName: string; onSave: (note: string | null, next: string | null) => void; onClose: () => void }) {
  const [next, setNext] = useState(m.noteNextAction || '');
  const [text, setText] = useState(m.note || '');
  const ta = useRef<HTMLTextAreaElement>(null);
  const showNext = needsNextAction(m.outcome);
  const done = () => onSave(text.trim() || null, showNext ? next || null : null);
  const nextComment = () => {
    const [, mm, dd] = sydYmd(Date.now()).split('-');
    const prefix = `${dd}/${mm} ${userName} - `;
    setText((cur) => (cur ? `${prefix}\n${cur}` : prefix));
    setTimeout(() => { const el = ta.current; if (el) { el.focus(); el.setSelectionRange(prefix.length, prefix.length); } }, 50);
  };
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50" onClick={onClose}>
      <div className="w-[700px] max-w-[90vw] rounded-lg border border-gray-300 bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Note">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-gray-900">Note - {m.contactName || '(no name)'} · {m.calendar} {longDate(m.ymd)}</h3>
          <button onClick={onClose} className="px-1 text-lg leading-none text-gray-500 hover:text-gray-900" aria-label="Close">x</button>
        </div>
        {showNext && (
          <select value={next} onChange={(e) => setNext(e.target.value)} className="mb-2 rounded border bg-white px-1 py-0.5 text-xs" aria-label="Next action">
            <option value="">Next action…</option>
            {NOTE_NEXT_ACTIONS.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        )}
        <textarea ref={ta} value={text} onChange={(e) => setText(e.target.value)} autoFocus aria-label="Note"
          className="h-80 w-full resize-y rounded border border-gray-300 bg-white p-3 text-sm text-gray-900 focus:border-blue-500 focus:outline-none" />
        <div className="mt-2 flex items-center justify-between gap-2">
          <button onClick={nextComment} className="shrink-0 whitespace-nowrap rounded bg-gray-200 px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-300">+ Next Comment ({userName})</button>
          <span className="min-w-0 flex-1 text-center text-[11px] text-gray-400">{GHL_NOTE_LABEL}</span>
          <button onClick={done} className="rounded bg-blue-600 px-3 py-1.5 text-xs text-white hover:bg-blue-500">Done</button>
        </div>
      </div>
    </div>
  );
}

function MeetingRow({ m, settings, canEdit, userName, won, onRecord, onMore, onConfirm, onTlc, onNote }: {
  m: ReviewMeeting;
  /** The contact's won / Settled opps; undefined = not read yet. */
  won?: string[];
  userName: string;
  settings: ReviewSettings;
  canEdit: boolean;
  onRecord: (m: ReviewMeeting, outcome: string | null, reason?: string | null) => void;
  onMore?: (m: ReviewMeeting) => void;
  onConfirm: (m: ReviewMeeting, on: boolean) => void;
  onTlc: (m: ReviewMeeting, on: boolean) => void;
  onNote: (m: ReviewMeeting, note: string | null, next: string | null) => void;
}) {
  const [noteOpen, setNoteOpen] = useState(false);
  const noteLine = latestLine(m.note) || (m.noteNextAction ? `Next action: ${m.noteNextAction}` : '');
  const [src, ...camp] = (m.meetingSource || '').split(' · ');
  const campaign = camp.join(' · ');
  const isInvalid = !!m.outcome && /^invalid/i.test(m.outcome) && m.outcomeSource !== 'ghl';
  const responded = !!m.outcome;
  const srcLabel = m.outcomeSource === 'tool' ? 'recorded in this tool' : m.outcomeSource === 'schedule' ? 'from calendar schedule snapshot' : m.outcomeSource === 'ghl' ? 'from GHL' : 'from sheet';
  return (
    <div className={`grid grid-cols-[72px_minmax(0,1fr)] gap-x-3 border-t px-3 py-2 first:border-t-0 md:grid-cols-[64px_minmax(130px,1fr)_minmax(120px,0.8fr)_minmax(180px,1.6fr)_auto] ${responded ? 'bg-green-50' : ''}`}>
      <div className="text-sm font-semibold text-brand-charcoal">
        {time(m.start)}
        {responded && <div className="text-2xl leading-none text-green-600" title={`Outcome ${srcLabel}`}>✔</div>}
      </div>
      <div className="min-w-0">
        <div className="break-words text-sm font-medium">
          <span className="text-xs font-normal text-gray-400">Client: </span>
          {m.contactLink ? <a href={m.contactLink} target="_blank" rel="noreferrer" className="text-brand-charcoal hover:underline">{m.contactName || '(no name)'}</a> : m.contactName}
        </div>
        <div className="text-xs text-gray-700">
          <span className="text-gray-400">Type: </span>{KIND_LABEL[m.kind]}
          {!!won?.length && <span data-testid="existing-client" className="ml-2 rounded bg-purple-100 px-1 text-[11px] font-semibold text-purple-800" title={`Won / Settled in GHL: ${won.join('; ')}. ${EXISTING_CAVEAT}`}>Existing client</span>}
        </div>
      </div>
      <div className="col-start-2 min-w-0 text-xs text-gray-700 md:col-start-auto">
        <div className="break-words" title="GHL assigned consultant"><span className="text-gray-400">Consultant: </span>{m.consultant || '-'}</div>
        <div className="break-words" title="Who created the appointment in GHL" data-testid="booked-by"><span className="text-gray-400">Booker: </span>{m.booker || '-'}</div>
      </div>
      <div className="col-start-2 min-w-0 text-xs text-gray-700 md:col-start-auto" title={meetingSourceTitle(m.meetingSourceLevel, m.meetingSourceDetail)} data-testid="meeting-source">
        <div className="break-words"><span className="text-gray-400">Source{m.meetingSourceLevel && m.meetingSourceLevel !== 'last' ? ` (${m.meetingSourceLevel === 'first' ? 'first touch' : 'Lead Source'})` : ''}: </span>{src || <span className="text-gray-400">Not recorded</span>}</div>
        <div className="break-words"><span className="text-gray-400">Campaign: </span>{campaign || <span className="text-gray-400">-</span>}</div>
      </div>
      <div className="col-start-2 mt-1 md:col-start-auto md:mt-0">
       <div className="flex flex-wrap items-start gap-1 md:flex-nowrap md:justify-end">
        <div className="mr-1 flex flex-col items-start">
          <label title={m.confirmed ? `Confirmed${m.confirmedBy ? ` by ${who(m.confirmedBy)}` : ''} - untick to remove CONFIRMED from the GHL title` : 'Tick to put CONFIRMED in front of the GHL invite title (the status and outcome are not changed)'}
            className={`inline-flex items-center gap-1 text-[11px] font-medium ${m.confirmed ? 'text-green-700' : 'text-gray-500'}`}>
            <input type="checkbox" checked={m.confirmed} disabled={!canEdit} onChange={(e) => onConfirm(m, e.target.checked)} className="h-3.5 w-3.5 accent-green-600" aria-label="Confirmed" />
            Confirmed
          </label>
          {m.confirmed && <span className="mt-0.5 rounded bg-green-600 px-1 text-[10px] font-bold tracking-wide text-white" title={`CONFIRMED is at the start of the GHL title${m.confirmedBy ? ` by ${who(m.confirmedBy)}` : ''}`}>CONFIRMED</span>}
        </div>
        {(() => {
          const locked = false; // TLC lock deferred (JT 12/11): tick/untick allowed at any time
          return (
            <label title={locked ? 'TLC locked: less than 8 working hours (Mon-Fri 9-5) before the meeting start' : m.tlc ? `TLC done${m.tlcBy ? ` by ${who(m.tlcBy)}` : ''} - untick to undo (tool only)` : 'Tick when TLC is done (saved in this tool only, not GHL)'}
              className={`mr-1 inline-flex items-center gap-1 text-[11px] font-medium ${locked ? 'cursor-not-allowed text-gray-300' : m.tlc ? 'text-purple-700' : 'text-gray-500'}`}>
              <input type="checkbox" checked={m.tlc} disabled={!canEdit || locked} onChange={(e) => onTlc(m, e.target.checked)} className="h-3.5 w-3.5 accent-purple-600 disabled:cursor-not-allowed disabled:opacity-40" aria-label="TLC" />
              TLC
            </label>
          );
        })()}
        {settings.outcomes.map((o) => {
          const on = m.outcome === o;
          return (
            <button key={o} disabled={!canEdit}
              onClick={() => { if (!on) onRecord(m, o); }}
              className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${on ? outcomeStyle(o).on : `bg-white ${outcomeStyle(o).off}`} disabled:cursor-default`}>
              {outcomeLabel(o)}
            </button>
          );
        })}
        {m.outcome && !settings.outcomes.includes(m.outcome) && (
          <span className={`rounded-full border px-2 py-0.5 text-xs ${outcomeStyle(m.outcome).on}`}>{outcomeLabel(m.outcome)}</span>
        )}
        <div className="ml-1 flex w-[150px] min-w-0 items-center gap-0.5" data-testid="note-cell">
          <div className={`min-w-0 flex-1 truncate rounded border px-1 py-0.5 text-[11px] ${noteLine ? 'text-gray-800' : 'text-gray-400'}`} title={m.note || ''}>{noteLine || 'Note'}</div>
          <button disabled={!canEdit} onClick={() => setNoteOpen(true)} title="Expand editor" aria-label="Edit note"
            className="shrink-0 rounded bg-blue-600 px-1 py-0 text-[11px] text-white hover:bg-blue-500 disabled:opacity-50">↗</button>
        </div>
        {onMore && <button onClick={() => onMore(m)} className="rounded border px-1.5 py-0.5 text-[11px] text-gray-500 hover:bg-gray-50">More</button>}
       </div>
       <div className="mt-1 flex flex-wrap items-center gap-2 empty:hidden md:justify-end">
        {isInvalid && (
          <select value={m.invalidReason || ''} disabled={!canEdit} onChange={(e) => onRecord(m, m.outcome, e.target.value || null)}
            className="rounded border px-1 py-0.5 text-xs" aria-label="Invalid reason">
            <option value="">Reason…</option>
            {settings.invalidReasons.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        )}
        {responded && m.outcomeSource !== 'tool' && (
          <span className="inline-flex items-center gap-0.5 text-[11px] text-gray-400" title={m.sourceRef || ''}>
            {srcLabel}
            <HelpDot text={m.outcomeSource === 'ghl'
              ? "This is the appointment's status in GHL. To change it, press another outcome (GHL is updated too) or change it in GHL."
              : `Not set in this tool (${srcLabel}). Press another outcome to change it, or "clear outcome" to remove it.`} />
          </span>
        )}
        {m.movedFrom && (
          <span data-testid="moved-from" className="text-[11px] text-amber-700" title="Moved in GHL: this is the date it was booked for before. It counts once, here.">
            Moved from {new Date(m.movedFrom).toLocaleString('en-AU', { timeZone: 'Australia/Sydney', weekday: 'short', day: 'numeric', month: 'short' })}
          </span>
        )}
        {canEdit && (m.outcomeSource === 'tool' || m.outcomeSource === 'sheet') && (
          <span className="inline-flex items-center gap-0.5">
            <button onClick={() => onRecord(m, null)} className="text-[11px] text-gray-400 hover:text-red-600">clear outcome</button>
            <HelpDot text="Removes only this outcome, here and in GHL: the GHL appointment goes back to Confirmed status, so its Google invite is kept (it is never set to New, which cancels the invite). The Confirmed tick and the title are not changed." />
          </span>
        )}
        {m.noteGhlError && <span className="text-[11px] font-medium text-red-600" title={m.noteGhlError}>Note not posted to GHL ({m.noteGhlError})</span>}
       </div>
      </div>
      {noteOpen && <NoteModal m={m} userName={userName} onClose={() => setNoteOpen(false)} onSave={(note, next) => { onNote(m, note, next); setNoteOpen(false); }} />}
    </div>
  );
}

const EXISTING_CAVEAT = 'Not perfect: a client whose won/settled opportunity sits on a duplicate GHL contact shows as new.';
const WON_BATCH = 50;
const WON_MAX_CONTACTS = 600;

let loadSeq = 0;
/** JT: More (property checks) is demo-only until the historical data is loaded; set true to show it on live meetings. */
const SHOW_MORE_LIVE = false;
// After an outcome / TLC save: rewrite the CC PAYS AUTOMATED tabs the save flagged. Not awaited; the hourly cron retries.
const refreshCcPays = () => { void fetch('/api/review-outcomes/cc-pays/refresh', { method: 'POST', keepalive: true }).catch(() => undefined); };

export default function ReviewOutcomesPage() {
  const today = sydYmd(Date.now());
  const [tab, setTab] = useState<Tab>('day');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [q, setQ] = useState('');
  const [consultant, setConsultant] = useState('');
  const [booker, setBooker] = useState('');
  const [kinds, setKinds] = useState<'PR' | 'NL' | 'CF' | 'both'>('both');
  useEffect(() => {
    const k = localStorage.getItem('review-outcomes-kinds');
    if (k === 'PR' || k === 'NL' || k === 'CF' || k === 'both') setKinds(k);
  }, []);
  const pickKinds = (k: 'PR' | 'NL' | 'CF' | 'both') => {
    setKinds(k);
    try { localStorage.setItem('review-outcomes-kinds', k); } catch { /* storage unavailable */ }
  };
  const [live, setLive] = useState<ReviewData | null>(null);
  const [demo, setDemo] = useState(false);
  const [demoAll, setDemoAll] = useState<ReviewData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState<ReviewMeeting | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const data = useMemo<ReviewData | null>(
    () => (demo && demoAll ? { ...demoAll, from, to, meetings: demoAll.meetings.filter((m) => m.ymd >= from && m.ymd <= to) } : live),
    [demo, demoAll, live, from, to],
  );

  // ⟳ = re-read GHL now; every 15 min in the background. Both apply in place (quiet: no spinner, no cleared list).
  const lr = useLiveRefresh((manual) => (demo ? Promise.resolve(false) : load(manual ? 'force' : 'auto', true)));
  const { stamp } = lr;

  const load = useCallback(async (sync: 'auto' | 'none' | 'force' = 'auto', quiet = false) => {
    const seq = ++loadSeq;
    if (sync !== 'none' && !quiet) setLoading(true);
    if (!quiet) setError(null);
    const get = async (s: string) => {
      const res = await fetch(`/api/review-outcomes?from=${from}&to=${to}&sync=${s}`, { cache: 'no-store' });
      const body = await res.json().catch(() => ({ error: `HTTP ${res.status} (response was not JSON)` }));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      return body as ReviewData;
    };
    try {
      // Show the saved copy straight away; the GHL / Google re-read follows and replaces it.
      if (sync === 'auto' && !quiet) {
        const quick = await get('none');
        if (seq === loadSeq) setLive(quick);
      }
      const body = await get(sync);
      if (seq === loadSeq) { setLive(body); setError(null); stamp(); }
      return true;
    } catch (e) {
      if (seq === loadSeq) setError((e as Error).message);
      return false;
    } finally {
      if (seq === loadSeq) setLoading(false);
    }
  }, [from, to, stamp]);

  useEffect(() => { if (!demo) load(); }, [load, demo]);

  const span = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
  const shift = (dir: 1 | -1) => {
    const f = addDays(from, dir * span);
    if (f < MIN_YMD) return;
    setFrom(f);
    setTo(addDays(to, dir * span));
  };
  const setRange = (f: string, t: string) => {
    setFrom(f);
    setTo(t);
  };
  const weekStart = statsWeekStart(today);
  const monthStart = `${today.slice(0, 7)}-01`;
  const monthEnd = addDays(`${addDays(monthStart, 32).slice(0, 7)}-01`, -1);
  const allTo = addDays(today, 90);
  const quick: [string, string, string][] = [
    ['Today', today, today],
    ['This week (Fri-Thu)', weekStart, addDays(weekStart, 6)],
    ['This month', monthStart, monthEnd],
    ['All', MIN_YMD, allTo],
  ];
  const isAll = from === MIN_YMD && to === allTo;
  const openDay = (ymd: string) => {
    setFrom(ymd);
    setTo(ymd);
    setTab('day');
  };
  const toggleDemo = () => {
    if (demo) {
      setDemo(false);
      setDemoAll(null);
      openDay(today);
      return;
    }
    const d = demoData();
    setDemoAll(d);
    setDemo(true);
    setFrom(d.from);
    setTo(d.to);
  };

  const record = async (m: ReviewMeeting, outcome: string | null, reason: string | null = null) => {
    setSaveError(null);
    const apply = (d: ReviewData | null) => d && {
      ...d,
      meetings: d.meetings.map((x) => (x.id === m.id ? { ...x, outcome, invalidReason: reason, outcomeSource: outcome ? ('tool' as const) : null } : x)),
    };
    if (demo) {
      setDemoAll(apply);
      return;
    }
    setLive(apply);
    try {
      const res = await fetch('/api/review-outcomes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appointmentId: m.id, outcome, invalidReason: reason }),
      });
      const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      if (body.ghlError) setSaveError(`${m.contactName}: ${body.ghlError}`);
      refreshCcPays();
    } catch (e) {
      setSaveError(`${m.contactName}: ${(e as Error).message}`);
    }
    // Update only this meeting's row from the saved copy; the list itself is not reloaded.
    try {
      const res = await fetch(`/api/review-outcomes?from=${m.ymd}&to=${m.ymd}&sync=none`, { cache: 'no-store' });
      const row = res.ok ? ((await res.json()) as ReviewData).meetings.find((x) => x.id === m.id) : undefined;
      if (row) setLive((d) => d && { ...d, meetings: d.meetings.map((x) => (x.id === m.id ? row : x)) });
    } catch { /* keep the row as tapped */ }
  };

  // Confirm toggle / row Note: tool DB only (demo: this browser tab only). GHL is never written here.
  const patchRow = (id: string, patch: Partial<ReviewMeeting>) => {
    const f = (d: ReviewData | null) => d && { ...d, meetings: d.meetings.map((x) => (x.id === id ? { ...x, ...patch } : x)) };
    if (demo) setDemoAll(f); else setLive(f);
  };
  const postRow = async (m: ReviewMeeting, body: Record<string, unknown>) => {
    if (demo) return null;
    try {
      const res = await fetch('/api/review-outcomes/row', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appointmentId: m.id, ...body }) });
      const b = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      if (!res.ok) throw new Error(b.error || `HTTP ${res.status}`);
      return b as { ghlNote?: { posted: boolean; noteId: string | null; error: string | null } | null; confirm?: { dryRun: boolean; steps: { field: string; before: string; after: string; readBack: string; result: string }[] } };
    } catch (e) {
      setSaveError(`${m.contactName}: ${(e as Error).message}`);
      return null;
    }
  };
  const tlcRow = (m: ReviewMeeting, on: boolean) => {
    setSaveError(null);
    patchRow(m.id, { tlc: on, tlcBy: on ? data?.viewer.email || null : null });
    void postRow(m, { tlc: on }).then((r) => { if (r) refreshCcPays(); });
  };
  const confirmRow = (m: ReviewMeeting, on: boolean) => {
    setSaveError(null);
    patchRow(m.id, { confirmed: on, confirmedBy: on ? data?.viewer.email || null : null });
    if (demo) {
      if (on) setToast(CONFIRM_TOAST);
      return;
    }
    void postRow(m, { confirmed: on }).then((b) => {
      const c = b?.confirm;
      if (!c) return;
      const st = c.steps.find((s) => s.field === 'appointmentStatus');
      const ti = c.steps.find((s) => s.field === 'title');
      const failed = c.steps.find((s) => s.result.startsWith('failed') || s.result.startsWith('read back'));
      if (failed) setSaveError(`${m.contactName}: GHL not updated - ${failed.result}`);
      else if (c.dryRun) setToast(`Dry run (not written): would set GHL status ${st?.before || '?'} -> ${st?.after || '?'} and title "${ti?.after || ''}". Switch on in Admin > Automated updates.`);
      else {
        setToast(`GHL status ${st?.readBack || ''}, title "${ti?.readBack || ''}" (Google follows in about 30s)`);
        const label = st?.readBack === 'noshow' ? 'No show' : st?.readBack ? st.readBack.charAt(0).toUpperCase() + st.readBack.slice(1) : m.ghlStatus;
        patchRow(m.id, { ghlStatus: label, title: ti?.readBack || m.title });
      }
    });
  };
  const noteRow = async (m: ReviewMeeting, note: string | null, next: string | null) => {
    setSaveError(null);
    const any = !!(note || next);
    patchRow(m.id, { note, noteReason: null, noteNextAction: next, noteBy: any ? data?.viewer.email || null : null, noteAt: any ? new Date().toISOString() : null });
    const r = await postRow(m, { note, noteNextAction: next, outcome: m.outcome });
    const g = r?.ghlNote;
    if (!g) return;
    patchRow(m.id, { noteGhlId: g.posted ? g.noteId : m.noteGhlId, noteGhlError: g.error });
    if (g.error) setSaveError(`${m.contactName}: note saved in the tool but not posted to GHL (${g.error})`);
  };

  const meetings = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data?.meetings || []).filter((m) =>
      (kinds === 'both' || m.kind === kinds) && (!consultant || m.consultant === consultant) && (!booker || m.booker === booker) && (!s || m.contactName.toLowerCase().includes(s) || m.contactEmail.toLowerCase().includes(s)));
  }, [data, q, consultant, booker, kinds]);
  // Existing client (JT 12/11): won / Settled opps for the contacts shown, read once per date range (read-only, cached 10 min).
  const contactKey = useMemo(() => (demo ? '' : [...new Set((data?.meetings || []).map((m) => m.contactId).filter(Boolean))].sort().join(',')), [data, demo]);
  const [won, setWon] = useState<{ key: string; byContact: Record<string, string[]>; err: string | null } | null>(null);
  useEffect(() => {
    let stop = false;
    const ids = contactKey ? contactKey.split(',') : [];
    setWon(null);
    if (!ids.length) return;
    if (ids.length > WON_MAX_CONTACTS) { setWon({ key: contactKey, byContact: {}, err: `more than ${WON_MAX_CONTACTS} clients - narrow the dates` }); return; }
    (async () => {
      const byContact: Record<string, string[]> = {};
      for (let i = 0; i < ids.length; i += WON_BATCH) {
        try {
          const res = await fetch('/api/review-outcomes/open-opps', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contactIds: ids.slice(i, i + WON_BATCH) }), cache: 'no-store', signal: AbortSignal.timeout(120_000) });
          const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
          if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
          Object.assign(byContact, body.won || {});
        } catch (e) {
          if (!stop) setWon({ key: contactKey, byContact, err: (e as Error).name === 'TimeoutError' ? 'GHL did not answer' : (e as Error).message });
          return;
        }
        if (stop) return;
      }
      setWon({ key: contactKey, byContact, err: null });
    })();
    return () => { stop = true; };
  }, [contactKey]);
  const wonOf = (m: ReviewMeeting) => (won && !won.err ? won.byContact[m.contactId] || [] : undefined);
  const byDay = useMemo(() => {
    const g = new Map<string, ReviewMeeting[]>();
    for (const m of meetings) g.set(m.ymd, [...(g.get(m.ymd) || []), m]);
    return [...g.entries()];
  }, [meetings]);
  const canEdit = (m: ReviewMeeting) => !!data && !!m.id;
  const userNames = data?.ghlUsers?.length ? [...new Set(data.ghlUsers.map((u) => u.name))] : data?.consultants || [];

  return (
    <main className="min-h-screen bg-white">
      <div className="mx-auto max-w-[1400px] px-4 py-6">
        <div className="mb-1 flex items-baseline gap-4">
          <BackLink fallback="/team/resources/new-initiatives" />
          <h1 className="text-[24px] font-bold tracking-[-0.5px] text-brand-charcoal">Sales Meeting Outcomes</h1>
          {!demo && <div className="ml-auto"><AsAtRefresh asAt={lr.asAt} refreshing={lr.refreshing} onRefresh={lr.refreshNow} /></div>}
        </div>
        <p className="mb-4 text-[13px] text-[#7A7575]">
          Source: GHL Calendars - Portfolio Review Meeting (2nd meetings aren't recorded), Presentation Meeting One and Cashflow Club Induction Call. Outcomes are saved to our database{data?.settings.writeTarget === 'db+ghl' ? ' and the GHL appointment status' : ' only'}.
        </p>

        <div className="mb-4 inline-flex overflow-hidden rounded border border-gray-200 text-sm" role="tablist">
          {([['day', 'Meetings'], ['lists', 'Lists'], ['stats', 'Stats'], ['sales', 'Sales (Work in Progress)'], ['settings', 'Settings']] as const)
            .filter(([k]) => k !== 'settings' || demo || data?.viewer.recorder)
            .map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={`px-3 py-1.5 font-semibold ${tab === k ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`}>
              {label}
            </button>
          ))}
        </div>
        <button onClick={toggleDemo} className={`ml-3 rounded border px-2 py-1 text-xs ${demo ? 'border-amber-400 bg-amber-50 text-amber-900' : 'text-gray-600 hover:bg-gray-50'}`}>
          {demo ? 'Exit demo' : 'Demo'}
        </button>
        {tab === 'day' && (
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search client" className="ml-2 w-[200px] rounded border px-2 py-1 text-sm" />
        )}
        {demo && (
          <div className="mb-4 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Demo mode: 20 made-up meetings. Taps, notes and settings stay in this browser tab - nothing is saved.
          </div>
        )}

        {error && (
          <div className="mb-4 rounded border border-red-300 bg-red-50 p-3 text-sm text-red-800">
            <div className="font-semibold">Could not load meetings</div>
            <div className="mt-1 whitespace-pre-wrap">{error}</div>
            <button onClick={() => load()} className="mt-2 rounded border border-red-300 bg-white px-2 py-1 text-xs">Retry</button>
          </div>
        )}
        {data?.warnings.map((w) => <div key={w} className="mb-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">{w}</div>)}

        {tab === 'day' && (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
              <input type="date" value={from} min={MIN_YMD} aria-label="From"
                onChange={(e) => { const v = e.target.value; if (!v) return; setFrom(v); if (v > to) setTo(v); }} className="rounded border px-1 py-0.5" />
              <span>to</span>
              <input type="date" value={to} min={from} aria-label="To"
                onChange={(e) => e.target.value && setTo(e.target.value)} className="rounded border px-1 py-0.5" />
              <div className="inline-flex overflow-hidden rounded border border-gray-200 text-xs" role="group" aria-label="Quick period">
                {quick.map(([label, f, t]) => (
                  <button key={label} onClick={() => setRange(f, t)}
                    className={`px-2 py-1 font-semibold ${from === f && to === t ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`}>
                    {label}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-gray-500" data-testid="week-rule">{WEEK_RULE}</span>
              <div className="inline-flex overflow-hidden rounded border border-gray-200 text-xs" role="group" aria-label="Meeting type">
                {([['PR', 'Portfolio Review'], ['NL', 'Presentation Meeting 1'], ['CF', 'Cashflow Club'], ['both', 'All']] as const).map(([k, label]) => (
                  <button key={k} onClick={() => pickKinds(k)}
                    className={`px-2 py-1 font-semibold ${kinds === k ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`}>
                    {label}
                  </button>
                ))}
              </div>
              {data && (
                <div className="inline-flex items-center gap-2">
                  <select value={consultant} onChange={(e) => setConsultant(e.target.value)} className="rounded border px-1 py-1" aria-label="Consultant">
                    <option value="">All consultants</option>
                    {userNames.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <select value={booker} onChange={(e) => setBooker(e.target.value)} className="rounded border px-1 py-1" aria-label="Booker" title="Booker = who created the appointment in GHL">
                    <option value="">All call centre</option>
                    {userNames.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
              )}
              {loading && <span className="text-xs text-gray-500">Refreshing from GHL…</span>}
            </div>

            {data && (
              <div className="mb-3 flex flex-wrap gap-3 text-sm">
                <Stat label="Meetings" value={meetings.length} />
                <Stat label="Confirmed" value={meetings.filter((m) => m.ghlStatus === 'Confirmed').length} tone="text-green-700" />
                <Stat label="Outcome recorded" value={meetings.filter((m) => m.outcome).length} />
                <Stat label="Updated here ✔" value={meetings.filter((m) => m.outcomeSource === 'tool').length} tone="text-green-700" />
                <Stat label="No outcome (past)" value={meetings.filter((m) => m.past && !m.outcome).length} tone="text-red-700" />
                <Stat label="No calendar event (PR)" value={meetings.filter((m) => m.kind === 'PR' && !m.gcal).length} />
                {!demo && (
                  <div className="rounded border bg-white px-3 py-2" data-testid="existing-tile" title={`Contact has a won or Settled-stage opportunity in GHL. ${EXISTING_CAVEAT}`}>
                    <div className="text-xs text-gray-500">Existing client</div>
                    <div className="font-semibold text-purple-800">
                      {!won ? 'Reading GHL…' : won.err ? <span className="text-sm text-red-700">Not read: {won.err}</span> : meetings.filter((m) => (won.byContact[m.contactId] || []).length).length}
                    </div>
                    <div className="max-w-[220px] text-[10px] leading-tight text-gray-400">{EXISTING_CAVEAT}</div>
                  </div>
                )}
                {!demo && (
                  <>
                    <span className="ml-auto self-center whitespace-nowrap text-xs text-gray-500">{lr.asAt ? asAtLabel(lr.asAt) : 'Loading…'}</span>
                    <button onClick={() => load('force')} disabled={loading} title="Re-read GHL appointments and Google invites for the dates shown, plus the calendar schedule sheet, now"
                      className="rounded border bg-white px-3 py-2 text-left hover:bg-gray-50 disabled:opacity-50">
                      <div className="text-xs text-gray-500">GHL + calendar sheet</div>
                      <div className="font-semibold text-blue-700">{loading ? 'Refreshing…' : 'Refresh from GHL'}</div>
                    </button>
                    {data.gcalCalendars.length > 0 && (() => {
                      const bad = data.gcalCalendars.filter((c) => c.status !== 'ok');
                      return (
                        !bad.length ? (
                          <span data-testid="gcal-panel" className="self-center rounded border bg-white px-2 py-1 text-xs text-gray-600" title={`${data.gcalCalendars.length} Google calendars read, incl. every GHL user with a meeting in range`}>
                            Google calendars read: all readable
                          </span>
                        ) : (
                        <details data-testid="gcal-panel" className="relative self-center rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900">
                          <summary className="cursor-pointer whitespace-nowrap">
                            Google calendars read: {bad.length} not readable
                          </summary>
                          <ul className="absolute right-0 z-20 mt-1 max-h-72 w-[460px] overflow-auto rounded border bg-white p-2 text-gray-700 shadow">
                            {bad.map((c) => (
                              <li key={c.id} title={c.error || ''} className="font-semibold text-amber-800">
                                ✖ {c.status} {c.name} <span className="text-gray-400">({c.id}) · {c.via}{c.status === '403' || c.status === '404' ? ' - not shared with info@' : c.status === 'no email' ? ` - ${c.error}` : ' - read failed'}</span>
                              </li>
                            ))}
                            <li className="mt-1 text-gray-400">Readable calendars are not listed. Every GHL user with a meeting in range is read, incl. suspended / deleted users.</li>
                          </ul>
                        </details>
                        )
                      );
                    })()}
                  </>
                )}
              </div>
            )}
            {saveError && <div className="mb-2 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">Not saved - {saveError}</div>}

            <div className="mb-3 flex items-center justify-between gap-3 rounded border bg-white px-2 py-2">
              <button onClick={() => shift(-1)} disabled={isAll || addDays(from, -span) < MIN_YMD} aria-label="Previous"
                className="h-11 w-[22%] min-w-[80px] rounded border text-2xl font-semibold text-brand-charcoal hover:bg-gray-50 disabled:opacity-30">‹</button>
              <div className="text-center">
                <div className="text-[18px] font-bold text-brand-charcoal">
                  {isAll ? `All meetings since ${dmy(MIN_YMD)}` : from === to ? `${weekday(from)} ${dmy(from)}` : `${dmy(from)} – ${dmy(to)}`}
                </div>
                {!(from === today && to === today) && (
                  <button onClick={() => openDay(today)} className="text-xs text-blue-700 hover:underline">Today</button>
                )}
              </div>
              <button onClick={() => shift(1)} disabled={isAll} aria-label="Next"
                className="h-11 w-[22%] min-w-[80px] rounded border text-2xl font-semibold text-brand-charcoal hover:bg-gray-50 disabled:opacity-30">›</button>
            </div>

            {data && byDay.length === 0 && !loading && <div className="rounded border bg-white p-4 text-sm text-gray-500">No meetings.</div>}
            {data && byDay.map(([ymd, list]) => (
              <div key={ymd} className="mb-3 overflow-hidden rounded border bg-white">
                <div className="bg-gray-50 px-3 py-1.5 text-sm font-semibold text-brand-charcoal">{weekday(ymd)} {dmy(ymd)} <span className="font-normal text-gray-500">· {list.length}</span></div>
                {list.map((m) => <MeetingRow key={`${m.id}:${m.start}`} m={m} won={wonOf(m)} settings={data.settings} canEdit={canEdit(m)} onRecord={record} onMore={demo || SHOW_MORE_LIVE ? setMore : undefined} onConfirm={confirmRow} onTlc={tlcRow} onNote={noteRow} userName={data.viewer.name || who(data.viewer.email)} />)}
              </div>
            ))}
          </>
        )}

        {tab === 'lists' && <ListsView onOpenDay={openDay} demoData={demo ? demoAll : null} />}
        {tab === 'stats' && <StatsView demoData={demo ? demoAll : null} />}
        {tab === 'sales' && <SalesView demo={demo} />}
        {tab === 'settings' && data && (demo || data.viewer.recorder) && (
          <SettingsView settings={data.settings} recorder={data.viewer.recorder} demo={demo}
            names={[...new Set([...data.consultants, ...data.meetings.flatMap((m) => [m.consultant, m.booker || ''])].filter(Boolean))]}
            onSaved={(s) => (demo ? setDemoAll((d) => d && { ...d, settings: s }) : setLive((d) => d && { ...d, settings: s }))} />
        )}
      </div>
      {more && <MorePanel meeting={more} demo={demo} onClose={() => setMore(null)} />}
      {toast && (
        <div role="status" className="fixed bottom-4 right-4 z-50 max-w-[420px] rounded border border-green-300 bg-white px-3 py-2 text-sm text-gray-800 shadow-lg">
          {toast}
          <button onClick={() => setToast(null)} className="ml-2 text-xs text-gray-400 hover:text-gray-700" aria-label="Dismiss">✕</button>
        </div>
      )}
    </main>
  );
}
