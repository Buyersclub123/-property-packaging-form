'use client';

// Admin > Exchange & Settlement Email Templates: the team edits each comms email's recipients, subject, wording and stored
// attachments. The layout is fixed (CommsEmailTemplate); every saved change goes in the change log.

import React, { useEffect, useState } from 'react';
import { getUserEmail, saveUserEmail, validateUserEmail } from '@/lib/userAuth';
import { MergeFieldEditor } from '@/components/MergeFieldEditor';
import { MERGE_FIELDS, RECIPIENT_ROLES, type CommsCode, type CommsTemplate, type MergeValues } from '@/lib/commsEmails/templates';

const SAMPLE: MergeValues = {
  client_first_name: 'Sam & Alex',
  property_address: '12 Sample St, Brisbane QLD 4000',
  solicitor_name: 'Jane Lawyer',
  broker_name: 'Ben Broker',
  ba_name: 'Pat Buyer',
  ba_mobile: '0400 000 000',
};
const inputCls = 'w-full px-2 py-1 text-xs rounded border border-gray-300 bg-white focus:outline-none focus:ring-1 focus:ring-blue-500';
const listToText = (l: string[]) => l.join(', ');
const textToList = (s: string) => s.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
type Audit = { field: string; oldValue: string; newValue: string; by: string; at: string };

