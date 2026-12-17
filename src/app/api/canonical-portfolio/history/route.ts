import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const sql = getDb();
    const tool = req.nextUrl.searchParams.get('tool') || 'canonical-portfolio-reviews';
    const q = (req.nextUrl.searchParams.get('q') || '').trim().toLowerCase();

    const toolsRes = await sql`SELECT DISTINCT tool_name FROM app_edit_log ORDER BY tool_name`;
    const rows = tool === 'ALL'
      ? await sql`
          SELECT id, tool_name, entity_type, entity_id, entity_label, action, field_name,
                 old_value, new_value, source, edited_by_email, edited_by_name, edited_at, reason, reverted_by_log_id
          FROM app_edit_log
          ORDER BY edited_at DESC
          LIMIT 200
        `
      : await sql`
          SELECT id, tool_name, entity_type, entity_id, entity_label, action, field_name,
                 old_value, new_value, source, edited_by_email, edited_by_name, edited_at, reason, reverted_by_log_id
          FROM app_edit_log
          WHERE tool_name = ${tool}
          ORDER BY edited_at DESC
          LIMIT 200
        `;

    const filtered = q
      ? rows.filter((r: any) =>
          `${r.entity_label || ''} ${r.field_name || ''} ${r.edited_by_name || ''} ${r.reason || ''}`
            .toLowerCase()
            .includes(q)
        )
      : rows;

    return NextResponse.json({
      tools: toolsRes.map((t: any) => t.tool_name),
      rows: filtered,
    });
  } catch (err: any) {
    console.error('[canonical-portfolio/history] GET error:', err);
    return NextResponse.json({ error: err?.message || 'Failed to load edit history' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const { log_id, editor_email, editor_name } = await req.json();
    const sql = getDb();
    const [entry] = await sql`SELECT * FROM app_edit_log WHERE id = ${Number(log_id)}`;
    if (!entry) return NextResponse.json({ error: 'Log entry not found' }, { status: 404 });
    if (entry.reverted_by_log_id) return NextResponse.json({ error: 'Already undone' }, { status: 400 });

    const oldVal = entry.old_value;
    if (entry.entity_type === 'household' && entry.field_name === 'consultant_name') {
      await sql`
        UPDATE canonical_households
        SET consultant_name = ${oldVal ?? null}, owner_confirmed_at = NULL, updated_at = NOW()
        WHERE household_id = ${entry.entity_id}
      `;
    } else if (entry.entity_type === 'household' && entry.field_name === 'display_name' && oldVal) {
      await sql`UPDATE canonical_households SET display_name = ${String(oldVal)}, updated_at = NOW() WHERE household_id = ${entry.entity_id}`;
    } else if (entry.entity_type === 'deal' && entry.field_name === 'sold_or_resold' && oldVal && typeof oldVal === 'object') {
      await sql`
        UPDATE canonical_deals
        SET sold_or_resold = ${(oldVal as any).sold_or_resold || 'No'},
            sold_date = ${(oldVal as any).sold_date || null},
            sold_price = ${(oldVal as any).sold_price ?? null},
            updated_at = NOW()
        WHERE deal_id = ${entry.entity_id}
      `;
    } else if (entry.entity_type === 'deal' && entry.field_name === 'current_rent_pw') {
      await sql`
        UPDATE canonical_property_dwellings
        SET current_rent_pw = ${oldVal ?? null}, updated_at = NOW()
        WHERE deal_id = ${entry.entity_id}
      `;
    } else {
      return NextResponse.json({ error: `Undo not supported for field "${entry.field_name}" yet` }, { status: 400 });
    }

    const [rev] = await sql`
      INSERT INTO app_edit_log (
        tool_name, entity_type, entity_id, entity_label, action, field_name,
        old_value, new_value, source, edited_by_email, edited_by_name, reason
      ) VALUES (
        ${entry.tool_name}, ${entry.entity_type}, ${entry.entity_id}, ${entry.entity_label},
        'undo', ${entry.field_name}, ${JSON.stringify(entry.new_value)}::jsonb, ${JSON.stringify(entry.old_value)}::jsonb,
        'Undo', ${editor_email || 'consultant@buyersclub.com.au'}, ${editor_name || 'Consultant'},
        ${`Undid edit #${entry.id}`}
      )
      RETURNING id
    `;
    await sql`UPDATE app_edit_log SET reverted_by_log_id = ${rev.id} WHERE id = ${entry.id}`;
    return NextResponse.json({ ok: true, revert_log_id: rev.id });
  } catch (err: any) {
    console.error('[canonical-portfolio/history] POST undo error:', err);
    return NextResponse.json({ error: err?.message || 'Undo failed' }, { status: 500 });
  }
}
