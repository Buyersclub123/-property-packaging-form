import { NextRequest, NextResponse } from 'next/server';
import { FRIENDLY_TO_FIELD_ID, PROPERTY_OBJECT_ID, PROPERTY_FIELD_TYPES, CO_PREFIX, CO_EDITABLE_KEYS, CO_CHANGE_DATE_FIELDS, READ_ONLY_FIELDS, isValidLandRegistration, isValidCompletionDate } from '../fields';
import { sendCtrAlert } from '../alerts';
import { ghlFetch } from '@/lib/ghlFetch';
import { getDb } from '@/lib/db';
import { emailFromHeaders } from '@/lib/tileAccess';
import { saveIdentityError } from '@/lib/userAuth';
import { HANDOVER_STAGE, SETTLEMENT_CONFIRMED_FIELD_ID, SETTLEMENT_CONFIRMED_KEY, readOpportunity, runSettled } from '@/lib/ctrSettled';
import { rememberSave } from '@/lib/ctrRecentSaves';

// Always run at request time, never pre-render at build (data must be live)
export const dynamic = 'force-dynamic';

const GHL_BASE_URL = process.env.GHL_BASE_URL || 'https://services.leadconnectorhq.com';
const GHL_API_TOKEN = process.env.GHL_BEARER_TOKEN || '';
const GHL_LOCATION_ID = process.env.GHL_LOCATION_ID || '';
const GHL_API_VERSION = process.env.GHL_API_VERSION || '2021-07-28';

// Read-only rules (READ_ONLY_FIELDS, CO_EDITABLE_KEYS) come from fields.ts —
// the same list the page uses to lock cells, so UI and API can never disagree.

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

