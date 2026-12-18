'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type { CanonicalHouseholdSummary } from '@/lib/canonicalPortfolio';

interface CallListSummary {
  id: number;
  name: string;
  assigned_to: string;
  week_label: string | null;
  filter_summary: string | null;
  status: string;
  created_by: string | null;
  created_at: string;
  total_items: number;
  pending_count: number;
  booked_count: number;
  rollover_count: number;
  snoozed_count: number;
  dnc_count: number;
  actioned_count: number;
}

interface CallListItem {
  id: number;
  list_id: number;
  list_name?: string;
  assigned_caller?: string;
  days_assigned?: number;
  household_id: string;
  status: string;
  disposition: string | null;
  notes: string | null;
  next_call_date: string | null;
  attempt_count: number;
  last_called_at: string | null;
  last_called_by: string | null;
  display_name: string;
  consultant_name: string | null;
  review_month: string | null;
  priority_review_booking?: boolean;
  linked_emails: string[];
  linked_phones: string[];
  ghl_contact_ids: string[];
  active_deals: number;
  active_cost: number;
  last_sat_at: string | null;
  last_meeting_at: string | null;
}

interface CallCentreAgent {
  email: string;
  name: string;
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  pending: { label: 'To Call', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  no_answer: { label: 'No Answer → Next Wk', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  callback: { label: 'Call Back Scheduled', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  not_sure: { label: 'Not Sure / Follow Up', cls: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  snoozed: { label: 'Snoozed / Later', cls: 'bg-purple-50 text-purple-800 border-purple-200' },
  do_not_contact: { label: 'Do Not Contact', cls: 'bg-red-50 text-red-800 border-red-200' },
  booked: { label: 'Booked ✓', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
};

function addDaysIso(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function addMonthsIso(months: number) {
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
}

function fmtAuPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 9 && digits.startsWith('4')) {
    const n = '0' + digits;
    return `${n.slice(0, 4)} ${n.slice(4, 7)} ${n.slice(7)}`;
  }
  if (digits.length === 10 && digits.startsWith('04')) {
    return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  }
  return raw;
}

export default function CallListsPoc({
  households,
  consultants,
  editorEmail,
  onJumpToHousehold,
  onToast,
}: {
  households: CanonicalHouseholdSummary[];
  consultants: string[];
  editorEmail: string;
  onJumpToHousehold: (hhId: string) => void;
  onToast: (msg: string) => void;
}) {
  // Two distinct role screens: Manager View vs Caller View
  const [roleView, setRoleView] = useState<'manager' | 'caller'>('manager');

  const [lists, setLists] = useState<CallListSummary[]>([]);
  const [agents, setAgents] = useState<CallCentreAgent[]>([]);
  const [activeListId, setActiveListId] = useState<number | null>(null);
  const [activeCaller, setActiveCaller] = useState<string>('');
  const [items, setItems] = useState<CallListItem[]>([]);
  const [dncIds, setDncIds] = useState<Set<string>>(new Set());
  const [lockedMap, setLockedMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [showWhyModal, setShowWhyModal] = useState(false);

  // Manager Builder state
  const [listName, setListName] = useState(() => `Portfolio Review Calls — ${new Date().toISOString().slice(0, 10)}`);
  const [assignedTo, setAssignedTo] = useState('');
  const [customCaller, setCustomCaller] = useState('');
  const [promptBucket, setPromptBucket] = useState<'priority' | 'all_due' | 'overdue_12m' | 'rebook' | 'due_6_12m' | 'never'>('all_due');
  const [promptConsultant, setPromptConsultant] = useState('');
  const [onlyWithPhone, setOnlyWithPhone] = useState(true);
  const [promptLimit, setPromptLimit] = useState(25);
  const [creating, setCreating] = useState(false);

  // Caller workspace filters & inline drawers
  const [statusFilter, setStatusFilter] = useState('');
  const [rowNotes, setRowNotes] = useState<Record<number, string>>({});
  const [openAction, setOpenAction] = useState<{ itemId: number; mode: 'callback' | 'snooze' | 'reassign' } | null>(null);
  const [actionDate, setActionDate] = useState(() => addDaysIso(7));
  const [actionNote, setActionNote] = useState('');
  const [reassignTarget, setReassignTarget] = useState('');

  // Schedule Meeting POC modal
  const [scheduleItem, setScheduleItem] = useState<CallListItem | null>(null);
  const [scheduleDate, setScheduleDate] = useState(() => addDaysIso(3));
  const [scheduleNote, setScheduleNote] = useState('');

  const agentNames = useMemo(() => {
    const names = agents.map((a) => a.name);
    if (names.length === 0) return ['Haydar A', 'Call Centre Team'];
    return names;
  }, [agents]);

  async function loadCallLists(opts?: { listId?: number | null; caller?: string | null }) {
    setLoading(true);
    try {
      const qs = opts?.caller
        ? `?caller=${encodeURIComponent(opts.caller)}`
        : opts?.listId
        ? `?listId=${opts.listId}`
        : '';
      const res = await fetch(`/api/canonical-portfolio/call-lists${qs}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load call lists');
      setLists(data.lists || []);
      const fetchedAgents: CallCentreAgent[] = data.call_centre_agents || [];
      setAgents(fetchedAgents);
      if (!assignedTo && fetchedAgents.length > 0) {
        const haydar = fetchedAgents.find((a) => a.name.toLowerCase().startsWith('haydar'));
        setAssignedTo(haydar ? haydar.name : fetchedAgents[0].name);
      }
      setActiveListId(data.active_list_id ?? null);
      setActiveCaller(data.active_caller || '');
      const loadedItems: CallListItem[] = data.items || [];
      setItems(loadedItems);
      setRowNotes((prev) => {
        const next = { ...prev };
        for (const it of loadedItems) {
          if (next[it.id] === undefined) next[it.id] = it.notes || '';
        }
        return next;
      });
      setDncIds(new Set(data.dnc_household_ids || []));
      setLockedMap(data.locked_households || {});
    } catch (e: any) {
      onToast(`Error: ${e.message}`);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadCallLists();
  }, []);

  const lockedCount = Object.keys(lockedMap).length;

  // Candidate households prompted for a new list (strict single-caller lock!)
  const promptedCandidates = useMemo(() => {
    return households.filter((h) => {
      if (h.household_id.startsWith('TEST-')) return false;
      if (h.active_deals <= 0) return false;
      if (dncIds.has(h.household_id)) return false;
      if (lockedMap[h.household_id]) return false;
      if (onlyWithPhone && (!h.linked_phones || h.linked_phones.length === 0)) return false;
      if (promptConsultant && (h.consultant_name || '') !== promptConsultant) return false;
      if (promptBucket === 'priority') {
        return Boolean(h.priority_review_booking) && h.review_bucket !== 'upcoming';
      }
      if (h.review_bucket === 'upcoming' || h.review_bucket === 'sat_6m') return false;
      if (promptBucket === 'all_due') {
        return ['overdue_12m', 'rebook', 'due_6_12m', 'never'].includes(h.review_bucket);
      }
      return h.review_bucket === promptBucket;
    });
  }, [households, dncIds, lockedMap, onlyWithPhone, promptBucket, promptConsultant]);

  const selectedForCreate = useMemo(
    () => (promptLimit > 0 ? promptedCandidates.slice(0, promptLimit) : promptedCandidates),
    [promptedCandidates, promptLimit]
  );

  // Per-caller workload rollup for Manager View
  const callerWorkload = useMemo(() => {
    const map = new Map<string, { caller: string; lists: number; total: number; pending: number; booked: number; rollover: number; actioned: number }>();
    for (const l of lists) {
      const cur = map.get(l.assigned_to) || { caller: l.assigned_to, lists: 0, total: 0, pending: 0, booked: 0, rollover: 0, actioned: 0 };
      cur.lists++;
      cur.total += l.total_items;
      cur.pending += l.pending_count;
      cur.booked += l.booked_count;
      cur.rollover += l.rollover_count;
      cur.actioned += l.actioned_count;
      map.set(l.assigned_to, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [lists]);

  async function refreshCurrent() {
    if (roleView === 'caller' && activeCaller) {
      await loadCallLists({ caller: activeCaller });
    } else {
      await loadCallLists({ listId: activeListId });
    }
  }

  async function handleCreateList() {
    if (!listName.trim() || selectedForCreate.length === 0) return;
    setCreating(true);
    try {
      const caller = assignedTo === '__CUSTOM__' ? customCaller.trim() || 'Call Centre Team' : assignedTo || agentNames[0];
      const res = await fetch('/api/canonical-portfolio/call-lists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: listName.trim(),
          assigned_to: caller,
          week_label: new Date().toISOString().slice(0, 10),
          filter_summary: `${promptBucket}${promptConsultant ? ` · ${promptConsultant}` : ''}`,
          household_ids: selectedForCreate.map((h) => h.household_id),
          editor_email: editorEmail,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create list');
      onToast(`Assigned "${data.list.name}" (${data.added_count} clients locked to ${caller})`);
      await loadCallLists({ listId: data.list.id });
    } catch (e: any) {
      onToast(`Error: ${e.message}`);
    } finally {
      setCreating(false);
    }
  }

  async function handleRolloverList(list: CallListSummary) {
    setCreating(true);
    try {
      const nextWeekName = `${list.name.replace(/ \(Rollover.*\)$/, '')} (Rollover ${addDaysIso(7)})`;
      const res = await fetch('/api/canonical-portfolio/call-lists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: nextWeekName,
          assigned_to: list.assigned_to,
          week_label: addDaysIso(7),
          filter_summary: `Auto-rollover from #${list.id}`,
          rollover_from_list_id: list.id,
          editor_email: editorEmail,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Nothing to roll over');
      onToast(`Rolled over ${data.added_count} unreached clients into "${data.list.name}"`);
      await loadCallLists({ listId: data.list.id });
    } catch (e: any) {
      onToast(`Error: ${e.message}`);
    } finally {
      setCreating(false);
    }
  }

  async function logOutcome(
    item: CallListItem,
    status: string,
    disposition: string,
    opts?: { next_call_date?: string | null; snooze_months?: number; notes?: string }
  ) {
    setSavingId(item.id);
    try {
      const callerIdentity = roleView === 'caller' && activeCaller ? activeCaller : editorEmail;
      const res = await fetch(`/api/canonical-portfolio/call-lists/items/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status,
          disposition,
          next_call_date: opts?.next_call_date ?? null,
          snooze_months: opts?.snooze_months,
          notes: opts?.notes !== undefined ? opts.notes : undefined,
          editor_email: editorEmail,
          editor_name: callerIdentity,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to log outcome');
      setOpenAction(null);
      setScheduleItem(null);
      setActionNote('');
      setScheduleNote('');
      onToast(`${item.display_name}: ${disposition}`);
      await refreshCurrent();
    } catch (e: any) {
      onToast(`Error: ${e.message}`);
    } finally {
      setSavingId(null);
    }
  }

  async function handleReassignItem(item: CallListItem, newCaller: string) {
    setSavingId(item.id);
    try {
      const res = await fetch(`/api/canonical-portfolio/call-lists/items/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reassign',
          new_caller: newCaller,
          editor_email: editorEmail,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to reassign');
      setOpenAction(null);
      onToast(`Reassigned ${item.display_name} → ${newCaller} (attempt history preserved)`);
      await refreshCurrent();
    } catch (e: any) {
      onToast(`Error: ${e.message}`);
    } finally {
      setSavingId(null);
    }
  }

  function openCallerScreen(callerName: string) {
    setRoleView('caller');
    setStatusFilter('');
    loadCallLists({ caller: callerName });
  }

  const visibleItems = statusFilter ? items.filter((i) => i.status === statusFilter) : items;
  const activeCallers = Array.from(new Set([...callerWorkload.map((c) => c.caller), ...agentNames]));

  return (
    <div className="space-y-4">
      {/* Unmistakable POC Sandbox Notice */}
      <div className="bg-sky-950 text-white border border-sky-800 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-sm">
        <div className="flex items-center gap-2.5 text-xs">
          <span className="px-2 py-0.5 rounded bg-[#FFD600] text-[#1A1A1A] text-[10px] font-extrabold uppercase tracking-wider shrink-0">
            Proof of Concept · Sandbox
          </span>
          <span className="text-sky-100">
            <strong className="text-white">Safe to test freely:</strong> clicking buttons here only updates this demo — it will <strong>not</strong> change GHL, JustCall, live client records, or send any SMS/emails.
          </span>
        </div>
        <button
          onClick={() => setShowWhyModal(true)}
          className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-semibold shrink-0"
        >
          ℹ Why It&apos;s Built This Way
        </button>
      </div>

      {/* Top Role Switcher Bar */}
      <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-xl border border-amber-300 bg-white overflow-hidden text-xs font-bold shadow-sm">
            <button
              onClick={() => {
                setRoleView('manager');
                loadCallLists({ listId: lists[0]?.id });
              }}
              className={`px-4 py-2 transition ${
                roleView === 'manager' ? 'bg-[#1A1A1A] text-[#FFD600]' : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              Manager View (Build &amp; Assign)
            </button>
            <button
              onClick={() => {
                const target = activeCaller || callerWorkload[0]?.caller || agentNames[0];
                openCallerScreen(target);
              }}
              className={`px-4 py-2 transition ${
                roleView === 'caller' ? 'bg-[#1A1A1A] text-[#FFD600]' : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              Caller View (My Call Screen)
            </button>
          </div>
          <div className="text-[11px] text-amber-950">
            {roleView === 'manager'
              ? 'Create locked lists, assign to Call Centre agents, monitor progress & rollovers.'
              : 'Distraction-free dialling screen — shows only this agent’s locked clients & due callbacks.'}
          </div>
        </div>
      </div>

      {/* ===================== MANAGER VIEW ===================== */}
      {roleView === 'manager' ? (
        <div className="space-y-4">
          {/* 1. Build & Assign Locked List */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">1. Build &amp; Assign a Locked Call List</h3>
              <span className="text-[11px] text-slate-500">
                Auto-excludes: <strong>{lockedCount} already locked</strong> · <strong>{dncIds.size} Do Not Contact</strong> · <strong>Booked (Upcoming)</strong> · <strong>Sat &lt;6m</strong>
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
              <div className="md:col-span-2">
                <label className="block text-[10px] font-semibold text-slate-600 uppercase">List Name</label>
                <input
                  value={listName}
                  onChange={(e) => setListName(e.target.value)}
                  className="w-full mt-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                  placeholder="e.g. Week 1 — Overdue Portfolio Reviews"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 uppercase">Assign To Call Centre Agent</label>
                <select
                  value={assignedTo}
                  onChange={(e) => setAssignedTo(e.target.value)}
                  className="w-full mt-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <optgroup label={`Call Centre Team (${agentNames.length})`}>
                    {agentNames.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </optgroup>
                  <optgroup label="Sales Consultants">
                    {consultants.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </optgroup>
                  <option value="__CUSTOM__">Other (type name)...</option>
                </select>
                {assignedTo === '__CUSTOM__' && (
                  <input
                    value={customCaller}
                    onChange={(e) => setCustomCaller(e.target.value)}
                    className="w-full mt-1 px-2 py-1 text-xs border border-slate-300 rounded"
                    placeholder="Agent name..."
                  />
                )}
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 uppercase">Prompt Group</label>
                <select
                  value={promptBucket}
                  onChange={(e) => setPromptBucket(e.target.value as any)}
                  className="w-full mt-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="priority">★ Consultant Priority Bookings</option>
                  <option value="all_due">All Due &amp; Never Reviewed</option>
                  <option value="overdue_12m">Overdue (&gt;12 months)</option>
                  <option value="rebook">No-Show / Rebook</option>
                  <option value="due_6_12m">Coming Due (6–12m)</option>
                  <option value="never">Never Reviewed</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 uppercase">Consultant Filter</label>
                <select
                  value={promptConsultant}
                  onChange={(e) => setPromptConsultant(e.target.value)}
                  className="w-full mt-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">All Consultants</option>
                  {consultants.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
                <label className="inline-flex items-center gap-1.5 font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyWithPhone}
                    onChange={(e) => setOnlyWithPhone(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Has Phone Number Only
                </label>
                <span>·</span>
                <span>
                  <strong>{promptedCandidates.length}</strong> unlocked eligible clients · Assign first
                </span>
                <select
                  value={promptLimit}
                  onChange={(e) => setPromptLimit(Number(e.target.value))}
                  className="px-2 py-1 text-xs border border-slate-300 rounded bg-white font-semibold"
                >
                  <option value={10}>10 clients</option>
                  <option value={25}>25 clients</option>
                  <option value={50}>50 clients</option>
                  <option value={0}>All ({promptedCandidates.length})</option>
                </select>
              </div>
              <button
                onClick={handleCreateList}
                disabled={creating || selectedForCreate.length === 0 || !listName.trim()}
                className="px-4 py-1.5 rounded-lg bg-[#FFD600] text-[#1A1A1A] text-xs font-bold hover:bg-yellow-400 disabled:opacity-40"
              >
                {creating ? 'Assigning...' : `Assign & Lock List (${selectedForCreate.length} clients)`}
              </button>
            </div>
          </div>

          {/* 2. Call Centre Team Workload Overview */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3">
            <h3 className="text-sm font-bold text-slate-900">2. Team Workload &amp; Active Queues</h3>
            {callerWorkload.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                No active queues assigned yet — build your first list above to assign it to a Call Centre agent.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-[11px] text-slate-500 uppercase">
                      <th className="py-2 pr-3">Assigned Agent</th>
                      <th className="py-2 px-3 text-right">Locked Clients</th>
                      <th className="py-2 px-3 text-right">To Call</th>
                      <th className="py-2 px-3 text-right">Called</th>
                      <th className="py-2 px-3 text-right">Booked ✓</th>
                      <th className="py-2 px-3 text-right">Rollover / CB</th>
                      <th className="py-2 pl-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {callerWorkload.map((w) => (
                      <tr key={w.caller} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3 font-bold text-slate-900">{w.caller}</td>
                        <td className="py-2.5 px-3 text-right font-semibold">{w.total}</td>
                        <td className="py-2.5 px-3 text-right">{w.pending}</td>
                        <td className="py-2.5 px-3 text-right">{w.actioned}</td>
                        <td className="py-2.5 px-3 text-right font-bold text-emerald-700">{w.booked}</td>
                        <td className="py-2.5 px-3 text-right text-amber-800">{w.rollover}</td>
                        <td className="py-2.5 pl-3 text-right">
                          <button
                            onClick={() => openCallerScreen(w.caller)}
                            className="px-3 py-1 rounded-lg bg-[#1A1A1A] text-white text-[11px] font-semibold hover:bg-neutral-800"
                          >
                            Open Caller Screen →
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 3. Assigned Call Lists Management */}
          {lists.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3">
              <h3 className="text-sm font-bold text-slate-900">3. Active Call Lists ({lists.length})</h3>
              <div className="space-y-2">
                {lists.map((l) => (
                  <div key={l.id} className="flex flex-wrap items-center justify-between gap-3 border border-slate-200 rounded-lg p-3 hover:bg-slate-50">
                    <div>
                      <div className="text-xs font-bold text-slate-900">{l.name}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Assigned to: <strong className="text-slate-800">{l.assigned_to}</strong> · {l.actioned_count}/{l.total_items} called ·{' '}
                        <span className="text-emerald-700 font-semibold">{l.booked_count} booked</span> · {l.rollover_count} rollover
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => openCallerScreen(l.assigned_to)}
                        className="px-2.5 py-1 rounded-lg bg-[#FFD600] text-[#1A1A1A] text-[11px] font-bold hover:bg-yellow-400"
                      >
                        View {l.assigned_to}&apos;s Screen →
                      </button>
                      <button
                        onClick={() => handleRolloverList(l)}
                        disabled={creating}
                        className="px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 text-amber-950 text-[11px] font-semibold hover:bg-amber-100 disabled:opacity-40"
                      >
                        ↻ Roll Unreached to Next Wk
                      </button>
                      <button
                        onClick={async () => {
                          if (!confirm(`Delete call list "${l.name}"?`)) return;
                          await fetch(`/api/canonical-portfolio/call-lists?listId=${l.id}`, { method: 'DELETE' });
                          onToast(`Deleted "${l.name}"`);
                          await loadCallLists();
                        }}
                        className="px-2.5 py-1 rounded-lg border border-slate-300 text-slate-500 hover:text-red-700 hover:border-red-300 text-[11px] font-semibold"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* ===================== CALLER VIEW ("MY CALL SCREEN") ===================== */
        <div className="space-y-3">
          {/* Clean Caller Top Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-sm">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-500">Caller Screen:</span>
                <select
                  value={activeCaller}
                  onChange={(e) => openCallerScreen(e.target.value)}
                  className="px-3 py-1.5 text-xs font-bold border border-slate-300 rounded-lg bg-white min-w-[200px]"
                >
                  {activeCallers.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All My Clients ({items.length})</option>
                <option value="callback">Due Call Backs</option>
                <option value="pending">To Call</option>
                <option value="no_answer">No Answer → Next Wk</option>
                <option value="not_sure">Not Sure / Follow Up</option>
                <option value="booked">Booked ✓</option>
                <option value="snoozed">Snoozed</option>
                <option value="do_not_contact">Do Not Contact</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="px-2.5 py-1 rounded-full bg-sky-50 text-sky-900 border border-sky-200 font-semibold">
                Call Backs: {items.filter((i) => i.status === 'callback').length}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-800 font-semibold">
                To Call: {items.filter((i) => i.status === 'pending').length}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold">
                Booked: {items.filter((i) => i.status === 'booked').length}
              </span>
            </div>
          </div>

          {/* Caller Dialling Cards */}
          {loading ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
              Loading {activeCaller}&apos;s call queue...
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500 space-y-2">
              <div className="font-semibold text-slate-700">No clients currently assigned to {activeCaller || 'this caller'}.</div>
              <button
                onClick={() => setRoleView('manager')}
                className="px-3 py-1.5 rounded-lg bg-[#1A1A1A] text-white text-xs font-semibold hover:bg-neutral-800"
              >
                ← Go to Manager View to Assign Clients
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {visibleItems.map((item) => {
                const badge = STATUS_BADGE[item.status] || STATUS_BADGE.pending;
                const hasGhl = item.ghl_contact_ids && item.ghl_contact_ids.length > 0;
                const isSaving = savingId === item.id;
                const isActionOpen = openAction?.itemId === item.id;
                const hitCap = item.attempt_count >= 3 && !['booked', 'snoozed', 'do_not_contact'].includes(item.status);
                const isStale14d = (item.days_assigned || 0) >= 14 && ['pending', 'no_answer'].includes(item.status);

                return (
                  <div
                    key={item.id}
                    className={`bg-white border rounded-xl p-4 shadow-sm transition ${
                      item.status === 'booked'
                        ? 'border-emerald-200 bg-emerald-50/20'
                        : item.status === 'do_not_contact'
                        ? 'border-red-200 opacity-70'
                        : item.status === 'callback'
                        ? 'border-sky-300 bg-sky-50/20'
                        : hitCap || isStale14d
                        ? 'border-orange-300 bg-orange-50/20'
                        : 'border-slate-200'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      {/* Client + Big Phone */}
                      <div className="space-y-1.5 min-w-[260px] flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            onClick={() => onJumpToHousehold(item.household_id)}
                            className="text-base font-bold text-slate-900 hover:underline text-left"
                          >
                            {item.display_name}
                          </button>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${badge.cls}`}>
                            {badge.label}
                          </span>
                          {item.priority_review_booking && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-950 border border-amber-400">
                              ★ Consultant Priority
                            </span>
                          )}
                          {hasGhl ? (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              GHL Linked
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                              Historical · No GHL Contact
                            </span>
                          )}
                          {hitCap && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-orange-100 text-orange-900 border border-orange-300">
                              3/3 Cap — Send SMS/Email &amp; Snooze
                            </span>
                          )}
                          {isStale14d && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-100 text-red-900 border border-red-300">
                              14d+ Bounced — Ready to Reassign
                            </span>
                          )}
                        </div>

                        {/* Big Dialable Phone Line */}
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                          <span className="font-bold text-slate-900">
                            {item.linked_phones.length > 0 ? (
                              item.linked_phones.map((p, idx) => (
                                <a key={p} href={`tel:${fmtAuPhone(p).replace(/\s/g, '')}`} className="text-sky-700 hover:underline mr-3">
                                  {fmtAuPhone(p)}{idx < item.linked_phones.length - 1 ? ',' : ''}
                                </a>
                              ))
                            ) : (
                              <span className="text-slate-400 font-normal text-xs">No phone on file</span>
                            )}
                          </span>
                          <span className="text-xs text-slate-600">{item.linked_emails[0] || ''}</span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                          <span><strong>Consultant:</strong> {item.consultant_name || 'Unassigned'}</span>
                          <span><strong>Active Props:</strong> {item.active_deals}</span>
                          <span>
                            <strong>Last Review:</strong>{' '}
                            {item.last_sat_at ? `Sat ${item.last_sat_at}` : item.last_meeting_at ? `Mtg ${item.last_meeting_at}` : 'Never Reviewed'}
                          </span>
                          <span><strong>Attempts:</strong> {item.attempt_count}/3</span>
                        </div>

                        {(item.notes || item.next_call_date || item.last_called_by) && (
                          <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                            {item.last_called_by && <span>Updated by: <strong>{item.last_called_by}</strong></span>}
                            {item.next_call_date && <span className="text-sky-800 font-semibold">Next call: {item.next_call_date}</span>}
                            {item.notes && <span className="italic text-slate-700">&ldquo;{item.notes}&rdquo;</span>}
                          </div>
                        )}
                      </div>

                      {/* 1-Click Caller Dispositions + Always-Visible Notes + Inline POC Safety Notice */}
                      <div className="flex flex-col items-end gap-2 w-full lg:w-auto lg:min-w-[540px]">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            disabled={isSaving}
                            onClick={() => logOutcome(item, 'no_answer', 'No Answer — rolled to next week', { notes: rowNotes[item.id] ?? item.notes ?? '' })}
                            className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 disabled:opacity-40"
                          >
                            No Answer (+7d)
                          </button>
                          <button
                            disabled={isSaving}
                            onClick={() => {
                              setOpenAction(isActionOpen && openAction?.mode === 'callback' ? null : { itemId: item.id, mode: 'callback' });
                              setActionDate(item.next_call_date || addDaysIso(7));
                              setActionNote(rowNotes[item.id] ?? item.notes ?? '');
                            }}
                            className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-sky-300 bg-sky-50 text-sky-900 hover:bg-sky-100 disabled:opacity-40"
                          >
                            Call Back
                          </button>
                          <button
                            disabled={isSaving}
                            onClick={() => {
                              setOpenAction(isActionOpen && openAction?.mode === 'snooze' ? null : { itemId: item.id, mode: 'snooze' });
                              setActionNote(rowNotes[item.id] ?? item.notes ?? '');
                            }}
                            className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-purple-300 bg-purple-50 text-purple-900 hover:bg-purple-100 disabled:opacity-40"
                          >
                            Maybe Later
                          </button>
                          <button
                            disabled={isSaving}
                            onClick={() => logOutcome(item, 'not_sure', 'Not sure — follow up / send info', { next_call_date: addDaysIso(14), notes: rowNotes[item.id] ?? item.notes ?? '' })}
                            className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-indigo-300 bg-indigo-50 text-indigo-900 hover:bg-indigo-100 disabled:opacity-40"
                          >
                            Not Sure
                          </button>
                          <button
                            disabled={isSaving}
                            onClick={() => logOutcome(item, 'do_not_contact', 'Do Not Contact — opted out of review calls', { notes: rowNotes[item.id] ?? item.notes ?? '' })}
                            className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-red-300 bg-red-50 text-red-800 hover:bg-red-100 disabled:opacity-40"
                          >
                            Do Not Contact
                          </button>
                          <button
                            disabled={isSaving}
                            onClick={() => {
                              setScheduleItem(item);
                              setScheduleDate(addDaysIso(3));
                              setScheduleNote(rowNotes[item.id] ?? item.notes ?? '');
                            }}
                            className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-[#FFD600] text-[#1A1A1A] hover:bg-yellow-400 disabled:opacity-40"
                          >
                            Schedule Meeting →
                          </button>
                        </div>

                        {/* Always-visible quick call notes box */}
                        <div className="flex items-center gap-1.5 w-full">
                          <input
                            value={rowNotes[item.id] ?? ''}
                            onChange={(e) => setRowNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                            placeholder="Call notes (e.g. spoke briefly, call after 4pm, or reason for Do Not Contact)..."
                            className="flex-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50 focus:bg-white focus:border-slate-500 outline-none"
                          />
                          <button
                            disabled={isSaving || (rowNotes[item.id] ?? '') === (item.notes ?? '')}
                            onClick={() =>
                              logOutcome(item, item.status || 'pending', item.disposition || 'Updated call note', {
                                next_call_date: item.next_call_date,
                                notes: rowNotes[item.id] ?? '',
                              })
                            }
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 shrink-0"
                          >
                            Save Note
                          </button>
                        </div>

                        <div className="px-2.5 py-1 rounded-md bg-sky-50 border border-sky-200/80 text-[11px] text-sky-900 w-full text-right">
                          <strong>Proof of Concept only:</strong> safe to click — pressing buttons here will not affect GHL, JustCall, or live client records.
                        </div>
                      </div>
                    </div>

                    {/* Inline Drawers */}
                    {isActionOpen && openAction?.mode === 'callback' && (
                      <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-slate-700">Call back on (stays locked to {activeCaller}):</span>
                        <input
                          type="date"
                          value={actionDate}
                          onChange={(e) => setActionDate(e.target.value)}
                          className="px-2 py-1 text-xs border border-slate-300 rounded"
                        />
                        <input
                          value={actionNote}
                          onChange={(e) => setActionNote(e.target.value)}
                          placeholder="Quick note (e.g. call after 4pm next week)..."
                          className="flex-1 min-w-[200px] px-2.5 py-1 text-xs border border-slate-300 rounded"
                        />
                        <button
                          onClick={() =>
                            logOutcome(item, 'callback', `Call back requested (${actionDate})`, {
                              next_call_date: actionDate,
                              notes: actionNote,
                            })
                          }
                          className="px-3 py-1 rounded bg-sky-700 text-white text-xs font-semibold hover:bg-sky-800"
                        >
                          Save Call Back
                        </button>
                      </div>
                    )}

                    {isActionOpen && openAction?.mode === 'snooze' && (
                      <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-slate-700">Snooze until:</span>
                        <button
                          onClick={() =>
                            logOutcome(item, 'snoozed', 'Maybe later — snoozed 3 months', {
                              next_call_date: addMonthsIso(3),
                              notes: actionNote || 'Asked to check back in 3 months',
                            })
                          }
                          className="px-2.5 py-1 rounded border border-purple-300 bg-purple-50 text-purple-900 text-xs font-semibold hover:bg-purple-100"
                        >
                          In 3 Months
                        </button>
                        <button
                          onClick={() =>
                            logOutcome(item, 'snoozed', 'Maybe later — snoozed 6 months', {
                              next_call_date: addMonthsIso(6),
                              notes: actionNote || 'Asked to check back in 6 months',
                            })
                          }
                          className="px-2.5 py-1 rounded border border-purple-300 bg-purple-50 text-purple-900 text-xs font-semibold hover:bg-purple-100"
                        >
                          In 6 Months
                        </button>
                        <button
                          onClick={() =>
                            logOutcome(item, 'snoozed', 'Maybe later — next year', {
                              next_call_date: addMonthsIso(12),
                              notes: actionNote || 'Asked to check back next year',
                            })
                          }
                          className="px-2.5 py-1 rounded border border-purple-300 bg-purple-50 text-purple-900 text-xs font-semibold hover:bg-purple-100"
                        >
                          Next Year (+12m)
                        </button>
                        <input
                          value={actionNote}
                          onChange={(e) => setActionNote(e.target.value)}
                          placeholder="Optional note..."
                          className="flex-1 min-w-[180px] px-2.5 py-1 text-xs border border-slate-300 rounded"
                        />
                      </div>
                    )}

                    {isActionOpen && openAction?.mode === 'reassign' && (
                      <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-slate-700">Reassign lock to another agent (keeps attempt count &amp; notes):</span>
                        <select
                          value={reassignTarget}
                          onChange={(e) => setReassignTarget(e.target.value)}
                          className="px-2.5 py-1 text-xs border border-slate-300 rounded bg-white font-semibold"
                        >
                          {agentNames.filter((c) => c !== item.assigned_caller).map((c) => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                        </select>
                        <button
                          onClick={() => handleReassignItem(item, reassignTarget)}
                          className="px-3 py-1 rounded bg-[#1A1A1A] text-white text-xs font-semibold hover:bg-neutral-800"
                        >
                          Move to {reassignTarget}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Why It's Built This Way — Industry Research Modal */}
      {showWhyModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[85vh] overflow-y-auto p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-900 text-[10px] font-bold uppercase">Design Rationale &amp; CRM Research</span>
                <h3 className="text-base font-bold text-slate-900 mt-1">Why This Outbound Review Queue Is Built This Way</h3>
              </div>
              <button onClick={() => setShowWhyModal(false)} className="text-slate-400 hover:text-slate-700 text-sm font-bold">✕</button>
            </div>

            <div className="space-y-3 text-xs text-slate-700 leading-relaxed">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5">
                <div className="font-bold text-slate-900">1. Separate Manager View vs Caller View + Single Lock</div>
                <p>
                  Static printed lists and CSV exports are the #1 cause of two reps calling the same client. Best-practice CRMs (<strong>Close</strong>, <strong>HubSpot</strong>, <strong>Myphoner</strong>, <strong>DialSheet</strong>) enforce a <strong>single owner field on the client record</strong> and give each caller a clean live screen (<code>owner = Me</code>) while managers allocate and monitor queues separately.
                </p>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5">
                <div className="font-bold text-slate-900">2. History Lives on the Client + Full Attribution</div>
                <p>
                  Calls, notes, attempt counts, and callbacks stay attached to the <strong>household record</strong> — never the caller&apos;s spreadsheet. <strong>Consultant Owner</strong>, <strong>Active Caller</strong>, and <strong>Updated By</strong> are tracked separately in Edit History so reassigning a client never wipes out setter credit or prior context (<strong>HubSpot Lead Reassignment Rules</strong>).
                </p>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5">
                <div className="font-bold text-slate-900">3. 14-Day Bounce Recycling (While Protecting Callbacks)</div>
                <p>
                  Ownership must expire if a client sits unreached (<strong>HubSpot SLA Rule 4</strong>, <strong>Sellfire Ownership Rules</strong>, <strong>VantagePoint Salesforce Routing Guide</strong>). Unreached (<code>Pending</code> / <code>No Answer</code>) clients that bounce for <strong>14 days</strong> rotate to another available caller with attempt history intact — while agreed <strong>Call Backs</strong> stay locked to the caller who spoke to the client.
                </p>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5">
                <div className="font-bold text-slate-900">4. Existing-Client 3-Attempt Cap (Prevent Fatigue)</div>
                <p>
                  Unlike cold leads, existing Buyers Club clients should not be over-dialled. Industry benchmarks (<strong>Genesys</strong>, <strong>Outsource Accelerator</strong>) recommend capping existing-client review outreach at <strong>3 call attempts + SMS/Email per cycle</strong>, then auto-snoozing until the next cycle.
                </p>
              </div>

              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 space-y-1.5">
                <div className="font-bold text-emerald-950">5. Production Path: Plugs Straight Into JustCall + GHL (No 2nd Dialer)</div>
                <p className="text-emerald-950">
                  In production, this tool acts as the <strong>canonical brain</strong> (who is due, overdue, capped, or DNC, and who owns them). Using <strong>JustCall&apos;s native GHL tag-sync</strong>, each caller gets one GHL tag mapped to their JustCall campaign — reassigning a client here simply swaps the tag, and JustCall call outcomes sync back automatically. <em>(Live GHL writes remain off until the GHL appointment SMS re-trigger bug is confirmed fixed.)</em>
                </p>
              </div>

              <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500">
                <strong>Sources reviewed:</strong>{' '}
                <a href="https://www.hubspot.com/lead-assignement-rules" target="_blank" rel="noreferrer" className="underline hover:text-slate-800">HubSpot Lead Assignment</a> ·{' '}
                <a href="https://www.hubspot.com/lead-reassignment" target="_blank" rel="noreferrer" className="underline hover:text-slate-800">HubSpot Reassignment</a> ·{' '}
                <a href="https://help.close.com/docs/creating-smart-views-for-calling-legacy" target="_blank" rel="noreferrer" className="underline hover:text-slate-800">Close Smart Views</a> ·{' '}
                <a href="https://www.myphoner.com/lead-distribution/" target="_blank" rel="noreferrer" className="underline hover:text-slate-800">Myphoner</a> ·{' '}
                <a href="https://www.dialsheet.io/resources/stop-two-reps-calling-the-same-lead" target="_blank" rel="noreferrer" className="underline hover:text-slate-800">DialSheet</a> ·{' '}
                <a href="https://vantagepoint.io/blog/sf/salesforce-lead-assignment-rules-guide" target="_blank" rel="noreferrer" className="underline hover:text-slate-800">VantagePoint (Salesforce)</a> ·{' '}
                <a href="https://help.justcall.io/en/articles/10248247-integrating-justcall-s-sales-dialer-with-highlevel-a-step-by-step-guide" target="_blank" rel="noreferrer" className="underline hover:text-slate-800">JustCall + GHL Integration</a>
              </div>
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                onClick={() => setShowWhyModal(false)}
                className="px-4 py-1.5 rounded-lg bg-[#1A1A1A] text-white text-xs font-semibold hover:bg-neutral-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Schedule Meeting POC Modal */}
      {scheduleItem && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">Schedule Portfolio Review Meeting</h3>
                <p className="text-xs text-slate-500">
                  {scheduleItem.display_name} ({scheduleItem.household_id}) · Consultant: <strong>{scheduleItem.consultant_name || 'Unassigned'}</strong>
                </p>
              </div>
              <button onClick={() => setScheduleItem(null)} className="text-slate-400 hover:text-slate-700 text-sm font-bold">✕</button>
            </div>

            {scheduleItem.ghl_contact_ids.length > 0 ? (
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-xs text-emerald-950 space-y-1">
                <div className="font-bold">✓ Linked to Existing GHL Contact</div>
                <div className="font-mono text-[11px]">GHL Contact ID: {scheduleItem.ghl_contact_ids[0]}</div>
                <div>
                  Calendar: <strong>Portfolio Review Meeting</strong> ({scheduleItem.consultant_name || 'Assigned Consultant'})
                </div>
              </div>
            ) : (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-950 space-y-1.5">
                <div className="font-bold">⚠ Historical Client — No GHL Contact Found</div>
                <p>
                  In production, booking this meeting will <strong>create &amp; link a new GHL Contact</strong> so the appointment and future outcomes sync automatically:
                </p>
                <div className="bg-white/80 rounded border border-amber-200 p-2 font-mono text-[11px] space-y-0.5">
                  <div>name: {scheduleItem.display_name}</div>
                  <div>email: {scheduleItem.linked_emails[0] || '(missing)'}</div>
                  <div>phone: {scheduleItem.linked_phones[0] ? fmtAuPhone(scheduleItem.linked_phones[0]) : '(missing)'}</div>
                  <div>household_id: {scheduleItem.household_id}</div>
                  <div>owner: {scheduleItem.consultant_name || 'Unassigned'}</div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 uppercase">Booked Meeting Date</label>
                <input
                  type="date"
                  value={scheduleDate}
                  onChange={(e) => setScheduleDate(e.target.value)}
                  className="w-full mt-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-600 uppercase">Booking Notes</label>
                <input
                  value={scheduleNote}
                  onChange={(e) => setScheduleNote(e.target.value)}
                  placeholder="e.g. Confirmed 2pm AEST"
                  className="w-full mt-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <p className="text-[11px] text-slate-500">
              POC Mode: Marking booked logs the outcome in Neon + Edit History without sending any live GHL SMS/emails yet.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                onClick={() => setScheduleItem(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={() =>
                  logOutcome(scheduleItem, 'booked', `Portfolio Review Booked for ${scheduleDate}`, {
                    next_call_date: null,
                    notes: scheduleNote || `Booked for ${scheduleDate}`,
                  })
                }
                className="px-4 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
              >
                Confirm Booked ✓
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
