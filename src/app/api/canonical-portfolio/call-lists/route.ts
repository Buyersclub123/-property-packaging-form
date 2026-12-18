import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { logCanonicalEdit } from '@/lib/canonicalPortfolio';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const sql = getDb();
    const listIdParam = req.nextUrl.searchParams.get('listId');
    const callerParam = req.nextUrl.searchParams.get('caller');

    const lists = await sql`
      SELECT
        l.id,
        l.name,
        l.assigned_to,
        l.week_label,
        l.filter_summary,
        l.status,
        l.created_by,
        l.created_at,
        COUNT(i.id)::int AS total_items,
        COUNT(i.id) FILTER (WHERE i.status = 'pending')::int AS pending_count,
        COUNT(i.id) FILTER (WHERE i.status = 'booked')::int AS booked_count,
        COUNT(i.id) FILTER (WHERE i.status IN ('no_answer', 'callback'))::int AS rollover_count,
        COUNT(i.id) FILTER (WHERE i.status = 'snoozed')::int AS snoozed_count,
        COUNT(i.id) FILTER (WHERE i.status = 'do_not_contact')::int AS dnc_count,
        COUNT(i.id) FILTER (WHERE i.status <> 'pending')::int AS actioned_count
      FROM pr_call_lists l
      LEFT JOIN pr_call_list_items i ON i.list_id = l.id
      GROUP BY l.id
      ORDER BY l.created_at DESC, l.id DESC
    `;

    const dncRows = await sql`
      SELECT DISTINCT household_id FROM pr_call_list_items WHERE status = 'do_not_contact'
    `;
    const dncHouseholdIds = dncRows.map((r: any) => r.household_id);

    // Single-owner active lock: households currently assigned & active on ANY caller's queue
    const lockedRows = await sql`
      SELECT DISTINCT i.household_id, l.assigned_to
      FROM pr_call_list_items i
      JOIN pr_call_lists l ON l.id = i.list_id
      WHERE i.status IN ('pending', 'no_answer', 'callback', 'not_sure')
    `;
    const lockedMap: Record<string, string> = {};
    for (const r of lockedRows as any[]) {
      lockedMap[r.household_id] = r.assigned_to;
    }

    let items: any[] = [];
    const activeListId = callerParam
      ? null
      : listIdParam
      ? Number(listIdParam)
      : lists[0]?.id
      ? Number(lists[0].id)
      : null;

    if (callerParam || activeListId) {
      items = await sql`
        WITH deal_cnt AS (
          SELECT
            household_id,
            COUNT(*) FILTER (WHERE sold_or_resold NOT ILIKE 'yes%')::int AS active_deals,
            COALESCE(SUM(purchase_price) FILTER (WHERE sold_or_resold NOT ILIKE 'yes%'), 0)::numeric AS active_cost
          FROM canonical_deals
          GROUP BY household_id
        ),
        last_mtg AS (
          SELECT
            h.household_id,
            MAX(m.start_at) FILTER (WHERE COALESCE(o.outcome, m.ghl_status, '') ILIKE 'showed%') AS last_sat_at,
            MAX(m.start_at) AS last_meeting_at
          FROM canonical_households h
          JOIN review_contacts rc
            ON rc.contact_id = ANY(COALESCE(h.ghl_contact_ids, ARRAY[]::text[]))
            OR LOWER(rc.email) = ANY(SELECT LOWER(unnest(COALESCE(h.linked_emails, ARRAY[]::text[]))))
          JOIN review_meetings m ON m.contact_id = rc.contact_id AND m.deleted IS NOT TRUE
            AND (m.calendar_id IN ('ziiNfM0fl5q8iWL5MDtF','fQPvq7ujG1HHvrPs0dfU') OR m.calendar_name ILIKE '%portfolio%review%')
          LEFT JOIN review_outcomes o ON o.appointment_id = m.appointment_id
          GROUP BY h.household_id
        )
        SELECT
          i.id,
          i.list_id,
          l.name AS list_name,
          l.assigned_to AS assigned_caller,
          l.created_at AS assigned_at,
          EXTRACT(DAY FROM (NOW() - l.created_at))::int AS days_assigned,
          i.household_id,
          i.status,
          i.disposition,
          i.notes,
          TO_CHAR(i.next_call_date, 'YYYY-MM-DD') AS next_call_date,
          i.attempt_count,
          i.last_called_at,
          i.last_called_by,
          i.updated_at,
          h.display_name,
          h.consultant_name,
          h.review_month,
          COALESCE(h.priority_review_booking, FALSE) AS priority_review_booking,
          COALESCE(h.linked_emails, ARRAY[]::text[]) AS linked_emails,
          COALESCE(h.linked_phones, ARRAY[]::text[]) AS linked_phones,
          COALESCE(h.ghl_contact_ids, ARRAY[]::text[]) AS ghl_contact_ids,
          COALESCE(dc.active_deals, 0)::int AS active_deals,
          COALESCE(dc.active_cost, 0)::numeric AS active_cost,
          TO_CHAR(lm.last_sat_at, 'YYYY-MM-DD') AS last_sat_at,
          TO_CHAR(lm.last_meeting_at, 'YYYY-MM-DD') AS last_meeting_at
        FROM pr_call_list_items i
        JOIN pr_call_lists l ON l.id = i.list_id
        JOIN canonical_households h ON h.household_id = i.household_id
        LEFT JOIN deal_cnt dc ON dc.household_id = i.household_id
        LEFT JOIN last_mtg lm ON lm.household_id = i.household_id
        WHERE (${callerParam || null}::text IS NOT NULL AND l.assigned_to = ${callerParam || ''})
           OR (${callerParam || null}::text IS NULL AND i.list_id = ${activeListId})
        ORDER BY
          CASE i.status
            WHEN 'callback' THEN 1
            WHEN 'pending' THEN 2
            WHEN 'no_answer' THEN 3
            WHEN 'not_sure' THEN 4
            WHEN 'booked' THEN 5
            WHEN 'snoozed' THEN 6
            WHEN 'do_not_contact' THEN 7
            ELSE 8
          END,
          COALESCE(dc.active_deals, 0) DESC,
          h.display_name ASC
      `;
    }

    // Load live Call Centre agent roster from review_settings ('call_centre')
    const ccRows = await sql`SELECT value FROM review_settings WHERE key = 'call_centre' LIMIT 1`;
    const rawCc: string[] = Array.isArray(ccRows[0]?.value) ? ccRows[0].value : [];
    const callCentreAgents = rawCc
      .map((email) => {
        const local = String(email).split('@')[0] || '';
        const parts = local.split('.');
        const label = parts
          .map((p) => (p ? p.charAt(0).toUpperCase() + p.slice(1) : ''))
          .join(' ')
          .trim();
        return { email: String(email), name: label || String(email) };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    return NextResponse.json({
      lists,
      active_list_id: activeListId,
      active_caller: callerParam || null,
      items,
      dnc_household_ids: dncHouseholdIds,
      locked_households: lockedMap,
      call_centre_agents: callCentreAgents,
    });
  } catch (err: any) {
    console.error('[GET /api/canonical-portfolio/call-lists]', err);
    return NextResponse.json({ error: err?.message || 'Failed to load call lists' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const sql = getDb();
    const body = await req.json();
    const name = String(body.name || '').trim();
    const assignedTo = String(body.assigned_to || '').trim() || 'Call Centre Team';
    const weekLabel = String(body.week_label || '').trim() || null;
    const filterSummary = String(body.filter_summary || '').trim() || null;
    const editorEmail = String(body.editor_email || 'john.t@buyersclub.com.au');
    const editorName = String(body.editor_name || editorEmail);
    const rolloverFromListId = body.rollover_from_list_id ? Number(body.rollover_from_list_id) : null;

    if (!name) {
      return NextResponse.json({ error: 'List name is required' }, { status: 400 });
    }

    let householdIds: string[] = Array.isArray(body.household_ids)
      ? body.household_ids.map((s: any) => String(s)).filter(Boolean)
      : [];

    // Preserve attempt_count + notes on rollover/reassign!
    const carryOverMeta = new Map<string, { attempt_count: number; notes: string | null; status: string }>();

    if (rolloverFromListId) {
      const rolloverRows = await sql`
        SELECT household_id, attempt_count, notes, status
        FROM pr_call_list_items
        WHERE list_id = ${rolloverFromListId}
          AND status IN ('pending', 'no_answer', 'callback', 'not_sure')
      `;
      householdIds = rolloverRows.map((r: any) => r.household_id);
      for (const r of rolloverRows as any[]) {
        carryOverMeta.set(r.household_id, { attempt_count: r.attempt_count || 0, notes: r.notes || null, status: r.status });
      }
      if (householdIds.length === 0) {
        return NextResponse.json({ error: 'No pending / no-answer / callback items to roll over from that list' }, { status: 400 });
      }
      // Close rolled items out of the old list so single-caller lock stays clean
      await sql`
        DELETE FROM pr_call_list_items
        WHERE list_id = ${rolloverFromListId}
          AND status IN ('pending', 'no_answer', 'callback', 'not_sure')
      `;
    } else {
      // Enforce single-caller lock on new lists: strip any household already actively locked to another caller
      const existingLocked = await sql`
        SELECT DISTINCT household_id FROM pr_call_list_items
        WHERE status IN ('pending', 'no_answer', 'callback', 'not_sure')
      `;
      const lockSet = new Set((existingLocked as any[]).map((r) => r.household_id));
      householdIds = householdIds.filter((id) => !lockSet.has(id));
    }

    if (householdIds.length === 0) {
      return NextResponse.json({ error: 'All matching households are already locked to an active caller queue' }, { status: 400 });
    }

    const [created] = await sql`
      INSERT INTO pr_call_lists (name, assigned_to, week_label, filter_summary, created_by)
      VALUES (${name}, ${assignedTo}, ${weekLabel}, ${filterSummary}, ${editorEmail})
      RETURNING *
    `;

    for (const hhId of householdIds) {
      const meta = carryOverMeta.get(hhId);
      await sql`
        INSERT INTO pr_call_list_items (list_id, household_id, status, attempt_count, notes)
        VALUES (${created.id}, ${hhId}, 'pending', ${meta?.attempt_count || 0}, ${meta?.notes || null})
        ON CONFLICT (list_id, household_id) DO NOTHING
      `;
    }

    await logCanonicalEdit({
      entityType: 'call_list',
      entityId: `CALL-LIST-${created.id}`,
      entityLabel: name,
      action: 'create',
      fieldName: 'call_list',
      oldValue: null,
      newValue: { assigned_to: assignedTo, count: householdIds.length, rollover_from: rolloverFromListId },
      editedByEmail: editorEmail,
      editedByName: editorName,
      reason: rolloverFromListId
        ? `Rolled over / reassigned ${householdIds.length} unreached clients to ${assignedTo} (history preserved)`
        : `Created locked call list "${name}" assigned to ${assignedTo} (${householdIds.length} households)`,
    });

    return NextResponse.json({ ok: true, list: created, added_count: householdIds.length });
  } catch (err: any) {
    console.error('[POST /api/canonical-portfolio/call-lists]', err);
    return NextResponse.json({ error: err?.message || 'Failed to create call list' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const sql = getDb();
    const listId = Number(req.nextUrl.searchParams.get('listId'));
    if (!listId) return NextResponse.json({ error: 'listId required' }, { status: 400 });
    await sql`DELETE FROM pr_call_lists WHERE id = ${listId}`;
    return NextResponse.json({ ok: true, deleted_id: listId });
  } catch (err: any) {
    console.error('[DELETE /api/canonical-portfolio/call-lists]', err);
    return NextResponse.json({ error: err?.message || 'Failed to delete call list' }, { status: 500 });
  }
}
