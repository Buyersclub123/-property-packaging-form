import { NextRequest, NextResponse } from 'next/server';
import { renderCommsEmail } from '@/lib/commsEmails/render';
import { getTemplate } from '@/lib/commsEmails/store';
import { COMMS_CODES, type CommsCode, type CommsTemplate, type MergeValues } from '@/lib/commsEmails/templates';

export const dynamic = 'force-dynamic';

// POST /api/comms-email/preview { code, values, template? } — renders only; the admin page passes its unsaved draft.
export async function POST(request: NextRequest) {
  const { code, values, template } = (await request.json()) as { code: CommsCode; values: MergeValues; template?: CommsTemplate };
  if (!COMMS_CODES.includes(code)) return NextResponse.json({ error: 'Unknown email' }, { status: 400 });
  const t = template ? { ...(await getTemplate(code)), ...template, code } : await getTemplate(code);
  return NextResponse.json(await renderCommsEmail(t, values || {}));
}
