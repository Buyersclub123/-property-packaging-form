import { NextRequest, NextResponse } from 'next/server';
import { emailFromHeaders } from '@/lib/tileAccess';
import { saveIdentityError } from '@/lib/userAuth';
import { BATCH_FIRST_TRY_SECONDS, createRequest, saveBodyFrom } from '@/lib/ctrSaveRequests';

export const dynamic = 'force-dynamic';

const MAX_ROWS = 200;

// Save All: records every ticked row as Requested before any is sent, so rows not reached if the tab is closed
// are still saved by the background retry. Body { saves: [...] }; returns { requestIds } in the same order.
export async function POST(request: NextRequest) {
  const email = emailFromHeaders(request.headers);
  const identityError = saveIdentityError(email);
  if (identityError) return NextResponse.json({ error: identityError }, { status: 403 });
  try {
    const { saves } = await request.json();
    if (!Array.isArray(saves) || !saves.length || saves.length > MAX_ROWS) {
      return NextResponse.json({ error: `Send 1 to ${MAX_ROWS} rows` }, { status: 400 });
    }
    const bodies = saves.map((s) => saveBodyFrom(s || {}));
    if (bodies.some((b) => !b.opportunityId)) return NextResponse.json({ error: 'opportunityId is required on every row' }, { status: 400 });
    const requestIds: number[] = [];
    for (const b of bodies) requestIds.push(await createRequest(email, b, BATCH_FIRST_TRY_SECONDS));
    return NextResponse.json({ requestIds });
  } catch (e) {
    console.error('CTR Save All register failed:', e);
    return NextResponse.json({ error: 'Could not record the saves' }, { status: 500 });
  }
}
