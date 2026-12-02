// Portfolio Review outcomes tool (portfolio backlog item 14) - shared types. Phase 1 stores outcomes in the app DB only.
import type { MeetingSourceLevel } from './meetingSource';

export const MIN_YMD = '2024-07-01';
export const TOOL_HREF = '/team/sales/review-outcomes';
export const RECORDERS_GROUP = 'Review recorders';
export const DISCREPANCY_MINUTES = 15;

export type WriteTarget = 'db' | 'db+ghl';

export type MeetingMode = 'Google' | 'F2F' | 'Unknown';

/** PR = Portfolio Review Meeting; NL = Presentation Meeting One (Presentation 1; no New Lead / Referral split, JT 12/11);
 *  CF = Cashflow Club Induction Call. The calendar sets the type. */
export type MeetingKind = 'PR' | 'NL' | 'CF';
export const NEW_LEAD_CALENDAR_ID = 'OfHMBFJUzIEMAx7UGZrR';
export const CASHFLOW_CLUB_CALENDAR_ID = 'qmizFGxloa0uIBhJTRIv';
/** Cashflow Club meetings count from the first call in GHL, Mon 26/10/2026 (JT 27/11). */
export const CASHFLOW_CLUB_FROM = '2026-10-26';
export const MEETING_KINDS: MeetingKind[] = ['NL', 'PR', 'CF'];
export const KIND_LABEL: Record<MeetingKind, string> = { NL: 'Presentation 1', PR: 'Portfolio Review', CF: 'Cashflow Club' };
export const kindOfCalendar = (calendarId: string): MeetingKind =>
  calendarId === NEW_LEAD_CALENDAR_ID ? 'NL' : calendarId === CASHFLOW_CLUB_CALENDAR_ID ? 'CF' : 'PR';

/** The matching row of the team's CALENDAR SCHEDULE sheet (NL meetings only). */
export interface ScheduleInfo {
  tab: string;
  lead: string;
  sat: string;
  outcome: string;
  agent: string;
  location: string;
}

export type StatsKind = 'day' | 'week' | 'month' | 'quarter' | 'ytd' | 'year' | 'all';

/** Scheduled stats email (Settings). Sydney time; nothing is sent while disabled or with no recipients. */
export interface StatsEmailSettings {
  enabled: boolean;
  recipients: string[];
  /** 0 = Sunday ... 5 = Friday. */
  day: number;
  /** Sydney hour, 0-23. */
  hour: number;
  periods: StatsKind[];
  /** Workspace mailbox the email is sent from. */
  sender: string;
  lastSent: string | null;
}

export const DEFAULT_STATS_EMAIL: StatsEmailSettings = {
  enabled: false,
  recipients: [],
  day: 5,
  hour: 8,
  periods: ['week', 'month'],
  sender: 'john.t@buyersclub.com.au',
  lastSent: null,
};

export interface StatTarget {
  booked: number;
  sat: number;
}

export interface ReviewSettings {
  outcomes: string[];
  invalidReasons: string[];
  /** Call Centre staff emails: an invite attendee on this list (not the meeting's consultant) is the booker. */
  callCentre: string[];
  /** Monthly Booked / Sat targets by consultant or booker name (Stats tab). */
  targets: Record<string, StatTarget>;
  /** Legacy (Tracking-sheet nicknames); no longer used now Sold comes from GHL. */
  salesAliases: Record<string, string>;
  writeTarget: WriteTarget;
  /** Phase 2 (write-back to GHL) is not approved; the switch stays greyed out while false. */
  phase2Approved: boolean;
  /** Meetings on or after this day use GHL only (no calendar schedule sheet, no imported sheet outcomes). Null = not yet. */
  ghlOnlyFrom: string | null;
}

/** Type of the client's last reported meeting on or before signing (GHL); 'No meeting Sale' = none on the reported calendars. */
export type SaleSource = 'Presentation 1' | 'PR' | 'Cashflow Club' | 'No meeting Sale';
/** A sale with no Presentation 1, PR or Cashflow Club meeting on or before signing (JT 27/11). */
export const NO_MEETING_SALE: SaleSource = 'No meeting Sale';
export const SALE_SOURCES: SaleSource[] = ['Presentation 1', 'PR', 'Cashflow Club', NO_MEETING_SALE];
export const SALE_SOURCE_OF_KIND: Record<MeetingKind, SaleSource> = { NL: 'Presentation 1', PR: 'PR', CF: 'Cashflow Club' };

