import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { logCanonicalEdit } from '@/lib/canonicalPortfolio';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const sql = getDb();
    const householdId = String(body.household_id || '').trim();
    if (!householdId || !body.snapshot_json) {
      return NextResponse.json({ error: 'household_id and snapshot_json required' }, { status: 400 });
    }
    const packId = `PACK-${householdId}-${Date.now()}`;
    const createdBy = String(body.created_by || 'Consultant').trim();
    const title = String(body.pack_title || `Portfolio Review Pack — ${new Date().toISOString().slice(0, 10)}`);

    await sql`
      INSERT INTO canonical_review_packs (pack_id, household_id, created_by, pack_title, snapshot_json, sources_json, notes)
      VALUES (
        ${packId}, ${householdId}, ${createdBy}, ${title},
        ${JSON.stringify(body.snapshot_json)}::jsonb,
        ${JSON.stringify(body.sources_json || {})}::jsonb,
        ${body.notes || null}
      )
    `;

    await logCanonicalEdit({
      entityType: 'pack', entityId: householdId, entityLabel: title,
      action: 'freeze_pack', fieldName: 'pack_id',
      oldValue: null, newValue: packId,
      editedByEmail: body.editor_email || createdBy, editedByName: createdBy,
      reason: 'Frozen Portfolio Review PDF Pack snapshot',
    });

    return NextResponse.json({ ok: true, pack_id: packId });
  } catch (err: any) {
    console.error('[canonical-portfolio/packs] POST error:', err);
    return NextResponse.json({ error: err?.message || 'Failed to save pack snapshot' }, { status: 500 });
  }
}
