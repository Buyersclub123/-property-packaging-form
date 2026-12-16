import { NextRequest, NextResponse } from 'next/server';
import { sendCtrAlert } from '../alerts';
import { emailFromHeaders } from '@/lib/tileAccess';
import { saveIdentityError } from '@/lib/userAuth';
import { performCtrSave } from '@/lib/ctrSave';
import { attemptRequest, createRequest, getRequest, saveBodyFrom } from '@/lib/ctrSaveRequests';

// Always run at request time, never pre-render at build (data must be live)
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// One CTRT row save. Recorded as Requested first (src/lib/ctrSaveRequests.ts), then tried once:
//   200 status 'saved'      GHL accepted it.
//   202 status 'requested'  GHL busy or down: still Requested; the page tries again with { requestId } for up to
//                           30 seconds, then the background retry takes over.
//   4xx status 'failed'     the value was refused, or GHL rejected it; reason in `error`.
// mode 'batch' (Save All): the row was recorded up front by ./register and is sent with { requestId };
// GHL gets the usual ~10 seconds of retries in this one try. Otherwise one quick retry so the person hears quickly.
export async function PUT(request: NextRequest) {
  try {
    const email = emailFromHeaders(request.headers);
    const identityError = saveIdentityError(email);
    if (identityError) {
      return NextResponse.json({ error: identityError }, { status: 403 });
    }
    const raw = await request.json();
    const batch = raw.mode === 'batch';

    let requestId = Number.isInteger(raw.requestId) ? Number(raw.requestId) : null;
    if (requestId) {
      const existing = await getRequest(requestId);
      if (!existing || existing.user_email !== email) {
        return NextResponse.json({ status: 'failed', error: 'Save request not found' }, { status: 404 });
      }
    } else {
      const body = saveBodyFrom(raw);
      if (!body.opportunityId) return NextResponse.json({ status: 'failed', error: 'opportunityId is required' }, { status: 400 });
      try {
        requestId = await createRequest(email, body);
      } catch (e) {
        console.error('CTR save request not recorded; saving directly:', e);
        return saveWithoutRequest(email, body);
      }
    }

    const out = await attemptRequest(requestId, batch ? undefined : 1);
    if (out.status === 'saved') return NextResponse.json({ success: true, status: 'saved', requestId, settled: out.settled });
    if (out.status === 'requested') return NextResponse.json({ status: 'requested', requestId, error: out.error }, { status: 202 });
    return NextResponse.json({ status: 'failed', requestId, error: out.error }, { status: out.httpStatus >= 400 ? out.httpStatus : 400 });
  } catch (error) {
    console.error('CTR update error:', error);
    return NextResponse.json({ status: 'failed', error: 'Failed to update opportunity' }, { status: 500 });
  }
}

/** The save table can't be reached: save straight to GHL as before, so people can still work. */
async function saveWithoutRequest(email: string | null, body: ReturnType<typeof saveBodyFrom>) {
  const result = await performCtrSave(email, body);
  if (result.kind === 'saved') return NextResponse.json({ success: true, status: 'saved', settled: result.settled });
  if (result.kind !== 'invalid') {
    sendCtrAlert({
      type: `${result.part}-save-failed`,
      subject: `A user's edit failed to save to GHL (${result.part} fields)`,
      reason: 'A user edited fields in the tool and GHL rejected the save. The save table could not be reached, so it was not kept for a retry.',
      impact: 'The user\'s change was NOT written to GHL. They saw an error in the tool.',
      action: 'Check GHL API status, the GHL_BEARER_TOKEN write scopes and the database.',
      detailsHtml: `<p>Opportunity: ${body.opportunityId}</p><p>HTTP ${result.status}</p><pre>${result.detail}</pre>`,
    });
  }
  return NextResponse.json({ status: 'failed', error: result.error }, { status: result.status });
}