/** A GHL sign-up: an opportunity in a post-sale pipeline with "Date signed up" set (= moved to Sale Administration). */
export interface Sale {
  /** GHL opportunity id. */
  id: string;
  contactId: string;
  client: string;
  signed: string;
  /** GHL opportunity Total Fee (period views only; not in the weekly stats). */
  fee: number;
  pipeline: string;
  stage: string;
  /** Consultant of the attributed meeting, else the opportunity owner. */
  consultant: string;
  consultantId: string;
  /** Booker of the attributed meeting: 'Self-booked', 'Booked online', 'No booker found', or blank when there is no meeting. */
  cc: string;
  source: SaleSource;
  /** Attributed meeting (last reported meeting on or before signing). */
  meetingId: string | null;
  meetingYmd: string | null;
  /** Cancelled = GHL opportunity status Lost with a Refund lost reason. */
  cancelled: boolean;
  lostReason: string;
  meetingSource: string;
  meetingSourceTip: string;
}

export interface SalesData {
  sales: Sale[];
  syncedAt: string | null;
  warnings: string[];
}

/** No longer an outcome (JT 27/11): a meeting moved in GHL simply sits at its new date. Saved values are hidden. */
export const RETIRED_OUTCOME = 'Rescheduled';
/** Not sat is retired (JT 2/12): past Not sat meetings count as No show. */
export const NOT_SAT = 'Not sat';
export const normOutcome = (o: string) => (o === NOT_SAT ? 'No show' : o);
/** DNQ (JT 2/12): a tool-only sub-value under GHL Showed. Stored as 'Invalid (DNQ)' so history keeps counting the same. */
export const DNQ_OUTCOME = 'Invalid (DNQ)';
export const outcomeLabel = (o: string) => (o === DNQ_OUTCOME ? 'Showed - DNQ' : o);

export const NOTE_REASONS = ["Can't afford", 'Timing', 'Went elsewhere', 'Other'];
export const NOTE_NEXT_ACTIONS = ['Call to rebook', 'Nurture', 'No action'];

export const DEFAULT_SETTINGS: ReviewSettings = {
  outcomes: ['Showed', 'No show', 'Invalid (DNQ)', 'Cancelled'],
  invalidReasons: ["Can't afford to buy again", 'Not ready', 'Waiting on a sale', 'Restructure', 'Divorce'],
  // Seeded from staff seen on Portfolio Review invites (JT 31/10: Carmen is a referrer, not Call Centre).
  callCentre: [
    'adrian.p@buyersclub.com.au', 'cooper.r@buyersclub.com.au', 'ethan.l@buyersclub.com.au', 'ethan.w@buyersclub.com.au',
    'mahdi.s@buyersclub.com.au', 'ninos.e@buyersclub.com.au', 'haydar.a@buyersclub.com.au', 'dion.k@buyersclub.com.au',
    'joel.r@buyersclub.com.au', 'aaditya.m@buyersclub.com.au', 'jessica.k@buyersclub.com.au', 'jackson.p@buyersclub.com.au',
    'rupert.e@buyersclub.com.au', 'isabella.k@buyersclub.com.au', 'jerry.h@buyersclub.com.au', 'joshua.o@buyersclub.com.au',
    'omar.n@buyersclub.com.au', 'jonathan.g@buyersclub.com.au', 'amy.y@buyersclub.com.au', 'petra.h@buyersclub.com.au',
  ],
  targets: {},
  // Tracking-sheet nicknames that don't match a GHL / Call Centre name on their own.
  salesAliases: { Aadi: 'Adi Manek', Josh: 'Joshua.O', Jess: 'Jessica.K', 'Caro Surace': 'Carlo Surace' },
  writeTarget: 'db',
  phase2Approved: false,
  ghlOnlyFrom: null,
};

const dmyOf = (ymd: string) => ymd.slice(0, 10).split('-').reverse().join('/');

/** "Source of data" text for Settings and Stats. */
const SNAPSHOT = 'a one-time snapshot of the CALENDAR SCHEDULE 2026 sheet (taken 12/11/2026; Presentation Meeting One, Mar-Nov 2026; the sheet is no longer read, so later edits change nothing)';
export function dataSourceText(s: Pick<ReviewSettings, 'ghlOnlyFrom'>): string {
  return s.ghlOnlyFrom
    ? `Source of data: before ${dmyOf(s.ghlOnlyFrom)}, GHL calendar enhanced with ${SNAPSHOT}. From ${dmyOf(s.ghlOnlyFrom)}, GHL calendar only.`
    : `Source of data: GHL calendar, enhanced with ${SNAPSHOT}.`;
}

