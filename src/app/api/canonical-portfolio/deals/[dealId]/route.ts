import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { logCanonicalEdit } from '@/lib/canonicalPortfolio';

export const dynamic = 'force-dynamic';

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ dealId: string }> }) {
  try {
    const { dealId } = await ctx.params;
    const body = await req.json();
    const sql = getDb();
    const [cur] = await sql`SELECT * FROM canonical_deals WHERE deal_id = ${dealId}`;
    if (!cur) return NextResponse.json({ error: 'Deal not found' }, { status: 404 });

    const editorEmail = String(body.editor_email || 'consultant@buyersclub.com.au').trim();
    const editorName = String(body.editor_name || editorEmail).trim();
    const label = `${cur.client_name || cur.household_id} — ${cur.property_address || dealId}`;

    // 1. Mark SOLD / Resold (or revert to Still Owned)
    if (body.action === 'set_sold') {
      const nextStatus = body.is_sold ? 'Yes - Sold' : 'No';
      await sql`
        UPDATE canonical_deals
        SET sold_or_resold = ${nextStatus},
            sold_date = ${body.sold_date || null},
            sold_price = ${body.sold_price ? Number(body.sold_price) : null},
            sold_notes = ${body.sold_notes || null},
            updated_at = NOW()
        WHERE deal_id = ${dealId}
      `;
      await logCanonicalEdit({
        entityType: 'deal', entityId: dealId, entityLabel: label,
        action: 'update', fieldName: 'sold_or_resold',
        oldValue: { sold_or_resold: cur.sold_or_resold, sold_date: cur.sold_date, sold_price: cur.sold_price },
        newValue: { sold_or_resold: nextStatus, sold_date: body.sold_date || null, sold_price: body.sold_price || null },
        editedByEmail: editorEmail, editedByName: editorName, reason: body.sold_notes || 'Updated via SOLD? button',
      });
    }

    // 2. Save Valuation + Rent + Loan + Purchasing Type + Property Type/Use (inline edit or Pack Builder!)
    if (body.action === 'save_metrics') {
      if (body.entity_type && body.entity_type !== cur.entity_type) {
        const nextEntity = String(body.entity_type).trim();
        await sql`
          UPDATE canonical_deals
          SET entity_type = ${nextEntity}, updated_at = NOW()
          WHERE deal_id = ${dealId}
        `;
        await logCanonicalEdit({
          entityType: 'deal', entityId: dealId, entityLabel: label,
          action: 'update', fieldName: 'entity_type',
          oldValue: cur.entity_type, newValue: nextEntity,
          editedByEmail: editorEmail, editedByName: editorName, reason: 'Updated purchasing type',
        });
      }
      if (body.property_type || body.property_use) {
        await sql`
          UPDATE canonical_deals
          SET property_type = COALESCE(${body.property_type || null}, property_type),
              property_use = COALESCE(${body.property_use || null}, property_use),
              updated_at = NOW()
          WHERE deal_id = ${dealId}
        `;
      }
      if (typeof body.purchased_through_bc === 'boolean' && body.purchased_through_bc !== Boolean(cur.purchased_through_bc)) {
        const nextBc = body.purchased_through_bc;
        await sql`
          UPDATE canonical_deals
          SET purchased_through_bc = ${nextBc},
              in_year_summary = CASE WHEN ${nextBc} = FALSE THEN FALSE ELSE in_year_summary END,
              updated_at = NOW()
          WHERE deal_id = ${dealId}
        `;
        await logCanonicalEdit({
          entityType: 'deal', entityId: dealId, entityLabel: label,
          action: 'update', fieldName: 'purchased_through_bc',
          oldValue: Boolean(cur.purchased_through_bc), newValue: nextBc,
          editedByEmail: editorEmail, editedByName: editorName,
          reason: nextBc ? 'Marked as Buyers Club facilitated deal' : 'Marked as External (Non-BC) property',
        });
      }
      if (body.value_mid !== undefined && body.value_mid !== '' && body.value_mid !== null) {
        const valMid = Number(body.value_mid);
        const valSrc = String(body.val_source || 'Consultant entered').trim();
        const valDate = body.val_date || new Date().toISOString().slice(0, 10);
        await sql`
          INSERT INTO canonical_property_valuations (deal_id, value_mid, source, as_of_date, verified_by_consultant)
          VALUES (${dealId}, ${valMid}, ${valSrc}, ${valDate}::date, TRUE)
        `;
        await logCanonicalEdit({
          entityType: 'deal', entityId: dealId, entityLabel: label,
          action: 'update', fieldName: 'valuation',
          oldValue: null, newValue: { value_mid: valMid, source: valSrc, as_of_date: valDate },
          editedByEmail: editorEmail, editedByName: editorName,
        });
      }
      if (body.current_rent_pw !== undefined && body.current_rent_pw !== '' && body.current_rent_pw !== null) {
        const rentPw = Number(body.current_rent_pw);
        const rentSrc = String(body.rent_source || 'Consultant entered').trim();
        const [exDw] = await sql`SELECT id, current_rent_pw FROM canonical_property_dwellings WHERE deal_id = ${dealId} ORDER BY id ASC LIMIT 1`;
        if (exDw) {
          await sql`UPDATE canonical_property_dwellings SET current_rent_pw = ${rentPw}, source = ${rentSrc}, as_of_date = CURRENT_DATE, updated_at = NOW() WHERE id = ${exDw.id}`;
        } else {
          await sql`INSERT INTO canonical_property_dwellings (deal_id, label, occupancy, current_rent_pw, source) VALUES (${dealId}, 'Primary', 'Rented', ${rentPw}, ${rentSrc})`;
        }
        await logCanonicalEdit({
          entityType: 'deal', entityId: dealId, entityLabel: label,
          action: 'update', fieldName: 'current_rent_pw',
          oldValue: exDw?.current_rent_pw ?? null, newValue: rentPw,
          editedByEmail: editorEmail, editedByName: editorName,
        });
      }
      if (body.loan_balance !== undefined && body.loan_balance !== '' && body.loan_balance !== null) {
        const bal = Number(body.loan_balance);
        const lType = String(body.loan_type || 'IO');
        const rate = body.interest_rate ? Number(body.interest_rate) : null;
        const lender = body.lender || null;
        const [exLn] = await sql`SELECT id, balance FROM canonical_property_loans WHERE deal_id = ${dealId} ORDER BY id ASC LIMIT 1`;
        if (exLn) {
          await sql`UPDATE canonical_property_loans SET balance = ${bal}, loan_type = ${lType}, interest_rate = ${rate}, lender = COALESCE(${lender}, lender), as_of_date = CURRENT_DATE, updated_at = NOW() WHERE id = ${exLn.id}`;
        } else {
          await sql`INSERT INTO canonical_property_loans (deal_id, lender, balance, loan_type, interest_rate, source) VALUES (${dealId}, ${lender}, ${bal}, ${lType}, ${rate}, 'Consultant entered')`;
        }
        await logCanonicalEdit({
          entityType: 'deal', entityId: dealId, entityLabel: label,
          action: 'update', fieldName: 'loan_balance',
          oldValue: exLn?.balance ?? null, newValue: { balance: bal, loan_type: lType, interest_rate: rate },
          editedByEmail: editorEmail, editedByName: editorName,
        });
      }
    }

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error('[canonical-portfolio/deals/[dealId]] PATCH error:', err);
    return NextResponse.json({ error: err?.message || 'Deal update failed' }, { status: 500 });
  }
}
