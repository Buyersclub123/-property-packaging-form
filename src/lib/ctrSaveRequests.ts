import { getDb } from '@/lib/db';
import { performCtrSave, requestFields, type CtrSaveBody, type CtrSaveResult } from '@/lib/ctrSave';
import { sendCtrAlert } from '@/app/api/contract-team-reporting/alerts';
import { fieldLabel } from '@/lib/editHistory';

// CTRT saves as Requested -> Saved / Failed (JT 16/12). Every save is recorded in ctr_save_requests when it reaches the
// tool. GHL busy or down: it stays Requested and is tried again about once a minute (save-retry-cron) for up to
// 15 minutes. GHL rejecting the value, a newer change to the same field, or the 15 minutes running out: Failed, with
// the reason shown in Edit history. Fields GHL accepts are logged in ctr_edit_log with the request's id.

export const RETRY_FOR_MINUTES = 15;
const BACKGROUND_EVERY_SECONDS = 60;
/** Save All rows recorded up front wait this long for the browser to send them before the background takes over. */
export const BATCH_FIRST_TRY_SECONDS = 90;
/** Longer than the background run's 5 minutes, so a try that is still running is never started a second time. */
const LOCK_SECONDS = 330;

export type SaveStatus = 'requested' | 'saved' | 'failed';

export interface SaveRequest {
  id: number;
  created_at: Date | string;
  user_email: string | null;
  opportunity_id: string;
  record_id: string;
  body: CtrSaveBody;
  status: SaveStatus;
  attempts: number;
  opp_done: boolean;
  note: string | null;
  deadline: Date | string;
}

export type AttemptOutcome =
  | { status: 'saved'; settled?: Extract<CtrSaveResult, { kind: 'saved' }>['settled'] }
  | { status: 'requested'; error: string }
  | { status: 'failed'; error: string; httpStatus: number };