/** Where each figure on Stats comes from (Settings and the Stats banner). */
export function dataSourceLines(s: Pick<ReviewSettings, 'ghlOnlyFrom'>): string[] {
  const copy = 'the CALENDAR SCHEDULE snapshot';
  const until = s.ghlOnlyFrom ? ` (before ${dmyOf(s.ghlOnlyFrom)} only)` : '';
  return [
    dataSourceText(s),
    `Meetings, date, consultant and GHL status: GHL Portfolio Review Meeting, Presentation Meeting One and Cashflow Club Induction Call calendars (Cashflow Club from ${dmyOf(CASHFLOW_CLUB_FROM)}; follow-up meetings excluded).`,
    'Moved meetings: to reschedule, move the appointment in GHL. It keeps its booker, shows only at its new date ("Moved from …") and counts once there; when it moves (another day or only another time), an outcome already saved is cleared in the tool. If it was Confirmed, CONFIRMED is taken off its GHL title so it can be confirmed again. Its GHL status and Google invite stay as they are. A meeting cancelled and rebooked instead counts as two meetings (one Cancelled, one Booked).',
    `Booker: the user who created the GHL appointment, else a Call Centre person on the Google invite (only when GHL has no creator), else the Agent on ${copy}${until}. Self-booked = the consultant created it in GHL: it needs an outcome and gets no CC credit. Booked online = no booker, and the client booked through a GHL booking link: no CC credit.`,
    `Sat / DNQ: the outcome recorded in this tool, else ${copy}'s Sat? column for Presentation Meeting One${until}, else the GHL status. Some Portfolio Review outcomes${until} come from a one-off import of the sheet.`,
    `Google Meet vs face-to-face (Presentation Meeting One): ${copy}${until} for Mar-Nov 2026; otherwise the GHL appointment location (Google Meet link = Google, an address = F2F). There is no New Lead / Referral split: Meeting source replaces it.`,
    'Meeting Source Stats (all three meeting types): the GHL contact\'s latest attribution (session source · campaign), else its first attribution, else its Lead Source field; the tooltip shows which. Captured on the meeting at the first sync after it is booked; meetings already cached when this was added use the attribution as read then. "Not recorded in GHL" = none of these. "Sold" = sign-ups dated in the period, by the Meeting source of the client\'s last meeting on or before signing; "Sold from these meetings" = clients met in the period who have signed up since.',
    'Sold: GHL only. A sale = an opportunity moved to Sale Administration (post-sale pipelines) with "Date signed up" set, counted on that date. It counts for the client\'s last meeting on or before signing (Presentation 1, PR or Cashflow Club): consultant = that meeting\'s Team member, CC credit = its booker (none if self-booked or booked online). "No meeting" = no reported meeting before signing.',
    'Cancelled: GHL opportunity status Lost with a Refund lost reason. Revenue: the opportunity\'s Total Fee (period views only, not in the weekly stats). The Tracking sheet is not read. Targets: Settings.',
  ];
}

export type OutcomeSource = 'tool' | 'sheet' | 'ghl' | 'schedule';

export interface GcalEvent {
  id: string;
  start: string;
  allDay: boolean;
  ymd: string;
  title: string;
  /** Buyers Club people on the event (organiser / attendees), as names where known. */
  staff: string;
  staffEmails: string[];
  calendars: string[];
  location: string;
  mode: MeetingMode;
  /** Invite cancelled in Google; still counts as the meeting's calendar event (booker / attendees). */
  cancelled?: boolean;
}

export interface GcalMatch {
  event: GcalEvent;
  basis: string;
  /** Minutes between the GHL start and the Google start; null for all-day Google events. */
  minutesApart: number | null;
}

export interface ReviewMeeting {
  id: string;
  calendar: string;
  kind: MeetingKind;
  schedule: ScheduleInfo | null;
  /** Created in GHL by the assigned consultant. Treated like any meeting (outcome needed, JT 12/11); only excluded from call-centre credit. */
  selfBooked: boolean;
  start: string;
  ymd: string;
  past: boolean;
  contactId: string;
  contactName: string;
  contactEmail: string;
  /** GHL contact's Lead Source field; null = blank. */
  leadSource: string | null;
  /** GHL contact's Referrer field (free text); null = blank. */
  referrer: string | null;
  /** Captured at sync from the contact's attribution (see meetingSource.ts); null = nothing recorded. */
  meetingSource: string | null;
  meetingSourceLevel: MeetingSourceLevel | null;
  meetingSourceDetail: string | null;
  contactLink: string;
  consultantId: string;
  consultant: string;
  ghlStatus: string;
  title: string;
  outcome: string | null;
  outcomeSource: OutcomeSource | null;
  invalidReason: string | null;
  note: string | null;
  noteReason: string | null;
  noteNextAction: string | null;
  noteBy: string | null;
  noteAt: string | null;
  /** GHL contact note the row note was posted as; error if the last post failed. */
  noteGhlId: string | null;
  noteGhlError: string | null;
  /** Confirm toggle on the row (tool DB only). */
  confirmed: boolean;
  confirmedBy: string | null;
  /** TLC tick on the row (tool DB only). */
  tlc: boolean;
  tlcBy: string | null;
  sourceRef: string | null;
  recordedBy: string | null;
  recordedAt: string | null;
  gcal: GcalMatch | null;
  /** Call Centre booker: GHL appointment creator if Call Centre staff, else a Call Centre attendee on the Google invite,
   *  else (NL) the schedule sheet's Agent; null when none is found. */
  booker: string | null;
  bookerEmail: string | null;
  /** 'self' = created in GHL by the consultant, with no Call Centre person on the invite. */
  /** 'online' = no booker, and the client booked through a GHL booking link. */
  bookerFrom: 'ghl' | 'invite' | 'self' | 'sheet' | 'created' | 'online' | null;
  /** Who created the appointment in GHL (email), whether or not they are Call Centre. */
  createdByEmail: string | null;
  /** From the matched Google event's location: Meet link = Google, street address = F2F. */
  mode: MeetingMode;
  /** Start (ISO) the appointment had before it was last moved to another day in GHL. */
  movedFrom?: string | null;
}

