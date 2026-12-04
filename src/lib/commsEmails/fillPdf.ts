// Fills the {{property_address}} and {{ba_name}} · {{ba_mobile}} placeholders in the two top boxes of the
// "What to expect after exchange" checklists (both supplied on 3 Dec use this layout, 3pt apart).
// A replacement PDF needs the same boxes; the admin page shows a filled sample so the team can check it.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

// Points from the top-left of the A4 page.
const COVER_TOP = 156;
const COVER_BOTTOM = 171;
const BASELINE = 166.5;
const SPOTS = [
  { x: 53, width: 232, key: 'address' as const },
  { x: 315, width: 232, key: 'ba' as const },
];

export async function fillChecklist(bytes: Buffer, v: { address: string; baName: string; baMobile: string }): Promise<Buffer> {
  const pdf = await PDFDocument.load(bytes);
  const page = pdf.getPage(0);
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const { height } = page.getSize();
  // Standard PDF fonts only cover Latin-1: flatten line breaks and drop anything else.
  const clean = (t: string) => t.replace(/\s*\r?\n\s*/g, ', ').replace(/[\u2013\u2014]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
  const text = { address: clean(v.address), ba: clean([v.baName, v.baMobile].filter(Boolean).join(' · ')) };
  for (const s of SPOTS) {
    let size = 10;
    while (size > 6 && font.widthOfTextAtSize(text[s.key], size) > s.width) size -= 0.5;
    page.drawRectangle({ x: s.x - 2, y: height - COVER_BOTTOM, width: s.width + 4, height: COVER_BOTTOM - COVER_TOP, color: rgb(1, 1, 1) });
    page.drawText(text[s.key], { x: s.x, y: height - BASELINE, size, font, color: rgb(0.176, 0.176, 0.176) });
  }
  return Buffer.from(await pdf.save());
}
