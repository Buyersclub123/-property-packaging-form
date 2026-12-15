import { NextRequest, NextResponse } from 'next/server';
import { SHARED_MAILBOXES } from '@/lib/userAuth';

// Shared mailboxes can't be tied to a person, so they can't use the tools at all (JT 15/12).
// Checked on every request, so anyone already signed in as one is shut out at their next page load or refresh.
// GHL, Make and timer requests carry no Cloudflare login email, so they pass.
export function middleware(request: NextRequest) {
  const email = request.headers.get('Cf-Access-Authenticated-User-Email')?.trim().toLowerCase();
  if (!email || !SHARED_MAILBOXES.includes(email)) return NextResponse.next();

  const message = `${email} is a shared mailbox and can't be used for Buyers Club tools. Sign out, then sign in with your own @buyersclub.com.au Google account.`;
  if (request.nextUrl.pathname.startsWith('/api/')) {
    return NextResponse.json({ error: `NOT ALLOWED - ${message}` }, { status: 403 });
  }
  const safe = message.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Shared mailbox not allowed</title></head>
<body style="font-family:sans-serif;max-width:560px;margin:80px auto;padding:0 16px">
<h1 style="font-size:20px">Shared mailbox not allowed</h1><p>${safe}</p>
<p><a href="/cdn-cgi/access/logout">Sign out</a></p></body></html>`;
  return new NextResponse(html, { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