export async function PUT(request: NextRequest) {
  try {
    const email = emailFromHeaders(request.headers);
    const identityError = saveIdentityError(email);
    if (identityError) {
      return NextResponse.json({ error: identityError }, { status: 403 });
    }
    const body = await request.json();
    const { opportunityId, changes, assignedTo, propertyRecordId } = body;
    const viewName = typeof body.viewName === 'string' ? body.viewName.slice(0, 200) : null;
    const shownBefore = body.before && typeof body.before === 'object' ? (body.before as Record<string, unknown>) : null;

    if (!opportunityId) {
      return NextResponse.json({ error: 'opportunityId is required' }, { status: 400 });
    }

    // Split changes into opportunity custom fields and property record (co_) fields
    const customFields: { id: string; field_value: unknown }[] = [];
    const propertyProps: Record<string, unknown> = {};
    let settledTicked = false;

    for (const [rawKey, rawValue] of Object.entries(changes || {})) {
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
          return NextResponse.json(
            { error: `Land registration must be Registered, TBC, "[Early|Mid|Late ]Month YYYY approx." or blank (got "${value}")` },
            { status: 400 }
          );
        }
        if (coKey === 'completion_date' && !isValidCompletionDate(value)) {
          return NextResponse.json(
            { error: `Completion date must be COMPLETED, TBC, "Month YYYY approx." or blank (got "${value}")` },
            { status: 400 }
          );
        }
        if (coKey === 'project_name' && value) {
          const known = await getDb()`SELECT 1 FROM projects WHERE name = ${value} AND active`.catch(() => []);
          if (!known.length) {
            return NextResponse.json(
              { error: `Project "${value}" is not in Deal Sheet → Admin → Projects (pick it from the list)` },
              { status: 400 }
            );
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
    if ('financeStatus' in (changes || {}) && !('financeStatusChangeDate' in (changes || {}))) {
      customFields.push({ id: FRIENDLY_TO_FIELD_ID.financeStatusChangeDate, field_value: new Date(todaySyd).toISOString() });
    }
    // Exchange Date written -> linked Property Record moves to 03_contr_exchanged with status_change_date = the exchange date
    // (unless the record is already exchanged / settled / resold, or the user set Status in the same save).
    const exchangeValue = changes && 'exchangeDate' in changes ? String(changes.exchangeDate ?? '') : '';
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
      return NextResponse.json(
        { error: 'This record has no linked Property Review record — custom object fields cannot be saved' },
        { status: 400 }
      );
    }

    const payload: { customFields?: typeof customFields; assignedTo?: string } = {};
    if (customFields.length > 0) payload.customFields = customFields;
    if (assignedTo !== undefined) payload.assignedTo = assignedTo || '';

    if (Object.keys(payload).length === 0 && Object.keys(propertyProps).length === 0) {
      return NextResponse.json({ error: 'No changes to save' }, { status: 400 });
    }

    // Construction stage set to handover in CTRT -> Settled (JT 17/11).
    const handoverSet = !settledTicked && propertyProps.construction_stage === HANDOVER_STAGE;
    const oppBefore = settledTicked || handoverSet ? await readOpportunity(opportunityId) : null;

    // 1. Update opportunity custom fields
    if (Object.keys(payload).length > 0) {
      const url = `${GHL_BASE_URL}/opportunities/${opportunityId}?locationId=${GHL_LOCATION_ID}`;
      const res = await ghlFetch(url, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${GHL_API_TOKEN}`,
          Version: GHL_API_VERSION,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      }, 'ctr-update-opp');
      if (!res.ok) {
        const errorText = await res.text();
        console.error('CTR opportunity update failed:', res.status, errorText);
        sendCtrAlert({
          type: 'opportunity-save-failed',
          subject: 'A user\'s edit failed to save to GHL (opportunity fields)',
          reason: 'A user edited opportunity fields in the tool and GHL rejected the save.',
          impact: 'The user\'s change was NOT written to GHL. They saw an error in the tool, but data they typed may be lost if they navigate away.',
          action: 'Check GHL API status and the GHL_BEARER_TOKEN write scopes. Ask the team if edits are failing repeatedly.',
          detailsHtml: `<p>Opportunity: ${opportunityId}</p><p>HTTP ${res.status}</p><pre>${errorText.slice(0, 1000)}</pre>`,
        });
        return NextResponse.json({ error: `GHL API error (opportunity): ${res.status}` }, { status: res.status });
      }
      const oppWritten: Record<string, unknown> = {};
      for (const [rawKey, value] of Object.entries(changes || {})) {
        const key = rawKey === 'financeFormalApproval' ? 'financeApprovalReceived' : rawKey;
        if (rawKey === SETTLEMENT_CONFIRMED_KEY || (!rawKey.startsWith(CO_PREFIX) && !READ_ONLY_FIELDS.has(key) && FRIENDLY_TO_FIELD_ID[key])) {
          oppWritten[rawKey] = value;
        }
      }
      if (assignedTo !== undefined) oppWritten.assignedTo = assignedTo || '';
      await logEdits(email, opportunityId, propertyRecordId || '', shownBefore, oppWritten, 'opportunity', viewName);
    }

    // 2. Update the linked Property Review custom object record
    if (Object.keys(propertyProps).length > 0) {
      const url = `${GHL_BASE_URL}/objects/${PROPERTY_OBJECT_ID}/records/${propertyRecordId}?locationId=${GHL_LOCATION_ID}`;
      const before = await readRecordProps(url);
      const res = await ghlFetch(url, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${GHL_API_TOKEN}`,
          Version: GHL_API_VERSION,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ properties: propertyProps }),
      }, 'ctr-update-property');
      if (!res.ok) {
        const errorText = await res.text();
        console.error('CTR property record update failed:', res.status, errorText);
        sendCtrAlert({
          type: 'property-save-failed',
          subject: 'A user\'s edit failed to save to GHL (custom object fields)',
          reason: 'A user edited Property Review (custom object) fields in the tool and GHL rejected the save.',
          impact: 'The user\'s change was NOT written to the Property Review record. They saw an error in the tool.',
          action: 'Check GHL API status and that the GHL_BEARER_TOKEN can write custom object records.',
          detailsHtml: `<p>Property record: ${propertyRecordId}</p><p>HTTP ${res.status}</p><pre>${errorText.slice(0, 1000)}</pre>`,
        });
        return NextResponse.json({ error: `GHL API error (property record): ${res.status}` }, { status: res.status });
      }
      await logEdits(email, opportunityId, propertyRecordId, before, propertyProps, 'property', viewName);
    }

    // 3. Settlement confirmed ticked, or Construction stage set to handover -> the Settled rule in ctrSettled (dry run until switched on).
    const settled = settledTicked || handoverSet
      ? await runSettled({ email, opportunityId, propertyRecordId: propertyRecordId || null, oppBefore, statusInSameSave: 'status' in propertyProps, trigger: settledTicked ? 'tick' : 'handover' })
      : undefined;

    // Shown on every CTRT tab for 2 minutes while GHL's search catches up.
    const saved: Record<string, string> = {};
    for (const [key, value] of Object.entries(changes || {})) if (typeof value === 'string') saved[key] = value;
    if (typeof assignedTo === 'string') saved.assignedTo = assignedTo;
    Object.assign(saved, settled?.verifiedValues || {});
    await rememberSave(opportunityId, saved);

    return NextResponse.json({ success: true, settled });
  } catch (error) {
    console.error('CTR update error:', error);
    return NextResponse.json({ error: 'Failed to update opportunity' }, { status: 500 });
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
async function logEdits(
  email: string | null, opportunityId: string, recordId: string,
  before: Record<string, unknown> | null, written: Record<string, unknown>,
  object: 'property' | 'opportunity', viewName: string | null,
): Promise<void> {
  try {
    const sql = getDb();
    await sql`CREATE TABLE IF NOT EXISTS ctr_edit_log (id serial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), user_email text, opportunity_id text NOT NULL, record_id text NOT NULL, field text NOT NULL, old_value text, new_value text)`;
    await sql`ALTER TABLE ctr_edit_log ADD COLUMN IF NOT EXISTS object text, ADD COLUMN IF NOT EXISTS view_name text`;
    for (const [field, value] of Object.entries(written)) {
      const oldValue = before && field in before ? asText(before[field]) : '(unknown)';
      await sql`INSERT INTO ctr_edit_log (user_email, opportunity_id, record_id, field, old_value, new_value, object, view_name)
        VALUES (${email}, ${opportunityId}, ${recordId}, ${field}, ${oldValue}, ${asText(value)}, ${object}, ${viewName})`;
    }
  } catch (e) {
    console.error('CTR edit log failed:', e);
  }
}
