import { getDb } from '@/lib/db';

export interface CanonicalHouseholdSummary {
  household_id: string;
  display_name: string;
  consultant_name: string | null;
  consultant_status: string;
  consultant_conflict_detail: string | null;
  review_month: string | null;
  linked_emails: string[];
  linked_phones: string[];
  priority_review_booking: boolean;
  entity_types: string | null;
  search_tags: string;
  owner_confirmed_by: string | null;
  owner_confirmed_at: string | null;
  review_cadence_months: number;
  total_deals: number;
  active_deals: number;
  settled_deals: number;
  inflight_deals: number;
  resold_deals: number;
  active_purchase_cost: number;
  valued_count: number;
  valued_purchase_cost: number;
  total_valuation: number;
  y2026_unconditionals: number;
  earliest_purchase_year: number | null;
  rent_count: number;
  unknown_entity_count: number;
  total_rent_pw: number;
  last_sat_at: string | null;
  last_meeting_at: string | null;
  last_outcome: string | null;
  next_review_due: string | null;
  review_bucket: 'upcoming' | 'sat_6m' | 'due_6_12m' | 'overdue_12m' | 'rebook' | 'never';
  pending_claim_count: number;
  pack_count: number;
  health_flags: string[];
  health_score: number;
}

export async function logCanonicalEdit(params: {
  entityType: string;
  entityId: string;
  entityLabel: string;
  action: string;
  fieldName: string;
  oldValue: unknown;
  newValue: unknown;
  editedByEmail: string;
  editedByName?: string;
  reason?: string;
}) {
  const sql = getDb();
  const [row] = await sql`
    INSERT INTO app_edit_log (
      tool_name, entity_type, entity_id, entity_label, action, field_name,
      old_value, new_value, source, edited_by_email, edited_by_name, reason
    ) VALUES (
      'canonical-portfolio-reviews',
      ${params.entityType},
      ${params.entityId},
      ${params.entityLabel},
      ${params.action},
      ${params.fieldName},
      ${JSON.stringify(params.oldValue ?? null)}::jsonb,
      ${JSON.stringify(params.newValue ?? null)}::jsonb,
      'Consultant UI',
      ${params.editedByEmail || 'unknown@buyersclub.com.au'},
      ${params.editedByName || params.editedByEmail || 'Consultant'},
      ${params.reason || null}
    )
    RETURNING id
  `;
  return row?.id ? Number(row.id) : null;
}

