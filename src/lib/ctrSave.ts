import { FRIENDLY_TO_FIELD_ID, PROPERTY_OBJECT_ID, PROPERTY_FIELD_TYPES, CO_PREFIX, CO_EDITABLE_KEYS, CO_CHANGE_DATE_FIELDS, READ_ONLY_FIELDS, isValidLandRegistration, isValidCompletionDate } from '@/app/api/contract-team-reporting/fields';
import { ghlFetch, isRetryableGhl } from '@/lib/ghlFetch';
import { getDb } from '@/lib/db';
import { HANDOVER_STAGE, SETTLEMENT_CONFIRMED_FIELD_ID, SETTLEMENT_CONFIRMED_KEY, readOpportunity, runSettled } from '@/lib/ctrSettled';
import { rememberSave } from '@/lib/ctrRecentSaves';

// One CTRT save (one row): opportunity fields, then the linked Property Record. Used by the update API and the
// background retry (src/lib/ctrSaveRequests.ts). Every field GHL accepts is logged in ctr_edit_log.

const GHL_BASE_URL = process.env.GHL_BASE_URL || 'https://services.leadconnectorhq.com';
const GHL_API_TOKEN = process.env.GHL_BEARER_TOKEN || '';
const GHL_LOCATION_ID = process.env.GHL_LOCATION_ID || '';
const GHL_API_VERSION = process.env.GHL_API_VERSION || '2021-07-28';

/** What the page sends for one row. */
export interface CtrSaveBody {
  opportunityId: string;
  changes?: Record<string, unknown>;
  assignedTo?: string;
  propertyRecordId?: string;
  viewName?: string | null;
  before?: Record<string, unknown> | null;
}

export type CtrSaveResult =
  | { kind: 'saved'; settled?: Awaited<ReturnType<typeof runSettled>> }
  /** The tool refused the value (never sent to GHL). */
  | { kind: 'invalid'; status: number; error: string }
  /** GHL refused it; trying again would fail the same way. */
  | { kind: 'rejected'; status: number; error: string; detail: string; part: 'opportunity' | 'property'; oppDone: boolean }
  /** GHL busy or down; worth trying again. */
  | { kind: 'busy'; status: number; error: string; detail: string; part: 'opportunity' | 'property'; oppDone: boolean };

// Fields that are DATE type in GHL
const DATE_FIELDS = new Set([
  'bpDueDate',
  'bpRequestedExtensionDate',
  'bpScheduledDate',
  'confirmedSettlementDate',
  'preSettlementInspectionDate',
  'exchangeDate',
  'unconditionalDate',
  'financeDueDate',
  'financeRequestedExtensionDate',
  'lastFinanceUpdateDate',
  'lastConstructionUpdateDate',
  'buildDepositIssuedDate',
  'registrationDateETA',
  'valuationExpectedAccessDate',
]);

// Checkbox (array) fields in GHL and the value that means "ticked"
const CHECKBOX_ON_VALUE: Record<string, string> = {
  bpRequested: 'Yes',
  financeApprovalReceived: 'Yes',
  financeFormalApproval: 'Yes', // alias of financeApprovalReceived
  landDepositPaid: 'Yes',
  buildDepositIssued: 'Yes',
  buildDepositPaid: 'Yes',
  pmIntroSent: 'Yes',
  registration: 'Registered',
};

const EXCHANGE_KEEP_STATUSES = new Set(['03_contr_exchanged', '04_settled', '08_resold']);

/** Whether a change key is written to the opportunity (else the Property Record). */
export function isOpportunityKey(rawKey: string): boolean {
  if (rawKey === SETTLEMENT_CONFIRMED_KEY || rawKey === 'assignedTo') return true;
  if (rawKey.startsWith(CO_PREFIX)) return false;
  const key = rawKey === 'financeFormalApproval' ? 'financeApprovalReceived' : rawKey;
  return !READ_ONLY_FIELDS.has(key) && !!FRIENDLY_TO_FIELD_ID[key];
}

export type RequestField = { object: 'opportunity' | 'property'; field: string; key: string };

