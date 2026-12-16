import { NextRequest, NextResponse } from 'next/server';
import { filterHistory, loadHistory } from '@/lib/editHistory';
import { emailFromHeaders } from '@/lib/tileAccess';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 300;

// Read-only edit history for the Edit history page (JT 15/12).
export async function GET(request: NextRequest) {
  if (!emailFromHeaders(request.headers)) {
    return NextResponse.json({ error: 'Not signed in (no Cloudflare Access email).' }, { status: 401 });
  }
  try {
    const p = request.nextUrl.searchParams;
    const text = (k: string) => p.get(k)?.trim() || undefined;
    const rows = await loadHistory();
    const filtered = filterHistory(rows, {
      status: text('status'),
      person: text('person'),
      opportunity: text('opportunity'),
      address: text('address'),
      recordId: text('recordId'),
      opportunityId: text('opp'),
      field: text('field'),
      from: text('from'),
      to: text('to'),
      showRepeats: p.get('repeats') === '1',
    });
    const offset = Math.max(0, Number(p.get('offset')) || 0);
    return NextResponse.json({
      rows: filtered.slice(offset, offset + PAGE_SIZE),
      total: filtered.length,
      people: [...new Set(rows.map((r) => r.who))].sort(),
      fields: [...new Set(rows.map((r) => r.field))].sort(),
    });
  } catch (err) {
    console.error('Edit history API error:', err);
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Unknown error' }, { status: 500 });
  }
}
