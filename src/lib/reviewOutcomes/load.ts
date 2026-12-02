import { getDb } from '@/lib/db';
import { ensureReviewTables } from './store';
import { ghlLocationId, ghlUsers, SECOND_MEETING_CALENDAR_ID } from './sync';
import { matchMeetings, prepareGcal, type RawGcal } from './match';
import { addDays, CASHFLOW_CLUB_FROM, kindOfCalendar, MIN_YMD, DNQ_OUTCOME, normOutcome, RETIRED_OUTCOME, sydYmd, utcCover, type GcalEvent, type MeetingMode, type ScheduleInfo, type OutcomeSource, type ReviewMeeting, type ReviewViewer } from './types';

// Reads meetings for Sydney days from..to from the cache, with recorded outcomes and the matching Google event.

const GHL_OUTCOME: Record<string, string> = { showed: 'Showed', noshow: 'No show', cancelled: 'Cancelled', invalid: 'Invalid (DNQ)' };
const GHL_STATUS: Record<string, string> = { confirmed: 'Confirmed', cancelled: 'Cancelled', showed: 'Showed', noshow: 'No show', invalid: 'Invalid', new: 'New' };

export interface LoadedMeetings {
  meetings: ReviewMeeting[];
  gcalUnmatched: GcalEvent[];
  consultants: string[];
  ghlUsers: { id: string; name: string }[];
  warnings: string[];
}

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : '');

