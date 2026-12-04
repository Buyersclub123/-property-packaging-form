import { NextRequest, NextResponse } from 'next/server';
import { getTemplate, saveTemplate, templateAudit } from '@/lib/commsEmails/store';
import { COMMS_CODES, DEFAULT_TEMPLATES, type CommsCode, type CommsTemplate } from '@/lib/commsEmails/templates';

export const dynamic = 'force-dynamic';

// GET /api/comms-email/templates?code=E1.1 — the saved template (or Luca's default) and its change log.
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code') as CommsCode;
  if (!COMMS_CODES.includes(code)) return NextResponse.json({ codes: COMMS_CODES.map((c) => ({ code: c, name: DEFAULT_TEMPLATES[c].name })) });
  const [template, audit] = await Promise.all([getTemplate(code), templateAudit(code)]);
  return NextResponse.json({ template, audit }, { headers: { 'Cache-Control': 'no-store' } });
}

// PUT /api/comms-email/templates { code, template, by }
export async function PUT(request: NextRequest) {
  const { code, template, by } = (await request.json()) as { code: CommsCode; template: CommsTemplate; by: string };
  if (!COMMS_CODES.includes(code) || !template) return NextResponse.json({ error: 'code and template are required' }, { status: 400 });
  if (!String(by || '').toLowerCase().endsWith('@buyersclub.com.au')) return NextResponse.json({ error: 'Sign in with your @buyersclub.com.au email' }, { status: 400 });
  if (!template.subject?.trim() || !template.body?.trim()) return NextResponse.json({ error: 'Subject and body are required' }, { status: 400 });
  await saveTemplate(code, template, by);
  return NextResponse.json({ ok: true, template: await getTemplate(code), audit: await templateAudit(code) });
}