/** The fields a save writes, as ctr_edit_log names them (object + field). oppDone: the opportunity part is already saved. */
export function requestFields(body: CtrSaveBody, oppDone = false): RequestField[] {
  const out: RequestField[] = [];
  for (const key of Object.keys(body.changes || {})) {
    if (key.startsWith(CO_PREFIX)) out.push({ object: 'property', field: key.slice(CO_PREFIX.length), key });
    else if (!oppDone && key !== 'assignedTo' && isOpportunityKey(key)) out.push({ object: 'opportunity', field: key, key });
  }
  if (!oppDone && body.assignedTo !== undefined) out.push({ object: 'opportunity', field: 'assignedTo', key: 'assignedTo' });
  return out;
}

/**
 * options.maxRetries: GHL retries inside this attempt (ghlFetch). options.skipOpportunity: the opportunity part
 * already saved on an earlier try, so only the Property Record is sent. options.requestId: logged with each field.
 */
export async function performCtrSave(
  email: string | null,
  body: CtrSaveBody,
  options: { maxRetries?: number; skipOpportunity?: boolean; requestId?: number } = {},
): Promise<CtrSaveResult> {
  const { opportunityId, assignedTo, propertyRecordId } = body;
  const changes = (body.changes || {}) as Record<string, unknown>;
  const viewName = typeof body.viewName === 'string' ? body.viewName.slice(0, 200) : null;
  const shownBefore = body.before && typeof body.before === 'object' ? body.before : null;
  const retries = options.maxRetries;

  if (!opportunityId) return { kind: 'invalid', status: 400, error: 'opportunityId is required' };

  // Split changes into opportunity custom fields and property record (co_) fields
  const customFields: { id: string; field_value: unknown }[] = [];
  const propertyProps: Record<string, unknown> = {};
  let settledTicked = false;

  for (const [rawKey, rawValue] of Object.entries(changes)) {
    const value = rawValue === null || rawValue === undefined ? '' : String(rawValue);

    // Settlement confirmed (live-schema opp_ column): ticking it runs the Settled automated update after the save.
    if (rawKey === SETTLEMENT_CONFIRMED_KEY) {
      settledTicked = value === 'true' || value === 'Yes';
      customFields.push({ id: SETTLEMENT_CONFIRMED_FIELD_ID, field_value: settledTicked ? ['Yes'] : [] });
      continue;
    }

    // Custom object (Property Review) fields — written to the property record.
    if (rawKey.startsWith(CO_PREFIX)) {
      const coKey = rawKey.slice(CO_PREFIX.length);
      if (!CO_EDITABLE_KEYS.has(coKey)) continue;
      if (coKey === 'record_id' || coKey === 'linked_opportunity_id') continue;
      const dataType = PROPERTY_FIELD_TYPES[coKey];
      if (!dataType) continue;
      if (coKey === 'land_registration' && !isValidLandRegistration(value)) {
        return { kind: 'invalid', status: 400, error: `Land registration must be Registered, TBC, "[Early|Mid|Late ]Month YYYY approx." or blank (got "${value}")` };
      }
      if (coKey === 'completion_date' && !isValidCompletionDate(value)) {
        return { kind: 'invalid', status: 400, error: `Completion date must be COMPLETED, TBC, "Month YYYY approx." or blank (got "${value}")` };
      }
      if (coKey === 'project_name' && value) {
        const known = await getDb()`SELECT 1 FROM projects WHERE name = ${value} AND active`.catch(() => []);
        if (!known.length) {
          return { kind: 'invalid', status: 400, error: `Project "${value}" is not in Deal Sheet → Admin → Projects (pick it from the list)` };
        }
      }
      if (dataType === 'DATE') {
        propertyProps[coKey] = value ? new Date(value).toISOString() : '';
      } else if (dataType === 'NUMERICAL') {
        propertyProps[coKey] = value === '' ? '' : Number(value);
      } else {
        propertyProps[coKey] = value;
      }
      continue;
    }

    // financeFormalApproval is an alias the B&P layout uses
    const key = rawKey === 'financeFormalApproval' ? 'financeApprovalReceived' : rawKey;
    if (READ_ONLY_FIELDS.has(key)) continue;
    const ghlId = FRIENDLY_TO_FIELD_ID[key];
    if (!ghlId) continue;

    if (key in CHECKBOX_ON_VALUE || rawKey in CHECKBOX_ON_VALUE) {
      const onValue = CHECKBOX_ON_VALUE[key] ?? CHECKBOX_ON_VALUE[rawKey];
      const ticked = value === 'true' || value === onValue || value === 'Yes';
      customFields.push({ id: ghlId, field_value: ticked ? [onValue] : [] });
    } else if (DATE_FIELDS.has(key)) {
      customFields.push({ id: ghlId, field_value: value ? new Date(value).toISOString() : '' });
    } else {
      customFields.push({ id: ghlId, field_value: value });
    }
  }

  // Change dates for tool edits: stamp today unless the user set the date in the same save.
  const todaySyd = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
  if ('financeStatus' in changes && !('financeStatusChangeDate' in changes)) {
    customFields.push({ id: FRIENDLY_TO_FIELD_ID.financeStatusChangeDate, field_value: new Date(todaySyd).toISOString() });
  }
  // Exchange Date written -> linked Property Record moves to 03_contr_exchanged with status_change_date = the exchange date
  // (unless the record is already exchanged / settled / resold, or the user set Status in the same save).
  const exchangeValue = 'exchangeDate' in changes ? String(changes.exchangeDate ?? '') : '';
  if (exchangeValue && propertyRecordId && !('status' in propertyProps)) {
    const current = await readRecordProps(`${GHL_BASE_URL}/objects/${PROPERTY_OBJECT_ID}/records/${propertyRecordId}?locationId=${GHL_LOCATION_ID}`);
    if (current && !EXCHANGE_KEEP_STATUSES.has(asText(current.status))) {
      propertyProps.status = '03_contr_exchanged';
      propertyProps.status_change_date = new Date(exchangeValue).toISOString();
    }
  }
  for (const [field, dateField] of Object.entries(CO_CHANGE_DATE_FIELDS)) {
    if (field in propertyProps && !(dateField in propertyProps)) {
      propertyProps[dateField] = new Date(todaySyd).toISOString();
    }
  }

  if (Object.keys(propertyProps).length > 0 && !propertyRecordId) {
    return { kind: 'invalid', status: 400, error: 'This record has no linked Property Review record — custom object fields cannot be saved' };
  }

  const payload: { customFields?: typeof customFields; assignedTo?: string } = {};
  if (!options.skipOpportunity) {
    if (customFields.length > 0) payload.customFields = customFields;
    if (assignedTo !== undefined) payload.assignedTo = assignedTo || '';
  }

  if (Object.keys(payload).length === 0 && Object.keys(propertyProps).length === 0) {
    if (options.skipOpportunity) return { kind: 'saved' };
    return { kind: 'invalid', status: 400, error: 'No changes to save' };
  }

  // Construction stage set to handover in CTRT -> Settled (JT 17/11).
  const handoverSet = !settledTicked && propertyProps.construction_stage === HANDOVER_STAGE;
  const oppBefore = settledTicked || handoverSet ? await readOpportunity(opportunityId) : null;
  let oppDone = !!options.skipOpportunity;

  // 1. Update opportunity custom fields
  if (Object.keys(payload).length > 0) {
    const url = `${GHL_BASE_URL}/opportunities/${opportunityId}?locationId=${GHL_LOCATION_ID}`;
    const failed = await ghlWrite(url, payload, 'ctr-update-opp', retries);
    if (failed) {
      console.error('CTR opportunity update failed:', failed.status, failed.detail);
      return { ...failed, error: `GHL API error (opportunity): ${failed.status}`, part: 'opportunity', oppDone: false };
    }
    oppDone = true;
    const oppWritten: Record<string, unknown> = {};
    for (const [rawKey, value] of Object.entries(changes)) {
      if (rawKey !== 'assignedTo' && isOpportunityKey(rawKey)) oppWritten[rawKey] = value;
    }
    if (assignedTo !== undefined) oppWritten.assignedTo = assignedTo || '';
    await logEdits(email, opportunityId, propertyRecordId || '', shownBefore, oppWritten, 'opportunity', viewName, options.requestId);
  }

  // 2. Update the linked Property Review custom object record
  if (Object.keys(propertyProps).length > 0 && propertyRecordId) {
    const url = `${GHL_BASE_URL}/objects/${PROPERTY_OBJECT_ID}/records/${propertyRecordId}?locationId=${GHL_LOCATION_ID}`;
    const before = await readRecordProps(url);
    const failed = await ghlWrite(url, { properties: propertyProps }, 'ctr-update-property', retries);
    if (failed) {
      console.error('CTR property record update failed:', failed.status, failed.detail);
      return { ...failed, error: `GHL API error (property record): ${failed.status}`, part: 'property', oppDone };
    }
    await logEdits(email, opportunityId, propertyRecordId, before, propertyProps, 'property', viewName, options.requestId);
  }

  // 3. Settlement confirmed ticked, or Construction stage set to handover -> the Settled rule in ctrSettled (dry run until switched on).
  const settled = settledTicked || handoverSet
    ? await runSettled({ email, opportunityId, propertyRecordId: propertyRecordId || null, oppBefore, statusInSameSave: 'status' in propertyProps, trigger: settledTicked ? 'tick' : 'handover' })
    : undefined;

  // Shown on every CTRT tab for 2 minutes while GHL's search catches up.
  const saved: Record<string, string> = {};
  for (const [key, value] of Object.entries(changes)) if (typeof value === 'string') saved[key] = value;
  if (typeof assignedTo === 'string') saved.assignedTo = assignedTo;
  Object.assign(saved, settled?.verifiedValues || {});
  await rememberSave(opportunityId, saved);

  return { kind: 'saved', settled };
}

