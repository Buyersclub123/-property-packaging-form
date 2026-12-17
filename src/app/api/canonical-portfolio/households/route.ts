import { NextResponse } from 'next/server';
import { listCanonicalHouseholds } from '@/lib/canonicalPortfolio';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const data = await listCanonicalHouseholds();
    return NextResponse.json(data);
  } catch (err: any) {
    console.error('[canonical-portfolio/households] GET error:', err);
    return NextResponse.json({ error: err?.message || 'Failed to load canonical households' }, { status: 500 });
  }
}
