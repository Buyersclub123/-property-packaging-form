import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { logCanonicalEdit } from '@/lib/canonicalPortfolio';

export const dynamic = 'force-dynamic';

const VALID_STATUSES = new Set([
  'pending',
  'no_answer',
  'callback',
  'snoozed',
  'not_sure',
  'do_not_contact',
  'booked',
]);

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ itemId: string }> }
) {
  try {
    const { itemId } = await context.params;
    const id = Number(itemId);
    if (!id) return NextResponse.json({ error: 'Invalid itemId' }, { status: 400 });

    const sql = getDb();
    const body = await req.json();
    const editorEmail = String(body.editor_email || 'john.t@buyersclub.com.au');
    const editorName = String(body.editor_name || editorEmail);

    const [cur] = await sql`
      SELECT i.*, h.display_name, l.assigned_to AS old_caller
      FROM pr_call_list_items i
      JOIN canonical_households h ON h.household_id = i.household_id
      JOIN pr_call_lists l ON l.id = i.list_id
      WHERE i.id = ${id}
    `;
    if (!cur) return NextResponse.json({ error: 'Call list item not found' }, { status: 404 });

    // Reassign single client to another caller (14-day bounce / manual handoff) preserving all history!
    if (body.action === 'reassign') {
      const newCaller = String(body.new_caller || '').trim();
      if (!newCaller) return NextResponse.json({ error: 'new_caller is required' }, { status: 400 });

      // Find or create an active queue list for newCaller
      let [targetList] = await sql`
        SELECT id, name FROM pr_call_lists
        WHERE assigned_to = ${newCaller}
        ORDER BY created_at DESC LIMIT 1
      `;
      if (!targetList) {
        [targetList] = await sql`
          INSERT INTO pr_call_lists (name, assigned_to, week_label, filter_summary, created_by)
          VALUES (${`${newCaller} — Reassigned Queue`}, ${newCaller}, ${new Date().toISOString().slice(0, 10)}, 'Reassigned (14d bounce / handoff)', ${editorEmail})
          RETURNING id, name
        `;
      }

      const [moved] = await sql`
        UPDATE pr_call_list_items
        SET list_id = ${targetList.id},
            status = 'pending',
            disposition = ${`Reassigned from ${cur.old_caller} → ${newCaller}`},
            updated_at = NOW()
        WHERE id = ${id}
        RETURNING *
      `;

      await logCanonicalEdit({
        entityType: 'call_outreach',
        entityId: cur.household_id,
        entityLabel: cur.display_name,
        action: 'update',
        fieldName: 'assigned_caller',
        oldValue: cur.old_caller,
        newValue: newCaller,
        editedByEmail: editorEmail,
        editedByName: editorName,
        reason: `Reassigned outreach lock from ${cur.old_caller} to ${newCaller} (attempt count ${cur.attempt_count} & notes preserved)`,
      });

      return NextResponse.json({ ok: true, item: moved, reassigned_to: newCaller });
    }

    const status = String(body.status || '').trim();
    if (!VALID_STATUSES.has(status)) {
      return NextResponse.json({ error: `Invalid status: ${status}` }, { status: 400 });
    }

    const disposition = String(body.disposition || '').trim() || status;
    const notes = body.notes !== undefined ? String(body.notes).trim() : null;

    let nextCallDate: string | null = body.next_call_date ? String(body.next_call_date).slice(0, 10) : null;
    if (!nextCallDate && status === 'no_answer') {
      const d = new Date();
      d.setDate(d.getDate() + 7);
      nextCallDate = d.toISOString().slice(0, 10);
    } else if (!nextCallDate && status === 'snoozed') {
      const months = Number(body.snooze_months || 3);
      const d = new Date();
      d.setMonth(d.getMonth() + months);
      nextCallDate = d.toISOString().slice(0, 10);
    } else if (status === 'do_not_contact' || status === 'booked') {
      nextCallDate = null;
    }

    const [updated] = await sql`
      UPDATE pr_call_list_items
      SET
        status = ${status},
        disposition = ${disposition},
        notes = COALESCE(${notes}, notes),
        next_call_date = ${nextCallDate},
        attempt_count = CASE WHEN ${status} = 'pending' THEN attempt_count ELSE attempt_count + 1 END,
        last_called_at = CASE WHEN ${status} = 'pending' THEN last_called_at ELSE NOW() END,
        last_called_by = ${editorName},
        updated_at = NOW()
      WHERE id = ${id}
      RETURNING *
    `;

    await logCanonicalEdit({
      entityType: 'call_outreach',
      entityId: cur.household_id,
      entityLabel: cur.display_name,
      action: 'update',
      fieldName: 'call_outcome',
      oldValue: { status: cur.status, disposition: cur.disposition },
      newValue: { status, disposition, next_call_date: nextCallDate, notes: updated.notes },
      editedByEmail: editorEmail,
      editedByName: editorName,
      reason: `Call List outcome by ${editorName}: ${disposition}${nextCallDate ? ` (Next call: ${nextCallDate})` : ''}${notes ? ` — ${notes}` : ''}`,
    });

    return NextResponse.json({ ok: true, item: updated });
  } catch (err: any) {
    console.error('[PATCH /api/canonical-portfolio/call-lists/items]', err);
    return NextResponse.json({ error: err?.message || 'Failed to update call item' }, { status: 500 });
  }
}
