import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { getCanonicalHouseholdDetail, logCanonicalEdit } from '@/lib/canonicalPortfolio';

export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const data = await getCanonicalHouseholdDetail(id);
    if (!data) return NextResponse.json({ error: 'Household not found' }, { status: 404 });
    return NextResponse.json(data);
  } catch (err: any) {
    console.error('[canonical-portfolio/households/[id]] GET error:', err);
    return NextResponse.json({ error: err?.message || 'Failed to load household' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const body = await req.json();
    const sql = getDb();
    const [cur] = await sql`SELECT * FROM canonical_households WHERE household_id = ${id}`;
    if (!cur) return NextResponse.json({ error: 'Household not found' }, { status: 404 });

    const editorEmail = String(body.editor_email || 'consultant@buyersclub.com.au').trim();
    const editorName = String(body.editor_name || editorEmail).trim();

    // 1. Update display_name
    if (body.action === 'update_name' && body.display_name) {
      const nextName = String(body.display_name).trim();
      await sql`UPDATE canonical_households SET display_name = ${nextName}, updated_at = NOW() WHERE household_id = ${id}`;
      await logCanonicalEdit({
        entityType: 'household', entityId: id, entityLabel: nextName,
        action: 'update', fieldName: 'display_name',
        oldValue: cur.display_name, newValue: nextName,
        editedByEmail: editorEmail, editedByName: editorName, reason: body.reason,
      });
    }

    // 1b. Toggle Consultant Priority Portfolio Review Booking flag
    if (body.action === 'toggle_priority_booking') {
      const nextVal = typeof body.priority_review_booking === 'boolean'
        ? body.priority_review_booking
        : !Boolean(cur.priority_review_booking);
      await sql`UPDATE canonical_households SET priority_review_booking = ${nextVal}, updated_at = NOW() WHERE household_id = ${id}`;
      await logCanonicalEdit({
        entityType: 'household', entityId: id, entityLabel: cur.display_name,
        action: 'update', fieldName: 'priority_review_booking',
        oldValue: Boolean(cur.priority_review_booking), newValue: nextVal,
        editedByEmail: editorEmail, editedByName: editorName,
        reason: nextVal ? 'Flagged as Priority Portfolio Review Booking by consultant' : 'Cleared Priority Portfolio Review Booking flag',
      });
    }

    // 2. Claim / Confirm / Request Consultant Owner
    if (body.action === 'set_owner') {
      const nextOwner = String(body.consultant_name || '').trim();
      const forceApprove = Boolean(body.force_approve);
      const isConflict = String(cur.consultant_status || '').toUpperCase().includes('CONFLICT') && !cur.owner_confirmed_at;
      const changingExisting = Boolean(cur.consultant_name && nextOwner && cur.consultant_name.toLowerCase() !== nextOwner.toLowerCase());

      if ((isConflict || changingExisting) && !forceApprove) {
        // Queue for John's approval instead of silently overwriting!
        await sql`
          INSERT INTO canonical_owner_claims (
            household_id, current_consultant, requested_consultant, claim_type, reason, status, requested_by
          ) VALUES (
            ${id}, ${cur.consultant_name}, ${nextOwner},
            ${isConflict ? 'conflict_resolution' : 'reassignment_request'},
            ${body.reason || 'Submitted via Sales Client Directory'},
            'pending', ${editorName}
          )
        `;
        return NextResponse.json({ ok: true, queued: true, message: 'Owner claim queued for approval' });
      }

      await sql`
        UPDATE canonical_households
        SET consultant_name = ${nextOwner || null},
            consultant_status = 'Confirmed',
            owner_confirmed_by = ${editorName},
            owner_confirmed_at = NOW(),
            updated_at = NOW()
        WHERE household_id = ${id}
      `;
      if (body.claim_id) {
        await sql`
          UPDATE canonical_owner_claims
          SET status = 'approved', reviewed_by = ${editorName}, reviewed_at = NOW()
          WHERE id = ${Number(body.claim_id)}
        `;
      }
      await logCanonicalEdit({
        entityType: 'household', entityId: id, entityLabel: cur.display_name,
        action: 'update', fieldName: 'consultant_name',
        oldValue: cur.consultant_name, newValue: nextOwner,
        editedByEmail: editorEmail, editedByName: editorName, reason: body.reason || 'Owner confirmed',
      });
    }

    // 3. Add relationship (Direct / Joint Investment / Indirect)
    if (body.action === 'add_relationship' && body.related_name && body.relationship_type) {
      await sql`
        INSERT INTO canonical_household_relationships (
          household_id, related_name, relationship_type, ownership_pct, include_in_rollup, notes
        ) VALUES (
          ${id}, ${String(body.related_name).trim()}, ${String(body.relationship_type).trim()},
          ${body.ownership_pct ? Number(body.ownership_pct) : null},
          ${body.relationship_type === 'Direct'},
          ${body.notes || null}
        )
      `;
      await logCanonicalEdit({
        entityType: 'household', entityId: id, entityLabel: cur.display_name,
        action: 'add_relationship', fieldName: 'relationships',
        oldValue: null, newValue: { related_name: body.related_name, type: body.relationship_type },
        editedByEmail: editorEmail, editedByName: editorName,
      });
    }

    // 4. Upsert household financials (from Pack Builder / Client Journey)
    if (body.action === 'save_financials' && body.financials) {
      const f = body.financials;
      await sql`
        INSERT INTO canonical_household_financials (
          household_id, p1_income, p1_age, p2_income, p2_age, dependants, location,
          living_monthly, savings, rent_paid_pw, other_debt, other_repay_monthly,
          card_limits, income_goal, goal_year, goals_json, planned_json, next_purchase_json,
          updated_by, updated_at
        ) VALUES (
          ${id}, ${f.p1_income ?? null}, ${f.p1_age ?? null}, ${f.p2_income ?? null}, ${f.p2_age ?? null},
          ${f.dependants ?? 0}, ${f.location || 'capital'}, ${f.living_monthly ?? null},
          ${f.savings ?? null}, ${f.rent_paid_pw ?? null}, ${f.other_debt ?? null},
          ${f.other_repay_monthly ?? null}, ${f.card_limits ?? null},
          ${f.income_goal ?? null}, ${f.goal_year ?? null},
          ${JSON.stringify(f.goals_json || [])}::jsonb,
          ${JSON.stringify(f.planned_json || [])}::jsonb,
          ${JSON.stringify(f.next_purchase_json || {})}::jsonb,
          ${editorName}, NOW()
        )
        ON CONFLICT (household_id) DO UPDATE SET
          p1_income = EXCLUDED.p1_income, p1_age = EXCLUDED.p1_age,
          p2_income = EXCLUDED.p2_income, p2_age = EXCLUDED.p2_age,
          dependants = EXCLUDED.dependants, location = EXCLUDED.location,
          living_monthly = EXCLUDED.living_monthly, savings = EXCLUDED.savings,
          rent_paid_pw = EXCLUDED.rent_paid_pw, other_debt = EXCLUDED.other_debt,
          other_repay_monthly = EXCLUDED.other_repay_monthly, card_limits = EXCLUDED.card_limits,
          income_goal = EXCLUDED.income_goal, goal_year = EXCLUDED.goal_year,
          goals_json = EXCLUDED.goals_json, planned_json = EXCLUDED.planned_json,
          next_purchase_json = EXCLUDED.next_purchase_json,
          updated_by = EXCLUDED.updated_by, updated_at = NOW()
      `;
      await logCanonicalEdit({
        entityType: 'household', entityId: id, entityLabel: cur.display_name,
        action: 'update', fieldName: 'household_financials',
        oldValue: null, newValue: f,
        editedByEmail: editorEmail, editedByName: editorName, reason: 'Saved from Portfolio Review Pack',
      });
    }

    const updated = await getCanonicalHouseholdDetail(id);
    return NextResponse.json({ ok: true, data: updated });
  } catch (err: any) {
    console.error('[canonical-portfolio/households/[id]] PATCH error:', err);
    return NextResponse.json({ error: err?.message || 'Update failed' }, { status: 500 });
  }
}
