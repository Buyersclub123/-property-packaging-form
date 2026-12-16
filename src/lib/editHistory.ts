import { gunzipSync } from 'zlib';
import { getDb } from '@/lib/db';
import { getRedisClient } from '@/lib/redis';
import { ghlFetch } from '@/lib/ghlFetch';
import { fuzzyMatch } from '@/lib/fuzzySearch';
import { CO_CHANGE_DATE_FIELDS, getFieldLabel, getPropertyOptionLabel } from '@/app/api/contract-team-reporting/fields';
import { requestFields, type CtrSaveBody } from '@/lib/ctrSave';

// Edit history (JT 15/12): every change saved through CTRT, plus the tool's own automations, newest first.
// Read-only. Sources: ctr_edit_log (people's saves), ctr_settled_log (Settled rule), ctr_stamp_log (nightly
// change-date stamp) and link_sweep_log (link sweep). Changes made directly in GHL are not in any of them.
// Status (JT 16/12): saves still being tried, or that failed, come from ctr_save_requests (src/lib/ctrSaveRequests.ts),
// read fresh on every load; everything in the logs above is Saved.

export type HistoryStatus = 'Requested' | 'Saved' | 'Failed';

export interface HistoryRow extends BaseRow {
  status: HistoryStatus;
  statusNote: string;
}

interface BaseRow {
  key: string;
  at: string;
  who: string;
  whoEmail: string | null;
  automation: string | null;
  opportunityId: string;
  recordId: string;
  opportunityName: string;
  propertyAddress: string;
  object: 'opportunity' | 'property';
  field: string;
  oldValue: string;
  newValue: string;
  report: string;
  repeat: boolean;
  requestId?: number | null;
}

export interface HistoryFilters {
  status?: string;
  person?: string;
  opportunity?: string;
  address?: string;
  recordId?: string;
  opportunityId?: string;
  field?: string;
  from?: string;
  to?: string;
  showRepeats?: boolean;
}

const GHL_BASE_URL = process.env.GHL_BASE_URL || 'https://services.leadconnectorhq.com';
const GHL_API_VERSION = process.env.GHL_API_VERSION || '2021-07-28';
const NO_LOGIN = 'Unknown (no login)';
const OPP_LOGGED_FROM = '2026-12-08';
/** GHL reads per load for deal names/addresses not yet cached; the rest fill in on later loads. */
const NAME_READS_PER_LOAD = 10;
const ROWS_CACHE_MS = 60_000;
const CHANGE_DATE_FIELDS = new Set(Object.values(CO_CHANGE_DATE_FIELDS));
// Property Record construction_stage keys and labels (same list as the Journey lanes).
const CONSTRUCTION_LABELS = new Map([
  ['preba', 'Pre-BA'], ['ba_issued', 'BA Issued'], ['slab', 'Slab'], ['frame__plate_height', 'Frame / Plate Height'],
  ['enclosed__roof_cover', 'Enclosed / Roof Cover'], ['tiling__lockup', 'Tiling / Lock-up'], ['fixing__plastering', 'Fixing / Plastering'],
  ['practical_completion', 'Practical Completion'], ['landscaping_pending', 'Landscaping pending'], ['handover', 'Handover'],
]);
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00(?:\.000)?Z)?$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SETTLEMENT_CONFIRMED = "Opp' Settlement Confirmed";

export function plainValue(object: 'opportunity' | 'property', field: string, raw: string | null): string {
  if (raw === null || raw === undefined || raw === '' || raw === '(blank)') return '(blank)';
  if (raw === '(unknown)') return '(not recorded)';
  const d = DATE_ONLY.exec(raw);
  if (d) return `${Number(d[3])} ${MONTHS[Number(d[2]) - 1]} ${d[1]}`;
  if (object !== 'property') return raw;
  if (field === 'construction_stage') return CONSTRUCTION_LABELS.get(raw) || raw;
  return getPropertyOptionLabel(field, raw);
}

export function fieldLabel(object: 'opportunity' | 'property', field: string): string {
  if (object === 'opportunity' && field === 'opp_settlement_confirmed') return SETTLEMENT_CONFIRMED;
  return object === 'property' ? `Prop' Recd' ${getFieldLabel(`co_${field}`)}` : `Opp' ${getFieldLabel(field)}`;
}

