// Database store for comms email templates, their stored attachments and the send log.
// Template edits are audited in eoi_audit_log (table_name 'comms_email_templates'), the same log EOI Template Admin uses.
import { getDb } from '@/lib/db';
import { DEFAULT_TEMPLATES, type CommsCode, type CommsTemplate } from './templates';

let ready: Promise<void> | null = null;
export function ensureCommsTables(): Promise<void> {
  ready ??= (async () => {
    const sql = getDb();
    await sql`CREATE TABLE IF NOT EXISTS comms_email_templates (code text PRIMARY KEY, data jsonb NOT NULL, updated_by text, updated_at timestamptz NOT NULL DEFAULT now())`;
    await sql`CREATE TABLE IF NOT EXISTS comms_email_files (id serial PRIMARY KEY, name text NOT NULL, mime text NOT NULL, data_b64 text NOT NULL, size int NOT NULL, uploaded_by text, uploaded_at timestamptz NOT NULL DEFAULT now())`;
    await sql`CREATE TABLE IF NOT EXISTS comms_email_sends (id serial PRIMARY KEY, code text NOT NULL, opportunity_id text NOT NULL, record_id text, property_address text, sent_by text NOT NULL, is_test boolean NOT NULL DEFAULT false, to_list jsonb, cc_list jsonb, bcc_list jsonb, subject text, merge_values jsonb, attachments jsonb, status text NOT NULL, error text, sent_at timestamptz NOT NULL DEFAULT now())`;
    await sql`CREATE INDEX IF NOT EXISTS idx_comms_email_sends_opp ON comms_email_sends(opportunity_id)`;
    await sql`ALTER TABLE comms_email_sends ADD COLUMN IF NOT EXISTS sent_as text`;
    await sql`CREATE TABLE IF NOT EXISTS comms_staff_mobiles (email text PRIMARY KEY, mobile text NOT NULL, updated_by text, updated_at timestamptz NOT NULL DEFAULT now())`;
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

export async function getTemplate(code: CommsCode): Promise<CommsTemplate & { updatedBy: string; updatedAt: string }> {
  await ensureCommsTables();
  const rows = await getDb()`SELECT data, updated_by, updated_at FROM comms_email_templates WHERE code = ${code}`;
  const saved = rows[0];
  return {
    ...DEFAULT_TEMPLATES[code],
    ...(saved ? (saved.data as Partial<CommsTemplate>) : {}),
    code,
    updatedBy: saved?.updated_by || '',
    updatedAt: saved ? new Date(saved.updated_at).toISOString() : '',
  };
}

const AUDITED: (keyof CommsTemplate)[] = ['to', 'cc', 'bcc', 'subject', 'body', 'notes', 'attachments'];
const asText = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));

export async function saveTemplate(code: CommsCode, next: CommsTemplate, by: string): Promise<void> {
  const current = await getTemplate(code);
  const sql = getDb();
  const data: CommsTemplate = { ...DEFAULT_TEMPLATES[code], ...next, code };
  await sql`INSERT INTO comms_email_templates (code, data, updated_by) VALUES (${code}, ${JSON.stringify(data)}::jsonb, ${by})
    ON CONFLICT (code) DO UPDATE SET data = EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = now()`;
  for (const k of AUDITED) {
    const before = asText(current[k]);
    const after = asText(data[k]);
    if (before !== after) {
      await sql`INSERT INTO eoi_audit_log (table_name, field_name, old_value, new_value, changed_by)
        VALUES ('comms_email_templates', ${`${code} ${k}`}, ${before}, ${after}, ${by})`;
    }
  }
}

export async function templateAudit(code: CommsCode) {
  await ensureCommsTables();
  const rows = await getDb()`SELECT field_name, old_value, new_value, changed_by, changed_at FROM eoi_audit_log
    WHERE table_name = 'comms_email_templates' AND field_name LIKE ${`${code} %`} ORDER BY changed_at DESC LIMIT 50`;
  return rows.map((r) => ({ field: String(r.field_name).slice(code.length + 1), oldValue: r.old_value || '', newValue: r.new_value || '', by: r.changed_by || '', at: new Date(r.changed_at).toISOString() }));
}

export async function addFile(name: string, mime: string, bytes: Buffer, by: string): Promise<number> {
  await ensureCommsTables();
  const rows = await getDb()`INSERT INTO comms_email_files (name, mime, data_b64, size, uploaded_by)
    VALUES (${name}, ${mime}, ${bytes.toString('base64')}, ${bytes.length}, ${by}) RETURNING id`;
  return Number(rows[0].id);
}

export async function getFile(id: number): Promise<{ name: string; mime: string; bytes: Buffer } | null> {
  await ensureCommsTables();
  const rows = await getDb()`SELECT name, mime, data_b64 FROM comms_email_files WHERE id = ${id}`;
  return rows[0] ? { name: rows[0].name, mime: rows[0].mime, bytes: Buffer.from(rows[0].data_b64, 'base64') } : null;
}

export interface CommsSend {
  id: number; code: string; sentBy: string; sentAs: string; isTest: boolean; to: string[]; cc: string[]; bcc: string[];
  subject: string; status: string; error: string; sentAt: string;
}

export async function logSend(s: {
  code: string; oppId: string; recordId: string; address: string; sentBy: string; sentAs: string; isTest: boolean;
  to: string[]; cc: string[]; bcc: string[]; subject: string; values: unknown; attachments: string[]; status: string; error: string;
}): Promise<void> {
  await ensureCommsTables();
  await getDb()`INSERT INTO comms_email_sends (code, opportunity_id, record_id, property_address, sent_by, sent_as, is_test, to_list, cc_list, bcc_list, subject, merge_values, attachments, status, error)
    VALUES (${s.code}, ${s.oppId}, ${s.recordId || null}, ${s.address}, ${s.sentBy}, ${s.sentAs}, ${s.isTest}, ${JSON.stringify(s.to)}::jsonb, ${JSON.stringify(s.cc)}::jsonb,
      ${JSON.stringify(s.bcc)}::jsonb, ${s.subject}, ${JSON.stringify(s.values)}::jsonb, ${JSON.stringify(s.attachments)}::jsonb, ${s.status}, ${s.error || null})`;
}

export async function listSends(oppId: string): Promise<CommsSend[]> {
  await ensureCommsTables();
  const rows = await getDb()`SELECT * FROM comms_email_sends WHERE opportunity_id = ${oppId} ORDER BY sent_at DESC LIMIT 100`;
  return rows.map((r) => ({
    id: Number(r.id), code: r.code, sentBy: r.sent_by, sentAs: r.sent_as || r.sent_by, isTest: !!r.is_test, to: r.to_list || [], cc: r.cc_list || [], bcc: r.bcc_list || [],
    subject: r.subject || '', status: r.status, error: r.error || '', sentAt: new Date(r.sent_at).toISOString(),
  }));
}

export async function staffMobiles(): Promise<Map<string, string>> {
  await ensureCommsTables();
  const rows = await getDb()`SELECT email, mobile FROM comms_staff_mobiles`;
  return new Map(rows.map((r) => [String(r.email).toLowerCase(), String(r.mobile)]));
}

export async function rememberStaffMobile(email: string, mobile: string, by: string): Promise<void> {
  await ensureCommsTables();
  await getDb()`INSERT INTO comms_staff_mobiles (email, mobile, updated_by) VALUES (${email.toLowerCase()}, ${mobile}, ${by})
    ON CONFLICT (email) DO UPDATE SET mobile = EXCLUDED.mobile, updated_by = EXCLUDED.updated_by, updated_at = now()`;
}