export async function listCanonicalHouseholds(): Promise<{
  households: CanonicalHouseholdSummary[];
  consultants: string[];
  kpis: {
    total_households: number;
    total_deals: number;
    active_deals: number;
    y2026_unconditionals: number;
    owner_conflicts: number;
    unassigned: number;
    pending_claims: number;
    review_buckets: Record<string, number>;
  };
}> {
  const sql = getDb();

  const rows = await sql`
    WITH latest_val AS (
      SELECT DISTINCT ON (deal_id) deal_id, value_mid, source, as_of_date
      FROM canonical_property_valuations
      ORDER BY deal_id, as_of_date DESC, id DESC
    ),
    deal_rent AS (
      SELECT deal_id, SUM(COALESCE(current_rent_pw, 0))::numeric AS rent_pw
      FROM canonical_property_dwellings
      GROUP BY deal_id
    ),
    hh_deal_links AS (
      SELECT deal_id, household_id FROM canonical_deals
      UNION
      SELECT deal_id, household_id FROM canonical_deal_households
    ),
    deal_agg AS (
      SELECT
        hl.household_id,
        COUNT(*)::int AS total_deals,
        COUNT(*) FILTER (WHERE d.sold_or_resold NOT ILIKE 'yes%')::int AS active_deals,
        COUNT(*) FILTER (WHERE d.settled_or_inflight = 'Settled' AND d.sold_or_resold NOT ILIKE 'yes%')::int AS settled_deals,
        COUNT(*) FILTER (WHERE d.settled_or_inflight <> 'Settled' AND d.sold_or_resold NOT ILIKE 'yes%')::int AS inflight_deals,
        COUNT(*) FILTER (WHERE d.sold_or_resold ILIKE 'yes%')::int AS resold_deals,
        COALESCE(SUM(d.purchase_price) FILTER (WHERE d.sold_or_resold NOT ILIKE 'yes%'), 0)::numeric AS active_purchase_cost,
        COUNT(lv.value_mid) FILTER (WHERE d.sold_or_resold NOT ILIKE 'yes%' AND lv.value_mid > 0)::int AS valued_count,
        COALESCE(SUM(d.purchase_price) FILTER (WHERE d.sold_or_resold NOT ILIKE 'yes%' AND lv.value_mid > 0), 0)::numeric AS valued_purchase_cost,
        COALESCE(SUM(lv.value_mid) FILTER (WHERE d.sold_or_resold NOT ILIKE 'yes%' AND lv.value_mid > 0), 0)::numeric AS total_valuation,
        COUNT(*) FILTER (WHERE d.in_year_summary = TRUE AND d.unconditional_year = 2026)::int AS y2026_unconditionals,
        MIN(d.unconditional_year) FILTER (WHERE d.sold_or_resold NOT ILIKE 'yes%' AND d.unconditional_year IS NOT NULL)::int AS earliest_purchase_year,
        COUNT(dr.rent_pw) FILTER (WHERE d.sold_or_resold NOT ILIKE 'yes%' AND dr.rent_pw > 0)::int AS rent_count,
        COUNT(*) FILTER (WHERE d.sold_or_resold NOT ILIKE 'yes%' AND (d.entity_type IS NULL OR TRIM(d.entity_type) = '' OR d.entity_type = 'Unknown'))::int AS unknown_entity_count,
        COALESCE(SUM(dr.rent_pw) FILTER (WHERE d.sold_or_resold NOT ILIKE 'yes%'), 0)::numeric AS total_rent_pw
      FROM hh_deal_links hl
      JOIN canonical_deals d ON d.deal_id = hl.deal_id
      LEFT JOIN latest_val lv ON lv.deal_id = d.deal_id
      LEFT JOIN deal_rent dr ON dr.deal_id = d.deal_id
      GROUP BY hl.household_id
    ),
    pr_mtgs AS (
      SELECT
        m.appointment_id,
        m.contact_id,
        m.start_at,
        COALESCE(o.outcome,
          CASE
            WHEN m.ghl_status ILIKE 'showed' THEN 'Showed'
            WHEN m.ghl_status ILIKE 'noshow' THEN 'No show'
            WHEN m.ghl_status ILIKE 'cancelled' THEN 'Cancelled'
            ELSE 'Booked'
          END
        ) AS eff_outcome,
        LOWER(TRIM(COALESCE(c.email, ''))) AS email,
        LOWER(TRIM(COALESCE(c.name, ''))) AS cname
      FROM review_meetings m
      LEFT JOIN review_outcomes o ON o.appointment_id = m.appointment_id
      LEFT JOIN review_contacts c ON c.contact_id = m.contact_id
      WHERE m.deleted IS NOT TRUE
        AND (m.calendar_id IN ('ziiNfM0fl5q8iWL5MDtF','fQPvq7ujG1HHvrPs0dfU') OR m.calendar_name ILIKE '%portfolio%review%')
    ),
    rev_agg AS (
      SELECT
        h.household_id,
        MAX(pm.start_at) AS last_meeting_at,
        MAX(pm.start_at) FILTER (WHERE pm.eff_outcome ILIKE 'showed%') AS last_sat_at,
        (ARRAY_AGG(pm.eff_outcome ORDER BY pm.start_at DESC))[1] AS last_outcome,
        COUNT(pm.appointment_id)::int AS mtg_cnt,
        COUNT(pm.appointment_id) FILTER (WHERE pm.eff_outcome ILIKE 'showed%')::int AS sat_cnt
      FROM canonical_households h
      LEFT JOIN pr_mtgs pm ON
        (pm.contact_id IS NOT NULL AND pm.contact_id = ANY(h.ghl_contact_ids))
        OR (pm.email <> '' AND pm.email = ANY(h.linked_emails))
        OR (pm.cname <> '' AND LOWER(h.display_name) = pm.cname)
      GROUP BY h.household_id
    ),
    claim_agg AS (
      SELECT household_id, COUNT(*)::int AS cnt
      FROM canonical_owner_claims
      WHERE status = 'pending'
      GROUP BY household_id
    ),
    pack_agg AS (
      SELECT household_id, COUNT(*)::int AS cnt
      FROM canonical_review_packs
      GROUP BY household_id
    )
    SELECT
      h.household_id,
      h.display_name,
      h.consultant_name,
      h.consultant_status,
      h.consultant_conflict_detail,
      h.review_month,
      h.linked_emails,
      h.linked_phones,
      COALESCE(h.priority_review_booking, FALSE) AS priority_review_booking,
      h.entity_types,
      h.search_tags,
      h.owner_confirmed_by,
      h.owner_confirmed_at,
      h.review_cadence_months,
      COALESCE(da.total_deals, 0)::int AS total_deals,
      COALESCE(da.active_deals, 0)::int AS active_deals,
      COALESCE(da.settled_deals, 0)::int AS settled_deals,
      COALESCE(da.inflight_deals, 0)::int AS inflight_deals,
      COALESCE(da.resold_deals, 0)::int AS resold_deals,
      COALESCE(da.active_purchase_cost, 0)::numeric AS active_purchase_cost,
      COALESCE(da.valued_count, 0)::int AS valued_count,
      COALESCE(da.valued_purchase_cost, 0)::numeric AS valued_purchase_cost,
      COALESCE(da.total_valuation, 0)::numeric AS total_valuation,
      COALESCE(da.y2026_unconditionals, 0)::int AS y2026_unconditionals,
      da.earliest_purchase_year,
      COALESCE(da.rent_count, 0)::int AS rent_count,
      COALESCE(da.unknown_entity_count, 0)::int AS unknown_entity_count,
      COALESCE(da.total_rent_pw, 0)::numeric AS total_rent_pw,
      ra.last_sat_at,
      ra.last_meeting_at,
      ra.last_outcome,
      COALESCE(ra.mtg_cnt, 0)::int AS mtg_cnt,
      COALESCE(ra.sat_cnt, 0)::int AS sat_cnt,
      COALESCE(ca.cnt, 0)::int AS pending_claim_count,
      COALESCE(pa.cnt, 0)::int AS pack_count
    FROM canonical_households h
    LEFT JOIN deal_agg da ON da.household_id = h.household_id
    LEFT JOIN rev_agg ra ON ra.household_id = h.household_id
    LEFT JOIN claim_agg ca ON ca.household_id = h.household_id
    LEFT JOIN pack_agg pa ON pa.household_id = h.household_id
    ORDER BY COALESCE(da.active_deals, 0) DESC, h.display_name ASC
  `;

  const [y26] = await sql`SELECT COUNT(*)::int AS cnt FROM v_year_wrapped_unconditionals WHERE unconditional_year = 2026`;

  const now = Date.now();
  const DAY = 86400_000;
  const consultantsSet = new Set<string>();
  const reviewBuckets: Record<string, number> = { upcoming: 0, sat_6m: 0, due_6_12m: 0, overdue_12m: 0, rebook: 0, never: 0 };
  let totalDeals = 0, activeDeals = 0, ownerConflicts = 0, unassigned = 0, pendingClaims = 0;

  const households: CanonicalHouseholdSummary[] = rows.map((r: any) => {
    if (r.consultant_name) consultantsSet.add(r.consultant_name);
    totalDeals += Number(r.total_deals || 0);
    activeDeals += Number(r.active_deals || 0);
    pendingClaims += Number(r.pending_claim_count || 0);

    const isConflict = String(r.consultant_status || '').toUpperCase().includes('CONFLICT') && !r.owner_confirmed_at;
    const isUnassigned = !r.consultant_name;
    if (isConflict) ownerConflicts++;
    if (isUnassigned) unassigned++;

    const lastSat = r.last_sat_at ? new Date(r.last_sat_at) : null;
    const lastMtg = r.last_meeting_at ? new Date(r.last_meeting_at) : null;
    const cadence = Number(r.review_cadence_months || 12);
    let nextDue: string | null = null;
    let bucket: CanonicalHouseholdSummary['review_bucket'] = 'never';

    if (lastMtg && lastMtg.getTime() > now) {
      bucket = 'upcoming';
    } else if (lastSat) {
      const daysSince = (now - lastSat.getTime()) / DAY;
      const dueDate = new Date(lastSat);
      dueDate.setMonth(dueDate.getMonth() + cadence);
      nextDue = dueDate.toISOString().slice(0, 10);
      if (daysSince <= 183) bucket = 'sat_6m';
      else if (daysSince <= 365) bucket = 'due_6_12m';
      else bucket = 'overdue_12m';
    } else if (Number(r.mtg_cnt || 0) > 0) {
      bucket = 'rebook';
    } else {
      bucket = 'never';
    }
    reviewBuckets[bucket]++;

    const flags: string[] = [];
    if (isConflict) flags.push('Owner Conflict');
    if (isUnassigned) flags.push('No Owner');
    if (Number(r.settled_deals || 0) > 0 && Number(r.valued_count || 0) < Number(r.settled_deals || 0)) {
      flags.push('Missing Valuation');
    }
    if (Number(r.settled_deals || 0) > 0 && Number(r.rent_count || 0) < Number(r.settled_deals || 0)) {
      flags.push('No Rent');
    }
    if (Number(r.unknown_entity_count || 0) > 0) flags.push('Unknown Entity');
    if (r.priority_review_booking) flags.push('Priority Booking');
    if (bucket === 'overdue_12m' || bucket === 'rebook') flags.push('Review Overdue');

    return {
      household_id: r.household_id,
      display_name: r.display_name,
      consultant_name: r.consultant_name,
      consultant_status: r.owner_confirmed_at ? 'Confirmed' : r.consultant_status,
      consultant_conflict_detail: r.consultant_conflict_detail,
      review_month: r.review_month,
      linked_emails: Array.isArray(r.linked_emails) ? r.linked_emails : [],
      linked_phones: Array.isArray(r.linked_phones) ? r.linked_phones : [],
      priority_review_booking: Boolean(r.priority_review_booking),
      entity_types: r.entity_types,
      search_tags: r.search_tags || r.display_name,
      owner_confirmed_by: r.owner_confirmed_by,
      owner_confirmed_at: r.owner_confirmed_at ? new Date(r.owner_confirmed_at).toISOString() : null,
      review_cadence_months: cadence,
      total_deals: Number(r.total_deals || 0),
      active_deals: Number(r.active_deals || 0),
      settled_deals: Number(r.settled_deals || 0),
      inflight_deals: Number(r.inflight_deals || 0),
      resold_deals: Number(r.resold_deals || 0),
      active_purchase_cost: Number(r.active_purchase_cost || 0),
      valued_count: Number(r.valued_count || 0),
      valued_purchase_cost: Number(r.valued_purchase_cost || 0),
      total_valuation: Number(r.total_valuation || 0),
      y2026_unconditionals: Number(r.y2026_unconditionals || 0),
      earliest_purchase_year: r.earliest_purchase_year ? Number(r.earliest_purchase_year) : null,
      rent_count: Number(r.rent_count || 0),
      unknown_entity_count: Number(r.unknown_entity_count || 0),
      total_rent_pw: Number(r.total_rent_pw || 0),
      last_sat_at: lastSat ? lastSat.toISOString().slice(0, 10) : null,
      last_meeting_at: r.last_meeting_at ? new Date(r.last_meeting_at).toISOString().slice(0, 10) : null,
      last_outcome: r.last_outcome || null,
      next_review_due: nextDue,
      review_bucket: bucket,
      pending_claim_count: Number(r.pending_claim_count || 0),
      pack_count: Number(r.pack_count || 0),
      health_flags: flags,
      health_score: Math.max(0, 100 - flags.length * 20),
    };
  });

  return {
    households,
    consultants: Array.from(consultantsSet).sort(),
    kpis: {
      total_households: households.length,
      total_deals: totalDeals,
      active_deals: activeDeals,
      y2026_unconditionals: Number(y26?.cnt || 0),
      owner_conflicts: ownerConflicts,
      unassigned,
      pending_claims: pendingClaims,
      review_buckets: reviewBuckets,
    },
  };
}

