import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { reviewAccess } from '@/lib/reviewOutcomes/access';
import { loadMeetings } from '@/lib/reviewOutcomes/load';
import { markCcPaysDirty } from '@/lib/reviewOutcomes/ccPays';
import { meetingOwner, saveOutcome } from '@/lib/reviewOutcomes/record';
import { postOutcomeChangeNote } from '@/lib/reviewOutcomes/contactNote';
import { lastSync, loadSettings, logReview } from '@/lib/reviewOutcomes/store';
import { GHL_STATUS_FOR, ghlGetStatus, ghlSetStatus } from '@/lib/reviewOutcomes/sync';
import { gcalCalendars, syncRange } from '@/lib/reviewOutcomes/sync';
import { isYmd, normOutcome, sydYmd, type ReviewData } from '@/lib/reviewOutcomes/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

// Portfolio Review outcomes (item 14). GET: meetings for Sydney days from..to (a range of 31 days or less is refreshed
// from GHL / Google first, read-only). POST: record an outcome in the app DB. Nothing is written to GHL, Calendar or the sheet.
export async function GET(request: NextRequest) {
  const access = await reviewAccess(request.headers);
  if (!access.ok) return json({ error: access.error }, access.status);
  const p = request.nextUrl.searchParams;
  const today = sydYmd(Date.now());
  const from = isYmd(p.get('from')) ? p.get('from')! : today;
  const to = isYmd(p.get('to')) ? p.get('to')! : from;
  if (from > to) return json({ error: 'From is after To.' }, 400);
  try {
    const mode = p.get('sync') || 'auto';
    const days = (Date.parse(to) - Date.parse(from)) / 864e5 + 1;
    const syncWarnings: string[] = mode === 'none' || (mode === 'auto' && days > 31) ? [] : await syncRange(from, to, mode === 'force');
    const settings = await loadSettings();
    const [loaded, sync, calendars] = await Promise.all([loadMeetings(access.viewer, from, to, settings.callCentre, settings.salesAliases, settings.ghlOnlyFrom), lastSync(), gcalCalendars()]);
    const body: ReviewData = {
      viewer: access.viewer,
      settings,
      from,
      to,
      consultants: loaded.consultants,
      ghlUsers: loaded.ghlUsers,
      meetings: loaded.meetings,
      gcalUnmatched: loaded.gcalUnmatched,
      lastSync: sync,
      warnings: [...syncWarnings, ...loaded.warnings],
      gcalCalendars: calendars,
    };
    return json(body);
  } catch (e) {
    console.error('[review-outcomes] load failed:', e);
    return json({ error: (e as Error).message }, 500);
  }
}

export async function POST(request: NextRequest) {
  const access = await reviewAccess(request.headers);
  if (!access.ok) return json({ error: access.error }, access.status);
  const b = (await request.json().catch(() => null)) as { appointmentId?: string; outcome?: string | null; invalidReason?: string | null } | null;
  if (!b?.appointmentId) return json({ error: 'appointmentId is required.' }, 400);
  try {
    const owner = await meetingOwner(b.appointmentId);
    if (!owner) return json({ error: 'Appointment not found.' }, 404);
    const settings = await loadSettings();
    const outcome = b.outcome ?? null;
    if (outcome !== null && !settings.outcomes.includes(outcome)) return json({ error: `Unknown outcome "${outcome}".` }, 400);
    const reason = outcome && /^invalid/i.test(outcome) ? b.invalidReason ?? null : null;
    if (reason !== null && !settings.invalidReasons.includes(reason)) return json({ error: `Unknown reason "${reason}".` }, 400);
    // Saving an outcome records the GHL status the meeting had just before (New or Confirmed) in outcome_prev_status.
    // Clear outcome (JT 2/12) removes only the outcome: GHL goes back to that status, except New, which becomes Confirmed (New cancels the Google invite; tested 2/12), if GHL still shows the cleared outcome.
    // The title (CONFIRMED prefix) is never touched. No recorded status (saved before 2/12) = GHL is left as it is.
    const sql = getDb();
    const [prev] = await sql`SELECT o.outcome, o.outcome_prev_status, m.ghl_status FROM review_meetings m
      LEFT JOIN review_outcomes o ON o.appointment_id = m.appointment_id WHERE m.appointment_id = ${b.appointmentId}`;
    const ghlOn = settings.writeTarget === 'db+ghl';
    const ghlNow = ghlOn ? (await ghlGetStatus(b.appointmentId).catch(() => null)) ?? prev?.ghl_status ?? null : null;
    let status = outcome ? GHL_STATUS_FOR[outcome] : undefined;
    let prevStatus: string | null = prev?.outcome_prev_status ?? null;
    if (!outcome) {
      if (prevStatus && prev?.outcome && GHL_STATUS_FOR[String(prev.outcome)] === ghlNow) status = prevStatus === 'new' ? 'confirmed' : prevStatus;
      prevStatus = null;
    } else if (status && !prevStatus && (ghlNow === 'new' || ghlNow === 'confirmed')) prevStatus = ghlNow;
    await saveOutcome(access.viewer.email, b.appointmentId, outcome, reason);
    if ((prev?.outcome ? normOutcome(String(prev.outcome)) : null) !== outcome) {
      await postOutcomeChangeNote(access.viewer.email, b.appointmentId, outcome).catch((e) => console.error('[review-outcomes] outcome note failed:', e));
    }
    // CC PAYS: flag the AUTOMATED tabs covering this meeting; the page then calls /cc-pays/refresh (cron is the back-up).
    await markCcPaysDirty(b.appointmentId).catch((e) => console.error('[review-outcomes] cc pays flag failed:', e));
    // Phase 2: a deliberate save in the tool always writes the mapped status to GHL (correcting it if set wrong there).
    // The DB save stands even if GHL fails. DNQ reasons stay DB-only.
    let ghl: string | null = null;
    if (ghlOn && status) {
      try {
        await ghlSetStatus(b.appointmentId, status);
        ghl = `GHL set to ${status}`;
        await logReview(access.viewer.email, b.appointmentId, 'ghl_status', { status });
      } catch (e) {
        await logReview(access.viewer.email, b.appointmentId, 'ghl_status_failed', { status, error: (e as Error).message });
        return json({ ok: true, ghlError: `Saved, but GHL wasn't updated: ${(e as Error).message}` });
      }
    }
    if (prevStatus !== (prev?.outcome_prev_status ?? null)) {
      await sql`UPDATE review_outcomes SET outcome_prev_status = ${prevStatus} WHERE appointment_id = ${b.appointmentId}`;
    }
    return json({ ok: true, ghl });
  } catch (e) {
    console.error('[review-outcomes] save failed:', e);
    return json({ error: (e as Error).message }, 500);
  }
}
