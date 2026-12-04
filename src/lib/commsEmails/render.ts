import { mergeText, usedFields, type CommsTemplate, type MergeValues } from './templates';

export const EMAIL_TITLES: Record<string, string> = {
  I1: 'Solicitor introduction',
  'E1.1': 'Contract exchanged',
  'E1.2': 'Contract of sale',
  'E2.1': 'Land contract exchanged',
  'E2.2': 'Land contract of sale',
  'E3.1': 'Build contract exchanged',
  'E3.2': 'Build contract',
  F1: 'Formal approval received',
  F2: 'Property manager introduction',
  U1: 'Pre-settlement inspection',
};

export async function renderCommsEmail(t: CommsTemplate, values: MergeValues): Promise<{ subject: string; html: string; gaps: string[] }> {
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { CommsEmailTemplate } = await import('@/components/CommsEmailTemplate');
  const inner = renderToStaticMarkup(React.createElement(CommsEmailTemplate, { title: EMAIL_TITLES[t.code] || t.name, body: t.body, values }));
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:16px;background:#f4f4f4">${inner}</body></html>`;
  return { subject: mergeText(t.subject, values), html, gaps: usedFields(t).filter((k) => !values[k]?.trim()) };
}