export async function getCanonicalHouseholdDetail(householdId: string) {
  const sql = getDb();
  const [hh] = await sql`SELECT * FROM canonical_households WHERE household_id = ${householdId}`;
  if (!hh) return null;

  const deals = await sql`
    WITH latest_val AS (
      SELECT DISTINCT ON (deal_id)
        deal_id, id AS val_id, value_low, value_mid, value_high, confidence, source AS val_source, as_of_date AS val_date, verified_by_consultant
      FROM canonical_property_valuations
      ORDER BY deal_id, as_of_date DESC, id DESC
    ),
    latest_dw AS (
      SELECT DISTINCT ON (deal_id)
        deal_id, id AS dw_id, label, occupancy, current_rent_pw, suggested_rent_pw, source AS rent_source, as_of_date AS rent_date
      FROM canonical_property_dwellings
      ORDER BY deal_id, id ASC
    ),
    latest_loan AS (
      SELECT DISTINCT ON (deal_id)
        deal_id, id AS loan_id, lender, balance AS loan_balance, loan_type, interest_rate, remaining_term_years, offset_balance, source AS loan_source, as_of_date AS loan_date
      FROM canonical_property_loans
      ORDER BY deal_id, id ASC
    )
    SELECT
      d.*,
      lv.value_low, lv.value_mid, lv.value_high, lv.val_source, lv.val_date, lv.verified_by_consultant,
      ld.current_rent_pw, ld.occupancy, ld.rent_source, ld.rent_date,
      ll.lender, ll.loan_balance, ll.loan_type, ll.interest_rate, ll.offset_balance, ll.loan_source, ll.loan_date,
      (dh.deal_id IS NOT NULL) AS is_shared,
      dh.ownership_pct,
      (
        SELECT STRING_AGG(oh.display_name, ', ' ORDER BY oh.display_name)
        FROM canonical_deal_households odh
        JOIN canonical_households oh ON oh.household_id = odh.household_id
        WHERE odh.deal_id = d.deal_id AND odh.household_id <> ${householdId}
      ) AS co_owner_names
    FROM canonical_deals d
    LEFT JOIN canonical_deal_households dh ON dh.deal_id = d.deal_id AND dh.household_id = ${householdId}
    LEFT JOIN latest_val lv ON lv.deal_id = d.deal_id
    LEFT JOIN latest_dw ld ON ld.deal_id = d.deal_id
    LEFT JOIN latest_loan ll ON ll.deal_id = d.deal_id
    WHERE d.household_id = ${householdId} OR dh.household_id = ${householdId}
    ORDER BY (d.sold_or_resold ILIKE 'yes%') ASC, COALESCE(d.unconditional_year, 2099) ASC, d.prop_num_in_hh ASC
  `;

  const [financials] = await sql`SELECT * FROM canonical_household_financials WHERE household_id = ${householdId}`;
  const relationships = await sql`SELECT * FROM canonical_household_relationships WHERE household_id = ${householdId} ORDER BY id DESC`;
  const claims = await sql`SELECT * FROM canonical_owner_claims WHERE household_id = ${householdId} ORDER BY requested_at DESC`;
  const packs = await sql`SELECT pack_id, pack_title, created_by, created_at, notes FROM canonical_review_packs WHERE household_id = ${householdId} ORDER BY created_at DESC LIMIT 20`;
  const edits = await sql`
    SELECT id, entity_type, entity_id, entity_label, action, field_name, old_value, new_value, edited_by_name, edited_at, reason, reverted_by_log_id
    FROM app_edit_log
    WHERE tool_name = 'canonical-portfolio-reviews'
      AND (entity_id = ${householdId} OR entity_id IN (SELECT deal_id FROM canonical_deals WHERE household_id = ${householdId}))
    ORDER BY edited_at DESC
    LIMIT 25
  `;

  const meetings = await sql`
    SELECT
      m.appointment_id, m.calendar_name, m.start_at, m.ghl_status, m.title,
      COALESCE(o.outcome,
        CASE
          WHEN m.ghl_status ILIKE 'showed' THEN 'Showed'
          WHEN m.ghl_status ILIKE 'noshow' THEN 'No show'
          WHEN m.ghl_status ILIKE 'cancelled' THEN 'Cancelled'
          ELSE 'Booked'
        END
      ) AS effective_outcome,
      o.note AS outcome_note
    FROM review_meetings m
    LEFT JOIN review_outcomes o ON o.appointment_id = m.appointment_id
    LEFT JOIN review_contacts c ON c.contact_id = m.contact_id
    WHERE m.deleted IS NOT TRUE
      AND (m.calendar_id IN ('ziiNfM0fl5q8iWL5MDtF','fQPvq7ujG1HHvrPs0dfU') OR m.calendar_name ILIKE '%portfolio%review%')
      AND (
        (m.contact_id IS NOT NULL AND m.contact_id = ANY(${hh.ghl_contact_ids || []}::text[]))
        OR (LOWER(TRIM(COALESCE(c.email, ''))) = ANY(${hh.linked_emails || []}::text[]))
        OR (LOWER(TRIM(COALESCE(c.name, ''))) = LOWER(${hh.display_name}))
      )
    ORDER BY m.start_at DESC
    LIMIT 20
  `;

  return { household: hh, deals, financials: financials || null, relationships, claims, packs, edits, meetings };
}
