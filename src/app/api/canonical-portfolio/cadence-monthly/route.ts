import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const months = Math.min(36, Math.max(3, Number(req.nextUrl.searchParams.get('months') || 12)));
    const sql = getDb();

    const rows = await sql`
      WITH pr_mtgs AS (
        SELECT
          m.appointment_id,
          m.contact_id,
          m.start_at,
          TO_CHAR(m.start_at AT TIME ZONE 'Australia/Brisbane', 'YYYY-MM') AS ym,
          TO_CHAR(m.start_at AT TIME ZONE 'Australia/Brisbane', 'DD Mon') AS day_label,
          COALESCE(
            NULLIF(TRIM(o.outcome), ''),
            CASE
              WHEN m.ghl_status ILIKE 'showed' THEN 'Showed'
              WHEN m.ghl_status ILIKE 'noshow' THEN 'No show'
              WHEN m.ghl_status ILIKE 'cancelled' THEN 'Cancelled'
              ELSE 'Booked'
            END
          ) AS eff_outcome,
          COALESCE(NULLIF(TRIM(c.name), ''), NULLIF(TRIM(m.title), ''), 'Unknown Client') AS contact_name,
          LOWER(TRIM(COALESCE(c.email, ''))) AS email,
          LOWER(TRIM(COALESCE(c.name, ''))) AS cname
        FROM review_meetings m
        LEFT JOIN review_outcomes o ON o.appointment_id = m.appointment_id
        LEFT JOIN review_contacts c ON c.contact_id = m.contact_id
        WHERE m.deleted IS NOT TRUE
          AND (m.calendar_id IN ('ziiNfM0fl5q8iWL5MDtF','fQPvq7ujG1HHvrPs0dfU') OR m.calendar_name ILIKE '%portfolio%review%')
          AND m.start_at >= (NOW() - (${months} || ' months')::interval)
          AND m.start_at <= (NOW() + interval '3 months')
      ),
      matched AS (
        SELECT DISTINCT ON (pm.appointment_id)
          pm.appointment_id,
          pm.ym,
          pm.day_label,
          pm.start_at,
          pm.eff_outcome,
          COALESCE(h.display_name, pm.contact_name) AS client_name,
          h.household_id,
          COALESCE(h.consultant_name, 'Unassigned') AS consultant_name
        FROM pr_mtgs pm
        LEFT JOIN canonical_households h ON
          (pm.contact_id IS NOT NULL AND pm.contact_id = ANY(h.ghl_contact_ids))
          OR (pm.email <> '' AND pm.email = ANY(h.linked_emails))
          OR (pm.cname <> '' AND LOWER(h.display_name) = pm.cname)
        ORDER BY pm.appointment_id, h.household_id NULLS LAST
      )
      SELECT *
      FROM matched
      ORDER BY start_at DESC
    `;

    return NextResponse.json({ rows });
  } catch (err: any) {
    console.error('[canonical-portfolio/cadence-monthly] GET error:', err);
    return NextResponse.json({ error: err?.message || 'Failed to load monthly bookings' }, { status: 500 });
  }
}