/** Settled rule steps log several "key value" pairs in one line, e.g. "status 04_settled, status_change_date 2026-12-08". */
export function plainPairs(raw: string | null): string {
  if (!raw) return '(blank)';
  return raw.split(', ').map((pair) => {
    const i = pair.indexOf(' ');
    if (i < 0) return pair;
    const key = pair.slice(0, i);
    return `${getFieldLabel(`co_${key}`)}: ${plainValue('property', key, pair.slice(i + 1))}`;
  }).join(', ');
}

export function sydneyDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
}

const near = (a: string, b: string, ms = 15000) => Math.abs(new Date(a).getTime() - new Date(b).getTime()) <= ms;
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
const text = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

type Names = { opp: Map<string, string>; address: Map<string, string>; recordOpp: Map<string, string>; oppRecord: Map<string, string> };

async function ensureNamesTable(): Promise<void> {
  await getDb()`CREATE TABLE IF NOT EXISTS edit_history_names (id TEXT PRIMARY KEY, kind TEXT NOT NULL, label TEXT NOT NULL, fetched_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
}

async function saveNames(kind: 'opportunity' | 'record', entries: [string, string][]): Promise<void> {
  if (!entries.length) return;
  await getDb()`INSERT INTO edit_history_names (id, kind, label)
    SELECT id, ${kind}, label FROM unnest(${entries.map((e) => e[0])}::text[], ${entries.map((e) => e[1])}::text[]) AS t(id, label)
    ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, fetched_at = now()`;
}

/** Names and addresses from the CTRT report's shared copy in Redis (no GHL read), kept in the cache table for later. */
async function reportCopyNames(names: Names): Promise<void> {
  try {
    const redis = await getRedisClient();
    const raw = await redis.get('ctr:report:v2');
    if (!raw) return;
    const { data } = JSON.parse(gunzipSync(Buffer.from(raw, 'base64')).toString('utf8')) as { data: Record<string, string>[] };
    const opps: [string, string][] = [];
    const records: [string, string][] = [];
    for (const r of data || []) {
      if (r.id && r.name) { names.opp.set(r.id, r.name); opps.push([r.id, r.name]); }
      let linked: { record_id: string; property_address: string }[] = [];
      try { linked = JSON.parse(r.linkedPropertyRecords || '[]'); } catch { linked = []; }
      for (const l of linked) {
        if (l.property_address) { names.address.set(l.record_id, l.property_address); records.push([l.record_id, l.property_address]); }
        names.recordOpp.set(l.record_id, r.id);
        if (!names.oppRecord.has(r.id)) names.oppRecord.set(r.id, l.record_id);
      }
    }
    await saveNames('opportunity', opps);
    await saveNames('record', records);
  } catch (e) {
    console.warn('Edit history: CTRT shared copy not read:', e);
  }
}

async function ghlJson(path: string, source: string): Promise<any | null> {
  const res = await ghlFetch(`${GHL_BASE_URL}${path}`, {
    headers: { Authorization: `Bearer ${process.env.GHL_BEARER_TOKEN || ''}`, Version: GHL_API_VERSION },
  }, source);
  return res.ok ? res.json() : null;
}

async function cachedNames(names: Names): Promise<void> {
  const rows = await getDb()`SELECT id, kind, label FROM edit_history_names`;
  for (const r of rows) {
    if (r.kind === 'opportunity' && !names.opp.has(r.id)) names.opp.set(r.id, r.label);
    if (r.kind === 'record' && !names.address.has(r.id)) names.address.set(r.id, r.label);
  }
}

/** One GHL read per missing name/address, up to `limit`, saved to the cache table. Returns how many are still missing. */
export async function readMissingNames(names: Names, oppIds: string[], recordIds: string[], limit: number): Promise<number> {
  const locationId = process.env.GHL_LOCATION_ID || '';
  const opps = oppIds.filter((o) => o && !names.opp.has(o));
  const records = recordIds.filter((r) => r && !names.address.has(r));
  let reads = 0;
  for (const id of opps) {
    if (reads++ >= limit) break;
    const name = (await ghlJson(`/opportunities/${id}`, 'edit-history-names').catch(() => null))?.opportunity?.name;
    if (!name) continue;
    names.opp.set(id, name);
    await saveNames('opportunity', [[id, name]]);
  }
  for (const id of records) {
    if (reads++ >= limit) break;
    const j = await ghlJson(`/objects/custom_objects.property_reviews/records/${id}?locationId=${locationId}`, 'edit-history-names').catch(() => null);
    const address = j?.record?.properties?.property_address;
    if (!address) continue;
    names.address.set(id, address);
    await saveNames('record', [[id, address]]);
  }
  return Math.max(0, opps.length + records.length - limit);
}

let staffCache: { at: number; map: Map<string, string> } | null = null;
async function staffNames(): Promise<Map<string, string>> {
  if (staffCache && Date.now() - staffCache.at < 6 * 3600_000) return staffCache.map;
  const map = new Map<string, string>();
  const j = await ghlJson(`/users/?locationId=${process.env.GHL_LOCATION_ID || ''}`, 'edit-history-users').catch(() => null);
  for (const u of j?.users || []) {
    const name = u.name || [u.firstName, u.lastName].filter(Boolean).join(' ');
    if (u.email && name) map.set(String(u.email).toLowerCase(), name);
  }
  if (map.size) staffCache = { at: Date.now(), map };
  return map;
}

type Base = { rows: BaseRow[]; names: Names; person: (email: string | null) => string };
let rowsCache: { at: number; base: Base } | null = null;

/** Every history line, newest first. The logs are cached for a minute so filtering doesn't re-read them; save statuses are read fresh. */
export async function loadHistory(options: { nameReads?: number; fresh?: boolean } = {}): Promise<HistoryRow[]> {
  const base = !options.fresh && rowsCache && Date.now() - rowsCache.at < ROWS_CACHE_MS ? rowsCache.base : await loadBase(options.nameReads);
  return withSaveStatus(base);
}

async function loadBase(nameReads?: number): Promise<Base> {
  const sql = getDb();
  await ensureNamesTable();
  await sql`ALTER TABLE ctr_edit_log ADD COLUMN IF NOT EXISTS request_id integer`.catch((e) => console.warn('Edit history: request_id column not added:', e));
  const [edits, settled, stamps, sweeps] = await Promise.all([
    sql`SELECT id, at, user_email, opportunity_id, record_id, field, old_value, new_value, object, view_name, request_id FROM ctr_edit_log`,
    sql`SELECT id, at, user_email, opportunity_id, record_id, step, field, old_value, new_value, result, opportunity_name FROM ctr_settled_log
        WHERE NOT dry_run AND field IS NOT NULL AND step NOT LIKE 'run%'`.catch(() => []),
    sql`SELECT id, at, object, record_id, field, old_value, new_value, date_field, date_written, result FROM ctr_stamp_log
        WHERE NOT dry_run AND result IN ('written', 'backdate') AND date_written IS NOT NULL`.catch(() => []),
    sql`SELECT id, at, opportunity_id, opportunity_name, record_id, field, old_value, new_value FROM link_sweep_log
        WHERE NOT dry_run AND result LIKE 'written%'`.catch(() => []),
  ]);

  const names: Names = { opp: new Map(), address: new Map(), recordOpp: new Map(), oppRecord: new Map() };
  for (const r of [...settled, ...sweeps]) if (r.opportunity_id && r.opportunity_name) names.opp.set(r.opportunity_id, r.opportunity_name);
  for (const r of sweeps) if (r.field === 'linked_property_address' && r.new_value) names.address.set(r.record_id, r.new_value);
  await reportCopyNames(names);
  await cachedNames(names).catch((e) => console.warn('Edit history: cached names not read:', e));
  for (const r of edits) if (r.record_id && r.opportunity_id) names.recordOpp.set(r.record_id, r.opportunity_id);

  const staff = await staffNames();
  const person = (email: string | null) => (email ? staff.get(email.toLowerCase()) || email : NO_LOGIN);
  const rows: BaseRow[] = [];
  const base = (opportunityId: string, recordId: string) => ({ opportunityId, recordId, opportunityName: '', propertyAddress: '' });

  for (const r of edits) {
    const object: 'opportunity' | 'property' = r.object === 'opportunity' ? 'opportunity' : 'property';
    const at = iso(r.at);
    const oldValue = plainValue(object, r.field, r.old_value);
    const newValue = plainValue(object, r.field, r.new_value);
    rows.push({
      key: `edit:${r.id}`, at, ...base(r.opportunity_id || '', r.record_id || ''),
      who: person(r.user_email), whoEmail: r.user_email,
      automation: object === 'property' && CHANGE_DATE_FIELDS.has(r.field) ? 'Change date' : null,
      object, field: fieldLabel(object, r.field), oldValue, newValue,
      report: r.view_name || (at < OPP_LOGGED_FROM ? '(not recorded before 8 Dec)' : ''),
      repeat: oldValue === newValue,
      requestId: r.request_id ?? null,
    });
  }
  // The Exchange rule sets the Property Record status in the same save as an Exchange Date edit.
  const exchangeSaves = rows.filter((r) => r.field === "Opp' Exchange Date");
  for (const r of rows) {
    if (r.object === 'property' && /Status/.test(r.field) && exchangeSaves.some((x) => x.opportunityId === r.opportunityId && near(x.at, r.at))) r.automation = 'Exchange rule';
  }

  const tickLogged = rows.filter((r) => r.field === SETTLEMENT_CONFIRMED);
  for (const r of settled) {
    const at = iso(r.at);
    const opportunityId = r.opportunity_id || '';
    const step = String(r.step);
    if (step.includes('checkbox')) {
      // The tick itself is a person's edit; since 8 Dec it is also in ctr_edit_log, so only add it when it isn't.
      if (tickLogged.some((x) => x.opportunityId === opportunityId && near(x.at, at))) continue;
      rows.push({
        key: `settled:${r.id}`, at, ...base(opportunityId, r.record_id || ''), who: person(r.user_email), whoEmail: r.user_email, automation: null,
        object: 'opportunity', field: SETTLEMENT_CONFIRMED, oldValue: plainValue('opportunity', '', r.old_value),
        newValue: plainValue('opportunity', '', r.new_value), report: '', repeat: r.old_value === r.new_value,
      });
      continue;
    }
    const result = String(r.result || '');
    const isRule = step.includes('rule');
    const isStage = step.includes('stage');
    rows.push({
      key: `settled:${r.id}`, at, ...base(opportunityId, r.record_id || ''), who: person(r.user_email), whoEmail: r.user_email, automation: 'Settled rule',
      object: isStage || isRule ? 'opportunity' : 'property',
      field: isRule ? 'Settled rule decision' : isStage ? "Opp' Pipeline Stage" : "Prop' Recd' Status",
      oldValue: isStage ? (r.old_value || '(blank)') : plainPairs(r.old_value),
      newValue: isRule
        ? (r.new_value === 'Settled' ? 'Settled' : `No change: ${result.replace(/^(reported|rule):\s*/, '')}`)
        : isStage ? (r.new_value || '(blank)') : plainPairs(r.new_value),
      report: '', repeat: !isRule && !/^(written|applied)/.test(result),
    });
  }

  for (const r of stamps) {
    const object: 'opportunity' | 'property' = r.object === 'opportunity' ? 'opportunity' : 'property';
    const what = object === 'property'
      ? `${getFieldLabel(`co_${r.field}`)} changed ${plainValue('property', r.field, r.old_value)} → ${plainValue('property', r.field, r.new_value)}`
      : `${r.field === 'finance_status__residential' ? 'Finance Status' : getFieldLabel(r.field)} changed ${plainValue('opportunity', '', r.old_value)} → ${plainValue('opportunity', '', r.new_value)}`;
    rows.push({
      key: `stamp:${r.id}`, at: iso(r.at),
      ...base(object === 'opportunity' ? r.record_id : names.recordOpp.get(r.record_id) || '', object === 'property' ? r.record_id : ''),
      who: 'Nightly timer', whoEmail: null, automation: 'Nightly change-date stamp', object,
      field: object === 'property' ? fieldLabel('property', r.date_field) : `Opp' ${r.date_field === 'finance_status_change_date' ? 'Finance Status Change Date' : getFieldLabel(r.date_field)}`,
      oldValue: '(blank)', newValue: `${plainValue(object, r.date_field, r.date_written)} (${what})`, report: '', repeat: false,
    });
  }

  const SWEEP_FIELDS: Record<string, string> = {
    linked_property_address: 'Linked Property Address',
    linked_property_record_id: 'Linked Property Record ID',
    property_record_ctrt_link: 'Property Record CTRT Link',
  };
  for (const r of sweeps) {
    rows.push({
      key: `sweep:${r.id}`, at: iso(r.at), ...base(r.opportunity_id || '', r.record_id || ''), who: 'Link sweep timer', whoEmail: null, automation: 'Link sweep',
      object: 'opportunity', field: `Opp' ${SWEEP_FIELDS[r.field] || getFieldLabel(r.field)}`,
      oldValue: plainValue('opportunity', '', r.old_value), newValue: plainValue('opportunity', '', r.new_value), report: '', repeat: r.old_value === r.new_value,
    });
  }

  for (const r of rows) {
    if (!r.recordId && r.opportunityId) r.recordId = names.oppRecord.get(r.opportunityId) || '';
    if (!r.opportunityId && r.recordId) r.opportunityId = names.recordOpp.get(r.recordId) || '';
  }
  rows.sort(newestFirst);
  // Newest lines first, so the top of the page gets its names before older lines.
  await readMissingNames(names, [...new Set(rows.map((r) => r.opportunityId))], [...new Set(rows.map((r) => r.recordId))], nameReads ?? NAME_READS_PER_LOAD)
    .catch((e) => console.warn('Edit history: names not read from GHL:', e));
  for (const r of rows) {
    r.opportunityName = names.opp.get(r.opportunityId) || '';
    r.propertyAddress = names.address.get(r.recordId) || '';
  }
  const result = { rows, names, person };
  rowsCache = { at: Date.now(), base: result };
  return result;
}