export function meetingMode(location: string): MeetingMode {
  const l = location.trim();
  if (/meet\.google\.com/i.test(l)) return 'Google';
  if (!l || /^https?:\/\//i.test(l) || /^[+\d\s()-]+$/.test(l)) return 'Unknown';
  return 'F2F';
}

/** 'ethan.l@buyersclub.com.au' -> 'Ethan.L' (the sheet's style) when GHL has no name for the email. */
const emailName = (e: string) => e.split('@')[0].split('.').map((s) => s.charAt(0).toUpperCase() + s.slice(1)).join('.');

// Every viewer sees every meeting (JT 11/11); the viewer is kept for the signature.
export async function loadMeetings(_viewer: ReviewViewer, from: string, to: string, callCentre: string[], aliases: Record<string, string> = {}, ghlOnlyFrom: string | null = null): Promise<LoadedMeetings> {
  await ensureReviewTables();
  const sql = getDb();
  const warnings: string[] = [];
  const users = await ghlUsers().catch((e: Error) => {
    warnings.push(`GHL users not loaded (consultant names missing): ${e.message}`);
    return [];
  });
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const staffByEmail = new Map(users.map((u) => [u.email, u.name]));
  const userEmail = new Map(users.map((u) => [u.id, u.email]));
  const cc = new Set(callCentre.map((e) => e.toLowerCase()));
  const loc = ghlLocationId();

  const { start, end } = utcCover(addDays(from, -3), addDays(to, 3));
  const rows = await sql`SELECT m.appointment_id, m.calendar_id, m.calendar_name, m.contact_id, m.assigned_user_id, m.start_at, m.ghl_status, m.title,
      m.created_by, m.created_source, m.address, m.meeting_source, m.meeting_source_level, m.meeting_source_detail, c.name AS contact_name, c.email AS contact_email, c.phones, c.lead_source, c.referrer,
      o.outcome, o.invalid_reason, o.note, o.source, o.source_ref, o.recorded_by, o.recorded_at,
      o.confirmed, o.confirmed_by, o.tlc, o.tlc_by, o.note_reason, o.note_next_action, o.note_by, o.note_at, o.note_ghl_id, o.note_ghl_error
    FROM review_meetings m
    LEFT JOIN review_contacts c ON c.contact_id = m.contact_id
    LEFT JOIN review_outcomes o ON o.appointment_id = m.appointment_id
    WHERE NOT m.deleted AND m.calendar_id IS DISTINCT FROM ${SECOND_MEETING_CALENDAR_ID} AND m.start_at >= ${start.toISOString()}::timestamptz AND m.start_at < ${end.toISOString()}::timestamptz
    ORDER BY m.start_at`;
  const gRows = await sql`SELECT event_id, start_at, all_day, start_raw, summary, description, location, organizer, attendees, calendars, cancelled
    FROM review_gcal_events WHERE start_at >= ${start.toISOString()}::timestamptz AND start_at < ${end.toISOString()}::timestamptz
      AND COALESCE(summary, '') !~* '(follow[ -]?up|2nd meeting|second meeting)'`;

  const raw: RawGcal[] = gRows.map((g) => ({
    id: String(g.event_id),
    t: Date.parse(iso(g.start_at)),
    allDay: !!g.all_day,
    ymd: g.all_day ? String(g.start_raw).slice(0, 10) : sydYmd(iso(g.start_at)),
    summary: String(g.summary || ''),
    description: String(g.description || ''),
    organizer: String(g.organizer || ''),
    attendees: (g.attendees as { email: string; name: string }[]) || [],
    cancelled: !!g.cancelled,
  }));
  const calendarsOf = new Map(gRows.map((g) => [String(g.event_id), (g.calendars as string[]) || []]));
  const locationOf = new Map(gRows.map((g) => [String(g.event_id), String(g.location || '')]));
  const prepared = prepareGcal(raw, users.map((u) => u.name));
  const toEvent = (e: (typeof prepared)[number]): GcalEvent => ({
    id: e.id,
    start: new Date(e.t).toISOString(),
    allDay: e.allDay,
    ymd: e.ymd,
    title: e.summary,
    staff: e.staffEmails.map((m) => staffByEmail.get(m) || m).join(', '),
    staffEmails: e.staffEmails,
    calendars: calendarsOf.get(e.id) || [],
    location: locationOf.get(e.id) || '',
    mode: meetingMode(locationOf.get(e.id) || ''),
    cancelled: !!e.cancelled,
  });
  const eventById = new Map(prepared.map((e) => [e.id, e]));

  const kindOf = (r: Record<string, unknown>) => kindOfCalendar(String(r.calendar_id));
  const isNl = (r: Record<string, unknown>) => kindOf(r) === 'NL';
  // Cashflow Club counts from its start week only (JT 26/11).
  const kindOk = (r: Record<string, unknown>, ymd: string) => kindOf(r) !== 'CF' || ymd >= CASHFLOW_CLUB_FROM;
  const base = rows.map((r) => {
    const startIso = iso(r.start_at);
    return { r, startIso, t: Date.parse(startIso), ymd: sydYmd(startIso), name: String(r.contact_name || r.title || '') };
  }).filter((b) => kindOk(b.r, b.ymd));
  // Google invite matching is for Portfolio Review; Presentation 1 and Cashflow Club take Google/F2F from the GHL appointment.
  const matches = matchMeetings(
    base.filter((b) => kindOf(b.r) === 'PR').map((b) => ({ id: String(b.r.appointment_id), t: b.t, ymd: b.ymd, name: b.name, email: String(b.r.contact_email || ''), phones: (b.r.phones as string[]) || [] })),
    prepared,
  );

  // Presentation Meeting One: outcome, Google/F2F and booker from the one-time CALENDAR SCHEDULE 2026 snapshot (JT 12/11,
  // Mar-Nov 2026; the sheet is no longer read). From Settings' "GHL only from" day, no sheet data is used (JT 4/11).
  const sheetOk = (ymd: string) => !ghlOnlyFrom || ymd < ghlOnlyFrom;
  const nlIds = base.filter((b) => isNl(b.r) && b.ymd >= from && b.ymd <= to && sheetOk(b.ymd)).map((b) => String(b.r.appointment_id));
  const snapRows = nlIds.length
    ? await sql`SELECT appointment_id, outcome, mode, booker, schedule FROM review_schedule_snapshot
        WHERE appointment_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(nlIds)}::jsonb))`
    : [];
  const snapByAppt = new Map(snapRows.map((s) => [String(s.appointment_id), {
    outcome: (s.outcome as string | null) || null,
    mode: (s.mode as MeetingMode | null) || null,
    booker: (s.booker as string | null) || null,
    schedule: (s.schedule as ScheduleInfo | null) || null,
  }]));

  // A meeting moved in GHL shows only at its current date (JT 27/11); "Moved from" = its start before the last move to another day.
  const inRange = base.filter((b) => b.ymd >= from && b.ymd <= to);
  const moveRows = inRange.length
    ? await sql`SELECT appointment_id, old_start FROM review_meeting_moves
        WHERE appointment_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(inRange.map((b) => String(b.r.appointment_id)))}::jsonb)) ORDER BY seen_at DESC, id DESC`
    : [];
  const movedFrom = new Map<string, string>();
  const ymdOf = new Map(inRange.map((b) => [String(b.r.appointment_id), b.ymd]));
  for (const r of moveRows) {
    const id = String(r.appointment_id); const old = iso(r.old_start);
    if (!movedFrom.has(id) && sydYmd(old) !== ymdOf.get(id)) movedFrom.set(id, old);
  }

  const now = Date.now();
  const meetings: ReviewMeeting[] = inRange
    // Rescheduled is retired (JT 27/11): a meeting saved as Rescheduled is left out of the list and Stats, unless it was
    // moved to another day in GHL, when it shows at its new date with no outcome.
    .filter((b) => {
      const id = String(b.r.appointment_id);
      const saved = b.r.outcome || snapByAppt.get(id)?.outcome;
      return saved !== RETIRED_OUTCOME || movedFrom.has(id);
    })
    .map(({ r, startIso, t, ymd, name }) => {
      const status = String(r.ghl_status || '');
      const dbOutcome = r.outcome && r.outcome !== RETIRED_OUTCOME && (r.source !== 'sheet' || sheetOk(ymd)) ? normOutcome(String(r.outcome)) : null;
      // A meeting still to come can't have showed / no-showed: such a GHL status is left over from before a move.
      const ghlOutcome = t > now && (status === 'showed' || status === 'noshow') ? null : GHL_OUTCOME[status] || null;
      const kind = kindOf(r);
      const nl = kind === 'NL';
      const snap = nl ? snapByAppt.get(String(r.appointment_id)) : undefined;
      const sr = snap?.schedule || undefined;
      const schedOutcome = snap?.outcome && snap.outcome !== RETIRED_OUTCOME ? normOutcome(snap.outcome) : null;
      // From the GHL-only date (JT 2/12, item 1): GHL's status is the outcome, and DNQ is the tool's sub-value under Showed.
      // Before it, history stays frozen (item 11): tool, then the Calendar Schedule copy, then GHL.
      const live = !sheetOk(ymd);
      const liveOutcome = ghlOutcome === 'Showed' && dbOutcome === DNQ_OUTCOME ? DNQ_OUTCOME : ghlOutcome;
      const outcome = live ? liveOutcome : dbOutcome || schedOutcome || ghlOutcome;
      const outcomeSource: OutcomeSource | null = live
        ? (liveOutcome ? (dbOutcome === liveOutcome ? 'tool' : 'ghl') : null)
        : dbOutcome ? (r.source === 'sheet' ? 'sheet' : 'tool') : schedOutcome ? 'schedule' : ghlOutcome ? 'ghl' : null;
      const m = kind === 'PR' ? matches.get(String(r.appointment_id)) : undefined;
      const ev = m ? eventById.get(m.eventId) : undefined;
      const consEmail = userEmail.get(String(r.assigned_user_id || ''));
      // Booker (JT 3/11). GHL appointments carry no guests, so on the GHL side it is the user who created the appointment,
      // when they are Call Centre staff. Else a Call Centre attendee on the Google invite. Created by the consultant themselves =
      // self-booked (the sheet's Agent is then the consultant, so it is not used). Else NL falls back to the sheet's Agent.
      const createdEmail = (userEmail.get(String(r.created_by || '')) || '').toLowerCase();
      const ghlBooker = cc.has(createdEmail) && createdEmail !== consEmail ? createdEmail : null;
      const inviteBooker = ev?.attendees.map((a) => a.email).find((e) => cc.has(e) && e !== consEmail) || null;
      const bookerEmail = ghlBooker || inviteBooker;
      const selfBooked = !!r.created_by && r.created_by === r.assigned_user_id;
      const sheetBooker = nl && !bookerEmail && !selfBooked && snap?.booker ? snap.booker : null;
      // Booker = GHL created-by user (JT 11/11), else invite / sheet. No per-row override (JT 12/11).
      const createdName = r.created_by ? userName.get(String(r.created_by)) || (createdEmail ? emailName(createdEmail) : null) : null;
      const autoBooker = createdName || (bookerEmail ? staffByEmail.get(bookerEmail) || emailName(bookerEmail) : sheetBooker);
      return {
        id: String(r.appointment_id),
        calendar: String(r.calendar_name),
        kind,
        schedule: sr ? { tab: sr.tab, lead: sr.lead, sat: sr.sat, outcome: sr.outcome, agent: sr.agent, location: sr.location } : null,
        start: startIso,
        ymd,
        past: t <= now,
        contactId: String(r.contact_id || ''),
        // * = GHL wouldn't return the contact, so the name is the appointment title (explained in Settings).
        contactName: r.contact_name ? name : `${name || '(no name)'}*`,
        contactEmail: String(r.contact_email || ''),
        leadSource: (r.lead_source as string | null) || null,
        referrer: (r.referrer as string | null) || null,
        meetingSource: (r.meeting_source as string | null) || null,
        meetingSourceLevel: (r.meeting_source_level as ReviewMeeting['meetingSourceLevel']) || null,
        meetingSourceDetail: (r.meeting_source_detail as string | null) || null,
        selfBooked,
        contactLink: r.contact_id && loc ? `https://app.gohighlevel.com/v2/location/${loc}/contacts/detail/${r.contact_id}` : '',
        consultantId: String(r.assigned_user_id || ''),
        consultant: userName.get(String(r.assigned_user_id || '')) || '(unassigned)',
        ghlStatus: GHL_STATUS[status] || status,
        title: String(r.title || ''),
        outcome,
        outcomeSource,
        invalidReason: (live ? outcome === DNQ_OUTCOME : !!dbOutcome) ? (r.invalid_reason as string | null) : null,
        note: (r.note as string | null) || null,
        noteReason: (r.note_reason as string | null) || null,
        noteNextAction: (r.note_next_action as string | null) || null,
        noteBy: (r.note_by as string | null) || null,
        noteAt: r.note_at ? iso(r.note_at) : null,
        confirmed: /^CONFIRMED\b/i.test(String(r.title || '')),
        confirmedBy: /^CONFIRMED\b/i.test(String(r.title || '')) ? (r.confirmed_by as string | null) || null : null,
        noteGhlId: (r.note_ghl_id as string | null) || null,
        noteGhlError: (r.note_ghl_error as string | null) || null,
        tlc: !!r.tlc,
        tlcBy: (r.tlc_by as string | null) || null,
        sourceRef: dbOutcome ? (r.source_ref as string | null) || null : schedOutcome && sr ? `Calendar schedule snapshot (12/11/2026), tab "${sr.tab}": ${[sr.sat, sr.outcome].filter(Boolean).join(' / ')}` : null,
        recordedBy: dbOutcome ? String(r.recorded_by) : null,
        recordedAt: dbOutcome ? iso(r.recorded_at) : null,
        gcal: m && ev ? { event: toEvent(ev), basis: m.basis, minutesApart: m.minutesApart } : null,
        booker: autoBooker,
        bookerEmail: createdName ? createdEmail || null : bookerEmail,
        bookerFrom: createdName ? (ghlBooker ? 'ghl' : selfBooked ? 'self' : 'created') : inviteBooker ? 'invite' : sheetBooker ? 'sheet'
          : r.created_source === 'booking_widget' ? 'online' : null,
        createdByEmail: createdEmail || null,
        mode: kind === 'PR' ? (ev ? meetingMode(locationOf.get(ev.id) || '') : 'Unknown')
          : snap?.mode && snap.mode !== 'Unknown' ? snap.mode : meetingMode(String(r.address || '')),
        movedFrom: movedFrom.get(String(r.appointment_id)) || null,
      };
    });

  const matchedIds = new Set([...matches.values()].map((m) => m.eventId));
  const lo = from < MIN_YMD ? MIN_YMD : from;
  const gcalUnmatched = prepared
    .filter((e) => e.ymd >= lo && e.ymd <= to && !matchedIds.has(e.id) && !e.cancelled)
    .sort((a, b) => a.t - b.t)
    .map(toEvent);

  return { meetings, gcalUnmatched, consultants: [...new Set(meetings.map((m) => m.consultant))].sort(),
    ghlUsers: users.filter((u) => u.name).map((u) => ({ id: u.id, name: u.name })).sort((a, b) => a.name.localeCompare(b.name)), warnings };
}
