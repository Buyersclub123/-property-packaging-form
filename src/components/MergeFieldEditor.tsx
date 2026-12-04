'use client';

// Subject/Body editor for comms templates: merge fields show as grey tags with a field dropdown instead of {{code}}.
// It stores the same text as before ({{key}}, blank line = new paragraph), so rendering, gaps and sends are unchanged.
import React, { useEffect, useRef, useState } from 'react';

type Field = { key: string; label: string };
const CHIP = 'mx-0.5 inline-block cursor-pointer select-none rounded bg-gray-200 px-1 text-gray-800 hover:bg-blue-100';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const chipHtml = (key: string, label: string) => `<span data-key="${esc(key)}" contenteditable="false" class="${CHIP}">${esc(label)} ▾</span>`;

function serialize(root: HTMLElement): string {
  let out = '';
  const walk = (n: Node) => {
    n.childNodes.forEach((c, i) => {
      if (c.nodeType === Node.TEXT_NODE) out += (c.nodeValue || '').replace(/\u200b/g, '');
      else if (c instanceof HTMLElement) {
        if (c.dataset.key !== undefined) { if (c.dataset.key) out += `{{${c.dataset.key}}}`; }
        else if (c.tagName === 'BR') { if (!(n === root && i === n.childNodes.length - 1)) out += '\n'; }
        else if (c.tagName === 'DIV' || c.tagName === 'P') { if (out && !out.endsWith('\n')) out += '\n'; walk(c); }
        else walk(c);
      }
    });
  };
  walk(root);
  return out;
}

export function MergeFieldEditor({ value, onChange, fields, multiline = false, className = '' }: {
  value: string; onChange: (v: string) => void; fields: readonly Field[]; multiline?: boolean; className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);
  const saved = useRef<Range | null>(null);
  const [menu, setMenu] = useState<{ chip: HTMLElement; top: number; left: number } | null>(null);
  const [filter, setFilter] = useState('');
  const labelOf = (k: string) => fields.find((f) => f.key === k)?.label || k;
  const toHtml = (text: string) =>
    text.split(/(\{\{\s*[a-z_]+\s*\}\})/g).map((p) => {
      const m = p.match(/^\{\{\s*([a-z_]+)\s*\}\}$/);
      return m ? chipHtml(m[1], labelOf(m[1])) : esc(p);
    }).join('');

  useEffect(() => {
    const el = ref.current;
    if (!el || value === last.current) return;
    el.innerHTML = toHtml(value) + (multiline ? '<br>' : '');
    last.current = value;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-render the DOM when the stored text changes from outside
  }, [value]);

  const emit = () => {
    const el = ref.current;
    if (!el) return;
    if (multiline && el.lastChild?.nodeName !== 'BR') el.appendChild(document.createElement('br'));
    const v = serialize(el);
    last.current = v;
    onChange(v);
  };

  const save = () => {
    const sel = window.getSelection();
    if (sel?.rangeCount && ref.current?.contains(sel.getRangeAt(0).commonAncestorContainer)) saved.current = sel.getRangeAt(0).cloneRange();
  };

  const caret = (): Range => {
    const el = ref.current!;
    const sel = window.getSelection();
    if (sel?.rangeCount && el.contains(sel.getRangeAt(0).commonAncestorContainer)) return sel.getRangeAt(0);
    if (saved.current && el.contains(saved.current.commonAncestorContainer)) return saved.current;
    const r = document.createRange();
    r.selectNodeContents(el);
    if (multiline && el.lastChild?.nodeName === 'BR') r.setEndBefore(el.lastChild);
    r.collapse(false);
    return r;
  };

  const place = (node: Node) => {
    const r = caret();
    const lastNode = node instanceof DocumentFragment ? node.lastChild : node;
    r.deleteContents();
    r.insertNode(node);
    if (lastNode) { r.setStartAfter(lastNode); r.collapse(true); }
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(r);
    saved.current = r.cloneRange();
  };

  const open = (chip: HTMLElement) => {
    const a = chip.getBoundingClientRect();
    const w = wrap.current!.getBoundingClientRect();
    setFilter('');
    setMenu({ chip, top: a.bottom - w.top + 2, left: Math.max(0, Math.min(a.left - w.left, w.width - 260)) });
  };

  const insertField = () => {
    const chip = document.createRange().createContextualFragment(chipHtml('', 'Choose field')).firstChild as HTMLElement;
    place(chip);
    open(chip);
  };

  const pick = (key: string) => {
    if (!menu) return;
    menu.chip.dataset.key = key;
    menu.chip.textContent = `${labelOf(key)} ▾`;
    setMenu(null);
    emit();
  };

  const close = (remove = false) => {
    if (!menu) return;
    if (remove || !menu.chip.dataset.key) menu.chip.remove();
    setMenu(null);
    emit();
  };

  useEffect(() => {
    if (!menu) return;
    const down = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node)) close(); };
    document.addEventListener('mousedown', down);
    return () => document.removeEventListener('mousedown', down);
  });

  const shown = fields.filter((f) => f.label.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <div ref={wrap} className="relative">
      <div className="mb-1 flex justify-end">
        <button type="button" className="rounded border border-gray-300 bg-white px-2 py-0.5 text-[11px] hover:bg-gray-50"
          onMouseDown={(e) => e.preventDefault()} onClick={insertField}>+ Insert field</button>
      </div>
      <div
        ref={ref}
        role="textbox"
        aria-multiline={multiline}
        contentEditable
        suppressContentEditableWarning
        className={`${className} whitespace-pre-wrap break-words`}
        onInput={emit}
        onKeyUp={save}
        onMouseUp={save}
        onBlur={save}
        onClick={(e) => {
          const c = (e.target as HTMLElement).closest('[data-key]') as HTMLElement | null;
          if (c && ref.current?.contains(c)) open(c);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (multiline) { place(document.createTextNode('\n')); emit(); }
        }}
        onPaste={(e) => {
          e.preventDefault();
          let t = e.clipboardData.getData('text/plain');
          if (!multiline) t = t.replace(/\s*\n\s*/g, ' ');
          const tpl = document.createElement('template');
          tpl.innerHTML = toHtml(t);
          place(tpl.content);
          emit();
        }}
      />
      {menu && (
        <div ref={pop} className="absolute z-20 w-64 rounded border border-gray-300 bg-white shadow-lg" style={{ top: menu.top, left: menu.left }}>
          <input
            autoFocus
            className="w-full border-b border-gray-200 px-2 py-1 text-xs outline-none"
            placeholder="Search fields"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') close();
              if (e.key === 'Enter') { e.preventDefault(); if (shown[0]) pick(shown[0].key); }
            }}
          />
          <div className="max-h-60 overflow-auto">
            {shown.map((f) => (
              <button type="button" key={f.key} className="block w-full px-2 py-1 text-left text-xs hover:bg-blue-50" onClick={() => pick(f.key)}>{f.label}</button>
            ))}
            {shown.length === 0 && <div className="px-2 py-1 text-xs text-gray-500">No matching field</div>}
          </div>
          {menu.chip.dataset.key && (
            <button type="button" className="block w-full border-t border-gray-200 px-2 py-1 text-left text-xs text-red-600 hover:bg-red-50" onClick={() => close(true)}>Remove field</button>
          )}
        </div>
      )}
    </div>
  );
}