/** PUT to GHL. null = accepted; otherwise busy (retry later) or rejected (don't). Network errors count as busy. */
async function ghlWrite(url: string, body: unknown, source: string, retries?: number): Promise<{ kind: 'busy' | 'rejected'; status: number; detail: string } | null> {
  try {
    const res = await ghlFetch(url, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${GHL_API_TOKEN}`, Version: GHL_API_VERSION, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }, source, retries);
    if (res.ok) return null;
    const detail = (await res.text()).slice(0, 1000);
    return { kind: isRetryableGhl(res.status, detail) ? 'busy' : 'rejected', status: res.status, detail };
  } catch (e) {
    return { kind: 'busy', status: 503, detail: `Network error: ${e instanceof Error ? e.message : String(e)}` };
  }
}

function asText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

// Current Property Record values, so each edit can be logged old -> new. null = could not read.
async function readRecordProps(url: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await ghlFetch(url, {
      headers: { Authorization: `Bearer ${GHL_API_TOKEN}`, Version: GHL_API_VERSION },
      cache: 'no-store',
    }, 'ctr-update-property-before');
    if (!res.ok) return null;
    const data = await res.json();
    return (data.record || data).properties || {};
  } catch {
    return null;
  }
}

// Every field written by a CTRT edit, old -> new, in ctr_edit_log. object = 'property' (Prop' Recd', old value read
// from GHL) or 'opportunity' (Opp', old value = what the page showed when the user saved). view_name = the user's report.
// request_id = the ctr_save_requests line the save came from.
async function logEdits(
  email: string | null, opportunityId: string, recordId: string,
  before: Record<string, unknown> | null, written: Record<string, unknown>,
  object: 'property' | 'opportunity', viewName: string | null, requestId?: number,
): Promise<void> {
  try {
    const sql = getDb();
    await sql`CREATE TABLE IF NOT EXISTS ctr_edit_log (id serial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), user_email text, opportunity_id text NOT NULL, record_id text NOT NULL, field text NOT NULL, old_value text, new_value text)`;
    await sql`ALTER TABLE ctr_edit_log ADD COLUMN IF NOT EXISTS object text, ADD COLUMN IF NOT EXISTS view_name text, ADD COLUMN IF NOT EXISTS request_id integer`;
    for (const [field, value] of Object.entries(written)) {
      const oldValue = before && field in before ? asText(before[field]) : '(unknown)';
      await sql`INSERT INTO ctr_edit_log (user_email, opportunity_id, record_id, field, old_value, new_value, object, view_name, request_id)
        VALUES (${email}, ${opportunityId}, ${recordId}, ${field}, ${oldValue}, ${asText(value)}, ${object}, ${viewName}, ${requestId ?? null})`;
    }
  } catch (e) {
    console.error('CTR edit log failed:', e);
  }
}
