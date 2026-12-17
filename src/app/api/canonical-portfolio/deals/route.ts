import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { logCanonicalEdit } from '@/lib/canonicalPortfolio';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const householdId = String(body.household_id || '').trim();
    const address = String(body.property_address || '').trim();
    if (!householdId || !address) {
      return NextResponse.json({ error: 'household_id and property_address are required' }, { status: 400 });
    }

    const sql = getDb();
    const [hh] = await sql`SELECT household_id, display_name FROM canonical_households WHERE household_id = ${householdId}`;
    if (!hh) return NextResponse.json({ error: 'Household not found' }, { status: 404 });

    const dealId = `EXT-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const entityType = String(body.entity_type || 'Personal');
    const propertyUse = String(body.property_use || 'PPOR'); // 'PPOR' or 'Investment'
    const propertyType = String(body.property_type || 'Standalone house');
    const state = String(body.state || 'QLD');
    const price = body.purchase_price ? Number(body.purchase_price) : null;
    const valMid = body.value_mid ? Number(body.value_mid) : null;
    const loanBal = body.loan_balance ? Number(body.loan_balance) : null;
    const rentPw = body.current_rent_pw ? Number(body.current_rent_pw) : null;
    const editorEmail = String(body.editor_email || 'consultant@buyersclub.com.au');
    const editorName = String(body.editor_name || editorEmail.split('@')[0]);

    await sql`
      INSERT INTO canonical_deals (
        deal_id, household_id, client_name, property_address, state,
        purchase_price, settled_or_inflight, sold_or_resold, in_year_summary,
        entity_type, property_type, property_use, purchased_through_bc,
        milestone_date, baseline_tag
      ) VALUES (
        ${dealId}, ${householdId}, ${hh.display_name}, ${address}, ${state},
        ${price}, 'Settled', 'No', FALSE,
        ${entityType}, ${propertyType}, ${propertyUse}, FALSE,
        ${body.milestone_date || null}, 'external-consultant-added'
      )
    `;

    if (valMid && valMid > 0) {
      await sql`
        INSERT INTO canonical_property_valuations (deal_id, value_mid, source, as_of_date)
        VALUES (${dealId}, ${valMid}, 'Consultant entered', CURRENT_DATE)
      `;
    }
    if (rentPw && rentPw > 0) {
      await sql`
        INSERT INTO canonical_property_dwellings (deal_id, label, occupancy, current_rent_pw, source)
        VALUES (${dealId}, 'Primary', ${propertyUse === 'PPOR' ? 'Owner Occupied' : 'Rented'}, ${rentPw}, 'Consultant entered')
      `;
    }
    if (loanBal && loanBal > 0) {
      await sql`
        INSERT INTO canonical_property_loans (deal_id, balance, loan_type, interest_rate, source)
        VALUES (${dealId}, ${loanBal}, ${propertyUse === 'PPOR' ? 'PI' : 'IO'}, ${body.interest_rate ? Number(body.interest_rate) : 6.2}, 'Consultant entered')
      `;
    }

    await logCanonicalEdit({
      entityType: 'deal',
      entityId: dealId,
      entityLabel: `${hh.display_name} — ${address}`,
      action: 'create',
      fieldName: 'external_property',
      oldValue: null,
      newValue: { property_address: address, property_use: propertyUse, entity_type: entityType, purchase_price: price, value_mid: valMid, loan_balance: loanBal },
      editedByEmail: editorEmail,
      editedByName: editorName,
      reason: `Added ${propertyUse} property (purchased outside BC)`,
    });

    return NextResponse.json({ ok: true, deal_id: dealId });
  } catch (err: any) {
    console.error('[canonical-portfolio/deals] POST error:', err);
    return NextResponse.json({ error: err?.message || 'Failed to add property' }, { status: 500 });
  }
}
