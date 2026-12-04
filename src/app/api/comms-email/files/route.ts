import { NextRequest, NextResponse } from 'next/server';
import { fillChecklist } from '@/lib/commsEmails/fillPdf';
import { addFile, getFile } from '@/lib/commsEmails/store';

export const dynamic = 'force-dynamic';
const MAX_BYTES = 3 * 1024 * 1024;

// POST multipart { file, by } — stores a template attachment. Returns { fileId, name }.
export async function POST(request: NextRequest) {
  const form = await request.formData();
  const file = form.get('file');
  const by = String(form.get('by') || '');
  if (!(file instanceof File)) return NextResponse.json({ error: 'file is required' }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: 'Attachments must be under 3 MB' }, { status: 413 });
  const id = await addFile(file.name, file.type || 'application/octet-stream', Buffer.from(await file.arrayBuffer()), by);
  return NextResponse.json({ fileId: id, name: file.name });
}

// GET ?id=..[&address=..&baName=..&baMobile=..] — the stored file; with fill values, the filled PDF (admin sample / compose preview).
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const f = await getFile(Number(q.get('id')));
  if (!f) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const fill = q.has('address') && f.mime === 'application/pdf';
  const bytes = fill ? await fillChecklist(f.bytes, { address: q.get('address') || '', baName: q.get('baName') || '', baMobile: q.get('baMobile') || '' }) : f.bytes;
  return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': f.mime, 'Content-Disposition': `inline; filename="${f.name.replace(/"/g, '')}"`, 'Cache-Control': 'no-store' } });
}