function newestFirst(a: { at: string }, b: { at: string }): number {
  return a.at < b.at ? 1 : a.at > b.at ? -1 : 0;
}

/**
 * Logged lines are Saved (with the save's note, e.g. "Saved on try 3"). Saves still Requested or Failed add one line
 * per field not yet in GHL. A save that has just been Saved but isn't in the cached log yet is shown from its request.
 */
async function withSaveStatus(base: Base): Promise<HistoryRow[]> {
  const requests = await getDb()`SELECT id, created_at, user_email, opportunity_id, record_id, view_name, body, status, attempts, opp_done, note
    FROM ctr_save_requests`.catch(() => [] as Record<string, any>[]);
  const byId = new Map(requests.map((q) => [Number(q.id), q]));
  const logged = new Set(base.rows.map((r) => r.requestId).filter((id): id is number => !!id));

  const rows: HistoryRow[] = base.rows.map((r) => {
    const q = r.requestId ? byId.get(r.requestId) : undefined;
    return { ...r, status: 'Saved', statusNote: q?.status === 'saved' ? q.note || '' : '' };
  });
  for (const q of requests) {
    const id = Number(q.id);
    if (q.status === 'saved' && logged.has(id)) continue;
    const status: HistoryStatus = q.status === 'saved' ? 'Saved' : q.status === 'failed' ? 'Failed' : 'Requested';
    const body = q.body as CtrSaveBody;
    const before = (body.before || {}) as Record<string, unknown>;
    const opportunityId = String(q.opportunity_id || '');
    const recordId = q.record_id || base.names.oppRecord.get(opportunityId) || '';
    const note = q.note || (status === 'Requested' ? (q.attempts ? 'Being sent to GHL' : 'Waiting to be sent') : '');
    for (const f of requestFields(body, status !== 'Saved' && q.opp_done)) {
      const raw = f.key === 'assignedTo' ? body.assignedTo : body.changes?.[f.key];
      rows.push({
        key: `req:${id}:${f.key}`, at: iso(q.created_at), opportunityId, recordId,
        opportunityName: base.names.opp.get(opportunityId) || '', propertyAddress: base.names.address.get(recordId) || '',
        who: base.person(q.user_email), whoEmail: q.user_email, automation: null, object: f.object, field: fieldLabel(f.object, f.field),
        oldValue: f.key in before ? plainValue(f.object, f.field, text(before[f.key])) : '(not recorded)',
        newValue: plainValue(f.object, f.field, text(raw)),
        report: q.view_name || '', repeat: false, requestId: id, status, statusNote: note,
      });
    }
  }
  return rows.sort(newestFirst);
}

export function filterHistory(rows: HistoryRow[], f: HistoryFilters): HistoryRow[] {
  return rows.filter((r) => (f.showRepeats || !r.repeat)
    && (!f.status || r.status === f.status)
    && (!f.person || r.who === f.person)
    && (!f.field || r.field === f.field)
    && (!f.opportunityId || r.opportunityId === f.opportunityId)
    && fuzzyMatch(r.opportunityName, f.opportunity) && fuzzyMatch(r.propertyAddress, f.address) && fuzzyMatch(r.recordId, f.recordId)
    && (!f.from || sydneyDate(r.at) >= f.from) && (!f.to || sydneyDate(r.at) <= f.to));
}