export default function CommsTemplatesAdmin() {
  const [authEmail, setAuthEmail] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [codes, setCodes] = useState<{ code: CommsCode; name: string }[]>([]);
  const [code, setCode] = useState<CommsCode>('E1.1');
  const [saved, setSaved] = useState<CommsTemplate | null>(null);
  const [draft, setDraft] = useState<CommsTemplate | null>(null);
  const [lists, setLists] = useState({ to: '', cc: '', bcc: '' });
  const [audit, setAudit] = useState<Audit[]>([]);
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null);
  const [leftW, setLeftW] = useState(680);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const w = Number(localStorage.getItem('commsTemplatesLeftW'));
    if (w >= 360) setLeftW(w);
  }, []);
  const startDrag = (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = leftW;
    let w = w0;
    setDragging(true);
    const move = (ev: PointerEvent) => {
      w = Math.min(Math.max(360, w0 + ev.clientX - x0), window.innerWidth - 400);
      setLeftW(w);
    };
    const up = () => {
      setDragging(false);
      localStorage.setItem('commsTemplatesLeftW', String(Math.round(w)));
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const e = getUserEmail();
    if (e) setAuthEmail(e);
    fetch('/api/comms-email/templates').then((r) => r.json()).then((d) => setCodes(d.codes || [])).catch(() => undefined);
  }, []);

  function load(t: CommsTemplate, a: Audit[]) {
    setSaved(t); setDraft(t); setAudit(a);
    setLists({ to: listToText(t.to), cc: listToText(t.cc), bcc: listToText(t.bcc) });
  }
  useEffect(() => {
    fetch(`/api/comms-email/templates?code=${code}&_t=${Date.now()}`, { cache: 'no-store' }).then((r) => r.json()).then((d) => load(d.template, d.audit || [])).catch((e) => setMsg({ ok: false, text: String(e) }));
  }, [code]);

  const current: CommsTemplate | null = draft && { ...draft, to: textToList(lists.to), cc: textToList(lists.cc), bcc: textToList(lists.bcc) };
  const currentJson = JSON.stringify(current);
  useEffect(() => {
    if (!currentJson || currentJson === 'null') return;
    const t = setTimeout(() => {
      fetch('/api/comms-email/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, values: SAMPLE, template: JSON.parse(currentJson) }) })
        .then((r) => r.json()).then(setPreview).catch(() => undefined);
    }, 300);
    return () => clearTimeout(t);
  }, [code, currentJson]);

  const dirty = !!saved && !!current && JSON.stringify({ ...saved, updatedBy: undefined, updatedAt: undefined }) !== JSON.stringify({ ...current, updatedBy: undefined, updatedAt: undefined });

  async function save() {
    if (!current) return;
    setBusy(true); setMsg(null);
    try {
      const r = await fetch('/api/comms-email/templates', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, template: current, by: authEmail }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      load(d.template, d.audit || []);
      setMsg({ ok: true, text: 'Saved. The next email sent uses this version.' });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  async function upload(file: File, replaceIndex?: number) {
    if (!draft) return;
    const form = new FormData();
    form.append('file', file);
    form.append('by', authEmail);
    const r = await fetch('/api/comms-email/files', { method: 'POST', body: form });
    const d = await r.json();
    if (!r.ok) return setMsg({ ok: false, text: d.error || `Upload failed (HTTP ${r.status})` });
    const att = { fileId: d.fileId, name: d.name, fillPlaceholders: file.type === 'application/pdf' };
    const next = [...draft.attachments];
    if (replaceIndex === undefined) next.push(att); else next[replaceIndex] = { ...att, fillPlaceholders: next[replaceIndex].fillPlaceholders };
    setDraft({ ...draft, attachments: next });
    setMsg({ ok: true, text: `${d.name} uploaded. Check the filled sample, then Save.` });
  }

  if (!authEmail) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-100">
        <form className="w-full max-w-sm rounded bg-white p-8 shadow" onSubmit={(e) => { e.preventDefault(); const v = validateUserEmail(emailInput); if (v.isValid && v.email) { saveUserEmail(v.email); setAuthEmail(v.email); } else alert(v.error || 'Invalid email'); }}>
          <h2 className="mb-2 text-lg font-bold">Exchange & Settlement Email Templates</h2>
          <input className={`${inputCls} mb-3 text-sm`} type="email" value={emailInput} onChange={(e) => setEmailInput(e.target.value)} placeholder="your.name@buyersclub.com.au" />
          <button className="w-full rounded bg-[#FBD721] py-2 text-sm font-bold" type="submit">Continue</button>
        </form>
      </div>
    );
  }

  const sampleQs = new URLSearchParams({ address: SAMPLE.property_address!, baName: SAMPLE.ba_name!, baMobile: SAMPLE.ba_mobile! });
  return (
    <div className="min-h-screen bg-gray-100 text-gray-900" style={{ fontFamily: 'Calibri, Segoe UI, Arial, sans-serif' }}>
      <div className="flex items-center gap-4 bg-[#2A2A2A] px-4 py-2.5 text-white">
        <span className="text-base font-bold">Exchange & Settlement Email Templates</span>
        <select className="rounded px-2 py-1 text-xs text-gray-900" value={code} onChange={(e) => setCode(e.target.value as CommsCode)}>
          {codes.map((c) => <option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}
        </select>
        <span className="ml-auto text-xs text-gray-300">Signed in as <strong className="text-white">{authEmail}</strong></span>
      </div>
      {draft && (
        <div className={`flex items-start p-4 text-xs ${dragging ? 'cursor-col-resize select-none' : ''}`}>
          <div className="shrink-0 space-y-3" style={{ width: leftW }}>
            <section className="rounded border border-gray-200 bg-white p-3">
              <div className="mb-2 text-[11px] text-gray-500">Sent when: {draft.trigger}. Deal types: {draft.dealTypes}.</div>
              <h3 className="mb-1 text-sm font-bold">Recipients</h3>
              <p className="mb-2 text-[11px] text-gray-500">Comma-separated. Use {RECIPIENT_ROLES.map((r) => <code key={r.key} className="mx-0.5 rounded bg-gray-100 px-1" title={r.label}>{r.key}</code>)} for the deal&apos;s people, or type an email address.</p>
              {(['to', 'cc', 'bcc'] as const).map((k) => (
                <div key={k} className="mb-2">
                  <label className="text-[10px] font-semibold uppercase text-gray-500">{k}</label>
                  <input className={inputCls} value={lists[k]} onChange={(e) => setLists({ ...lists, [k]: e.target.value })} />
                </div>
              ))}
            </section>
            <section className="rounded border border-gray-200 bg-white p-3">
              <h3 className="mb-1 text-sm font-bold">Wording</h3>
              <p className="mb-2 text-[11px] text-gray-500">
                Click where the value should go, then &ldquo;+ Insert field&rdquo; and pick from the list. The grey tags are filled from each deal; click one to change or remove it. A blank line starts a new paragraph; lines starting &ldquo;1. &rdquo;, &ldquo;2. &rdquo; make a numbered list.
              </p>
              <label className="text-[10px] font-semibold uppercase text-gray-500">Subject</label>
              <div className="mb-2"><MergeFieldEditor fields={MERGE_FIELDS} value={draft.subject} onChange={(v) => setDraft((d) => (d ? { ...d, subject: v } : d))} className={`${inputCls} min-h-[28px]`} /></div>
              <label className="text-[10px] font-semibold uppercase text-gray-500">Body</label>
              <MergeFieldEditor fields={MERGE_FIELDS} multiline value={draft.body} onChange={(v) => setDraft((d) => (d ? { ...d, body: v } : d))} className={`${inputCls} h-80 resize-y overflow-auto leading-relaxed`} />
              <label className="mt-2 block text-[10px] font-semibold uppercase text-gray-500">Notes (internal, not sent)</label>
              <textarea className={`${inputCls} h-16`} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
            </section>
            <section className="rounded border border-gray-200 bg-white p-3">
              <h3 className="mb-1 text-sm font-bold">Attachments</h3>
              <p className="mb-2 text-[11px] text-gray-500">Attached to every send. &ldquo;Fill placeholders&rdquo; writes the property address, BA name and BA mobile into the PDF&apos;s top boxes. Open the filled sample to check a new file lines up.</p>
              {draft.attachments.map((a, i) => (
                <div key={`${a.fileId}-${i}`} className="mb-1 flex flex-wrap items-center gap-2 border-b border-gray-100 pb-1">
                  <a className="text-blue-600 underline" href={`/api/comms-email/files?id=${a.fileId}`} target="_blank" rel="noreferrer">{a.name}</a>
                  {a.fillPlaceholders && <a className="text-blue-600 underline" href={`/api/comms-email/files?id=${a.fileId}&${sampleQs}`} target="_blank" rel="noreferrer">filled sample</a>}
                  <label className="flex items-center gap-1"><input type="checkbox" checked={a.fillPlaceholders} onChange={(e) => setDraft({ ...draft, attachments: draft.attachments.map((x, j) => (j === i ? { ...x, fillPlaceholders: e.target.checked } : x)) })} />Fill placeholders</label>
                  <label className="cursor-pointer text-blue-600 underline">Replace<input type="file" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0], i)} /></label>
                  <button className="text-red-600 underline" onClick={() => setDraft({ ...draft, attachments: draft.attachments.filter((_, j) => j !== i) })}>Remove</button>
                </div>
              ))}
              <label className="mt-1 inline-block cursor-pointer rounded border border-gray-300 px-2 py-1">+ Add attachment<input type="file" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} /></label>
            </section>
            <div className="flex items-center gap-2">
              <button className="rounded bg-[#FBD721] px-4 py-1.5 font-bold disabled:opacity-50" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
              {dirty && <button className="underline" onClick={() => saved && load(saved, audit)}>Discard changes</button>}
              {saved && 'updatedBy' in saved && (saved as CommsTemplate & { updatedBy?: string }).updatedBy && <span className="text-gray-500">Last saved by {(saved as CommsTemplate & { updatedBy?: string }).updatedBy}</span>}
            </div>
            {msg && <div className={`rounded p-2 ${msg.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`}>{msg.text}</div>}
            <section className="rounded border border-gray-200 bg-white p-3">
              <h3 className="mb-1 text-sm font-bold">Change log</h3>
              {audit.length === 0 && <div className="text-gray-500">No changes yet: this is Luca&apos;s original.</div>}
              {audit.map((a, i) => (
                <details key={i} className="border-b border-gray-100 py-1">
                  <summary>{new Date(a.at).toLocaleString('en-AU', { timeZone: 'Australia/Sydney' })} · {a.by} · {a.field}</summary>
                  <div className="mt-1 whitespace-pre-wrap text-[10px] text-gray-500"><strong>Before:</strong> {a.oldValue}</div>
                  <div className="whitespace-pre-wrap text-[10px]"><strong>After:</strong> {a.newValue}</div>
                </details>
              ))}
            </section>
          </div>
          <div
            role="separator"
            aria-orientation="vertical"
            title="Drag to resize"
            onPointerDown={startDrag}
            onDoubleClick={() => { setLeftW(680); localStorage.removeItem('commsTemplatesLeftW'); }}
            className="group sticky top-4 mx-1 flex h-[calc(100vh-140px)] w-3 shrink-0 cursor-col-resize justify-center"
          >
            <div className={`h-full w-1 rounded ${dragging ? 'bg-blue-500' : 'bg-gray-200 group-hover:bg-blue-400'}`} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="mb-2 rounded border border-gray-200 bg-white p-2"><strong>Subject:</strong> {preview?.subject} <span className="ml-2 text-gray-500">(sample deal)</span></div>
            {preview && <iframe title="Preview" srcDoc={preview.html} className={`h-[calc(100vh-140px)] min-h-[600px] w-full rounded border border-gray-200 bg-white ${dragging ? 'pointer-events-none' : ''}`} />}
          </div>
        </div>
      )}
    </div>
  );
}