let ready: Promise<void> | null = null;
export function ensureRequestsTable(): Promise<void> {
  ready ??= (async () => {
    const sql = getDb();
    await sql`CREATE TABLE IF NOT EXISTS ctr_save_requests (
      id serial PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      user_email text, opportunity_id text NOT NULL, record_id text NOT NULL DEFAULT '', view_name text, body jsonb NOT NULL,
      status text NOT NULL DEFAULT 'requested', attempts integer NOT NULL DEFAULT 0, opp_done boolean NOT NULL DEFAULT false,
      note text, last_error text, next_try_at timestamptz NOT NULL DEFAULT now(), deadline timestamptz NOT NULL, locked_until timestamptz)`;
    await sql`CREATE INDEX IF NOT EXISTS ctr_save_requests_open ON ctr_save_requests (status, next_try_at)`;
    await sql`ALTER TABLE ctr_edit_log ADD COLUMN IF NOT EXISTS request_id integer`;
  })().catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

/** Only the fields a save needs; anything else the browser sent is dropped. */
export function saveBodyFrom(raw: Record<string, unknown>): CtrSaveBody {
  return {
    opportunityId: String(raw.opportunityId || ''),
    changes: raw.changes && typeof raw.changes === 'object' ? (raw.changes as Record<string, unknown>) : {},
    ...(raw.assignedTo !== undefined ? { assignedTo: raw.assignedTo === null ? '' : String(raw.assignedTo) } : {}),
    ...(raw.propertyRecordId ? { propertyRecordId: String(raw.propertyRecordId) } : {}),
    viewName: typeof raw.viewName === 'string' ? raw.viewName.slice(0, 200) : null,
    before: raw.before && typeof raw.before === 'object' ? (raw.before as Record<string, unknown>) : null,
  };
}

export async function createRequest(email: string | null, body: CtrSaveBody, firstTryInSeconds = 0): Promise<number> {
  await ensureRequestsTable();
  const sql = getDb();
  // The same save pressed again while the first is still Requested (e.g. held while GHL is busy) carries on with the
  // first, with a fresh 15 minutes, instead of a second request that would replace it and leave it showing Failed.
  // Only when nothing newer has been saved on the deal since.
  const assigned = body.assignedTo === undefined ? null : JSON.stringify(body.assignedTo);
  const again = await sql`UPDATE ctr_save_requests SET deadline = now() + make_interval(mins => ${RETRY_FOR_MINUTES}),
      next_try_at = LEAST(next_try_at, now() + make_interval(secs => ${firstTryInSeconds})), updated_at = now()
    WHERE id = (SELECT r.id FROM ctr_save_requests r WHERE r.status = 'requested' AND r.user_email IS NOT DISTINCT FROM ${email}
      AND r.opportunity_id = ${body.opportunityId} AND r.record_id = ${body.propertyRecordId || ''}
      AND r.body->'changes' = ${JSON.stringify(body.changes || {})}::jsonb
      AND (r.body->'assignedTo') IS NOT DISTINCT FROM ${assigned}::jsonb
      AND NOT EXISTS (SELECT 1 FROM ctr_save_requests n WHERE n.opportunity_id = r.opportunity_id AND n.id > r.id)
      ORDER BY r.id DESC LIMIT 1)
    RETURNING id`;
  if (again[0]) return Number(again[0].id);
  const rows = await sql`INSERT INTO ctr_save_requests (user_email, opportunity_id, record_id, view_name, body, next_try_at, deadline)
    VALUES (${email}, ${body.opportunityId}, ${body.propertyRecordId || ''}, ${body.viewName ?? null}, ${JSON.stringify(body)}::jsonb,
      now() + make_interval(secs => ${firstTryInSeconds}), now() + make_interval(mins => ${RETRY_FOR_MINUTES}))
    RETURNING id`;
  return Number(rows[0].id);
}

export async function getRequest(id: number): Promise<SaveRequest | null> {
  await ensureRequestsTable();
  const rows = await getDb()`SELECT * FROM ctr_save_requests WHERE id = ${id}`;
  return (rows[0] as SaveRequest) ?? null;
}

const sydney = (v: Date | string) =>
  new Date(v).toLocaleString('en-AU', { timeZone: 'Australia/Sydney', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });

/** Safety check before a try: a newer change to one of the same fields means this save must not overwrite it. */
async function newerChange(r: SaveRequest): Promise<string | null> {
  const mine = requestFields(r.body, r.opp_done);
  if (!mine.length) return null;
  const same = (object: string, field: string) => mine.find((m) => m.object === object && m.field === field);
  const sql = getDb();
  const newer = await sql`SELECT id, user_email, created_at, body, opp_done FROM ctr_save_requests
    WHERE opportunity_id = ${r.opportunity_id} AND id > ${r.id} AND status <> 'failed' ORDER BY id LIMIT 50`;
  for (const n of newer) {
    const hit = requestFields(n.body as CtrSaveBody).find((f) => same(f.object, f.field));
    if (hit) return `Not sent: replaced by a newer save of ${fieldLabel(hit.object, hit.field)} by ${n.user_email || 'someone'} at ${sydney(n.created_at)}, so this older one can't overwrite it`;
  }
  const logged = await sql`SELECT user_email, at, object, field FROM ctr_edit_log
    WHERE opportunity_id = ${r.opportunity_id} AND at > ${r.created_at} AND (request_id IS NULL OR request_id <> ${r.id})
    ORDER BY at DESC LIMIT 100`;
  for (const l of logged) {
    const object = l.object === 'opportunity' ? 'opportunity' : 'property';
    if (same(object, l.field)) return `Not sent: ${l.user_email || 'someone'} changed ${fieldLabel(object, l.field)} at ${sydney(l.at)}, after this save was requested`;
  }
  return null;
}

/** GHL's own message where it gives one, else the start of its reply. */
function ghlReason(detail: string): string {
  try {
    const j = JSON.parse(detail);
    const m = Array.isArray(j.message) ? j.message.join('; ') : j.message || j.error;
    if (m) return String(m).slice(0, 300);
  } catch { /* not JSON */ }
  return detail.slice(0, 300);
}

async function finish(r: SaveRequest, status: 'saved' | 'failed', note: string | null, extra: { oppDone?: boolean; lastError?: string } = {}): Promise<void> {
  await getDb()`UPDATE ctr_save_requests SET status = ${status}, note = ${note}, locked_until = NULL, updated_at = now(),
    opp_done = ${extra.oppDone ?? r.opp_done}, last_error = COALESCE(${extra.lastError ?? null}, last_error) WHERE id = ${r.id}`;
}

async function alertFailed(r: SaveRequest, reason: string): Promise<void> {
  await sendCtrAlert({
    type: 'save-failed',
    subject: 'A CTRT save did not reach GHL',
    reason: `A CTRT save was marked Failed: ${reason}`,
    impact: 'The change is NOT in GHL. It shows as Failed in Edit history (New Initiatives > Edit history, Status: Failed).',
    action: 'Check GHL API status. Ask the person to make the change again once GHL is accepting saves.',
    detailsHtml: `<p>Saved by: ${r.user_email || '(no login)'}</p><p>Opportunity: ${r.opportunity_id}</p><p>Requested: ${sydney(r.created_at)} (Sydney)</p><p>Fields: ${requestFields(r.body).map((f) => fieldLabel(f.object, f.field)).join(', ')}</p>`,
  });
}

/**
 * One try at a request. maxRetries = GHL retries within this try (1 while the person waits, so they hear quickly;
 * default for Save All and the background). Only one try runs at a time per request.
 */
export async function attemptRequest(id: number, maxRetries?: number): Promise<AttemptOutcome> {
  await ensureRequestsTable();
  const sql = getDb();
  // One save per deal at a time, so an older save still being sent can't land after a newer one and overwrite it.
  const claimed = await sql`UPDATE ctr_save_requests r SET locked_until = now() + make_interval(secs => ${LOCK_SECONDS}), attempts = attempts + 1, updated_at = now()
    WHERE r.id = ${id} AND r.status = 'requested' AND (r.locked_until IS NULL OR r.locked_until < now())
      AND NOT EXISTS (SELECT 1 FROM ctr_save_requests o WHERE o.opportunity_id = r.opportunity_id AND o.id <> r.id
        AND o.status = 'requested' AND o.locked_until > now())
    RETURNING *`;
  const r = claimed[0] as SaveRequest | undefined;
  if (!r) {
    const cur = (await getRequest(id)) as (SaveRequest & { locked_until: Date | string | null }) | null;
    if (!cur) return { status: 'failed', error: 'Save request not found', httpStatus: 404 };
    if (cur.status === 'saved') return { status: 'saved' };
    if (cur.status === 'failed') return { status: 'failed', error: cur.note || 'Failed', httpStatus: 409 };
    const mineRunning = cur.locked_until && new Date(cur.locked_until).getTime() > Date.now();
    return { status: 'requested', error: mineRunning ? 'Another try is already running' : 'Waiting for another save on this deal to finish' };
  }

  try {
    const clash = await newerChange(r);
    if (clash) {
      await finish(r, 'failed', clash);
      return { status: 'failed', error: clash, httpStatus: 409 };
    }
    const result = await performCtrSave(r.user_email, r.body, { maxRetries, skipOpportunity: r.opp_done, requestId: r.id });
    return await record(r, result);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('CTR save request try failed:', r.id, e);
    return record(r, { kind: 'busy', status: 500, error: 'Save error', detail: msg, part: 'opportunity', oppDone: r.opp_done });
  }
}

async function record(r: SaveRequest, result: CtrSaveResult): Promise<AttemptOutcome> {
  if (result.kind === 'saved') {
    const mins = Math.round((Date.now() - new Date(r.created_at).getTime()) / 60_000);
    const note = r.attempts > 1 ? `Saved on try ${r.attempts}${mins >= 1 ? `, ${mins} min after it was requested` : ''}` : null;
    await finish(r, 'saved', note, { oppDone: true });
    return { status: 'saved', settled: result.settled };
  }
  if (result.kind === 'invalid') {
    const note = `Not sent to GHL: ${result.error}`;
    await finish(r, 'failed', note);
    return { status: 'failed', error: result.error, httpStatus: result.status };
  }
  const reason = ghlReason(result.detail);
  if (result.kind === 'rejected') {
    const note = `GHL rejected the ${result.part === 'property' ? 'Property Record' : 'opportunity'} update (HTTP ${result.status}): ${reason}`;
    await finish(r, 'failed', note, { oppDone: result.oppDone, lastError: result.detail });
    await alertFailed(r, note);
    return { status: 'failed', error: note, httpStatus: result.status };
  }
  if (Date.now() >= new Date(r.deadline).getTime()) {
    const note = `GHL still wasn't accepting the save after ${RETRY_FOR_MINUTES} minutes (last reply HTTP ${result.status}: ${reason})`;
    await finish(r, 'failed', note, { oppDone: result.oppDone, lastError: result.detail });
    await alertFailed(r, note);
    return { status: 'failed', error: note, httpStatus: 503 };
  }
  const note = `GHL busy (HTTP ${result.status}). Trying again about once a minute until ${sydney(r.deadline)}`;
  await getDb()`UPDATE ctr_save_requests SET note = ${note}, last_error = ${result.detail}, opp_done = ${result.oppDone}, locked_until = NULL,
    next_try_at = now() + make_interval(secs => ${BACKGROUND_EVERY_SECONDS}), updated_at = now() WHERE id = ${r.id}`;
  return { status: 'requested', error: result.error };
}

/**
 * The background retry (every minute): tries what is due, oldest first. A save past its 15 minutes gets one last
 * try and is Failed only if GHL is still busy then (record()), so GHL coming back just before the end still saves it.
 */
export async function runBackgroundRetries(budgetMs = 240_000): Promise<{ tried: number; saved: number; failed: number; stillRequested: number }> {
  await ensureRequestsTable();
  const sql = getDb();
  const started = Date.now();
  const summary = { tried: 0, saved: 0, failed: 0, stillRequested: 0 };
  const due = await sql`SELECT id FROM ctr_save_requests WHERE status = 'requested' AND (next_try_at <= now() OR deadline <= now())
    AND (locked_until IS NULL OR locked_until < now()) ORDER BY id LIMIT 25`;
  for (const { id } of due) {
    if (Date.now() - started > budgetMs) break;
    const out = await attemptRequest(Number(id));
    summary.tried++;
    if (out.status === 'saved') summary.saved++;
    else if (out.status === 'failed') summary.failed++;
    else summary.stillRequested++;
  }
  return summary;
}