export interface ReviewViewer {
  email: string;
  recorder: boolean;
  /** GHL users whose email is the viewer's (their own meetings). */
  consultantIds: string[];
  /** GHL user's full name (Note "+ Next Comment"); falls back to the email name. */
  name?: string | null;
}

export interface ReviewData {
  viewer: ReviewViewer;
  settings: ReviewSettings;
  from: string;
  to: string;
  consultants: string[];
  /** GHL Users (Consultant / Booker dropdowns). */
  ghlUsers: { id: string; name: string }[];
  meetings: ReviewMeeting[];
  /** Google 'Portfolio Review' events in the range with no GHL appointment (from MIN_YMD on). */
  gcalUnmatched: GcalEvent[];
  lastSync: { at: string; from: string; to: string } | null;
  warnings: string[];
  /** Google calendars the sync tried, with readable / 403 / 404 status. */
  gcalCalendars: GcalCalendarCheck[];
}

export interface GcalCalendarCheck {
  id: string;
  name: string;
  via: string;
  status: string;
  error: string | null;
  events: number;
  checkedAt: string;
}

export interface ClientProperty {
  key: string;
  address: string;
  purchasePrice: number | null;
  purchaseDate: string;
  valuation: number | null;
  valuationDate: string;
  inFlight: boolean;
  fellOver: boolean;
  /** currentValue / currentValueTo are the From / To ends of the current value range. */
  check: { stillOwned: boolean | null; currentValue: number | null; currentValueTo: number | null; currentRentPw: number | null } | null;
}

export interface ClientPanel {
  appointmentId: string;
  contactName: string;
  available: boolean;
  unavailableReason: string | null;
  properties: ClientProperty[];
  note: string | null;
}

export const sydYmd = (t: string | number | Date): string =>
  new Date(t).toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });

export const isYmd = (s: string | null | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** UTC instants that safely cover Sydney days from..to (AEST or AEDT); callers filter by sydYmd. */
// Sydney wall-clock time as a UTC-based ms value (so getUTC* give Sydney's date / hour).
function sydWall(ms: number): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(ms).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
}

/** Working minutes (Mon-Fri 9-5 Sydney) from now until the meeting start; stops counting at `cap`. */
export function workingMinutesUntil(startIso: string, now = Date.now(), cap = Infinity): number {
  let a = sydWall(now);
  const b = sydWall(Date.parse(startIso));
  let mins = 0;
  while (a < b && mins < cap) {
    const d = new Date(a);
    const day0 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    if (d.getUTCDay() >= 1 && d.getUTCDay() <= 5) {
      const s = Math.max(a, day0 + 9 * 3600e3);
      const e = Math.min(b, day0 + 17 * 3600e3);
      if (e > s) mins += (e - s) / 60e3;
    }
    a = day0 + 864e5;
  }
  return mins;
}

export const TLC_LOCK_HOURS = 8;
/** TLC is locked from 8 working hours (Mon-Fri 9-5) before the meeting start (JT 11/11). */
export const tlcLocked = (startIso: string, now = Date.now()) => workingMinutesUntil(startIso, now, TLC_LOCK_HOURS * 60) < TLC_LOCK_HOURS * 60;

export function utcCover(from: string, to: string): { start: Date; end: Date } {
  return {
    start: new Date(Date.parse(`${from}T00:00:00Z`) - 11 * 3600e3),
    end: new Date(Date.parse(`${to}T00:00:00Z`) + 14 * 3600e3),
  };
}

export function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
