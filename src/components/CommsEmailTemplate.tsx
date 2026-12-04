// Fixed layout for the comms emails (Luca's process). Same branding as the Exchange Email POC: logo, yellow rule,
// Calibri body. Wording comes from the template; gaps render highlighted so the sender can see what's missing.
import React from 'react';
import { bodyBlocks, gapText, type MergeKey, type MergeValues } from '@/lib/commsEmails/templates';

const YELLOW = '#FBD721';
const CHARCOAL_DARK = '#2A2A2A';
const FONT = "Calibri,'Segoe UI',Arial,sans-serif";
const LOGO_URL = 'https://property-packaging-form.vercel.app/logo.jpg';

function Merged({ text, values }: { text: string; values: MergeValues }) {
  const parts = text.split(/(\{\{\s*[a-z_]+\s*\}\})/g);
  return (
    <>
      {parts.map((part, i) => {
        const m = part.match(/^\{\{\s*([a-z_]+)\s*\}\}$/);
        if (!m) return part.split('\n').map((line, j) => <React.Fragment key={`${i}-${j}`}>{j > 0 && <br />}{line}</React.Fragment>);
        const v = values[m[1] as MergeKey]?.trim();
        return v ? <React.Fragment key={i}>{v}</React.Fragment> : <span key={i} style={{ background: '#fff3a0', padding: '0 3px' }}>{gapText(m[1])}</span>;
      })}
    </>
  );
}

export function CommsEmailTemplate({ title, body, values }: { title: string; body: string; values: MergeValues }) {
  return (
    <div style={{ maxWidth: 680, margin: '0 auto', background: '#fff', border: '1px solid #ddd', fontFamily: FONT }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', borderBottom: `3px solid ${YELLOW}` }}>
        <tbody><tr>
          <td style={{ padding: '14px 16px', width: 110, verticalAlign: 'middle' }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- email HTML needs a plain img */}
            <img src={LOGO_URL} alt="Buyers Club" style={{ height: 46, width: 'auto' }} />
          </td>
          <td style={{ padding: '14px 16px', verticalAlign: 'middle' }}>
            <span style={{ fontSize: 20, fontWeight: 700, color: CHARCOAL_DARK, fontFamily: FONT }}>{title}</span>
          </td>
        </tr></tbody>
      </table>
      <div style={{ padding: '14px 18px', fontSize: 14, lineHeight: 1.5, color: '#111' }}>
        {bodyBlocks(body).map((b, i) =>
          b.kind === 'p' ? (
            <p key={i} style={{ margin: '0 0 10px 0' }}><Merged text={b.text} values={values} /></p>
          ) : (
            <ol key={i} style={{ margin: '0 0 10px 0', paddingLeft: 22 }}>
              {b.items.map((item, j) => {
                const [head, ...rest] = item.split(/:\s/);
                return (
                  <li key={j} style={{ margin: '0 0 6px 0' }}>
                    {rest.length ? <><strong><Merged text={head} values={values} />:</strong> <Merged text={rest.join(': ')} values={values} /></> : <Merged text={item} values={values} />}
                  </li>
                );
              })}
            </ol>
          )
        )}
      </div>
    </div>
  );
}
