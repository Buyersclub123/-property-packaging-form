// Comms emails (Luca's "Property Team Email Process"): one fixed layout per email; the team edits
// recipients, subject, wording and attachments in Admin > Exchange & Settlement Email Templates. Client-safe: no server imports.

export type CommsCode = 'I1' | 'E1.1' | 'E1.2' | 'E2.1' | 'E2.2' | 'E3.1' | 'E3.2' | 'F1' | 'F2' | 'U1';

// Merge fields an email can use. Values come from GHL (see data.ts); missing ones are gaps the sender fills.
export const MERGE_FIELDS = [
  { key: 'client_first_name', label: 'Client first name(s)' },
  { key: 'client_full_name', label: 'Client full name(s)' },
  { key: 'client_mobile', label: 'Client mobile' },
  { key: 'client_email', label: 'Client email' },
  { key: 'purchasing_entity', label: 'Purchasing entity' },
  { key: 'property_address', label: 'Property address' },
  { key: 'deal_type', label: 'Deal type' },
  { key: 'settlement_date', label: 'Settlement date' },
  { key: 'solicitor_name', label: 'Solicitor name' },
  { key: 'solicitor_first_name', label: 'Solicitor first name' },
  { key: 'solicitor_firm', label: 'Solicitor firm' },
  { key: 'broker_name', label: 'Broker name' },
  { key: 'broker_first_name', label: 'Broker first name' },
  { key: 'lender_name', label: 'Lender' },
  { key: 'builder_name', label: 'Builder' },
  { key: 'agent_name', label: 'Selling agent name' },
  { key: 'agent_phone', label: 'Selling agent phone' },
  { key: 'agent_email', label: 'Selling agent email' },
  { key: 'pm_first_name', label: 'Property manager first name' },
  { key: 'pm_agency', label: 'Property manager agency' },
  { key: 'pm_email', label: 'Property manager email' },
  { key: 'occupancy', label: 'Occupancy' },
  { key: 'current_rent', label: 'Current rent' },
  { key: 'lease_expiry', label: 'Lease expiry' },
  { key: 'ba_name', label: 'BA name' },
  { key: 'ba_mobile', label: 'BA mobile' },
] as const;
export type MergeKey = (typeof MERGE_FIELDS)[number]['key'];
export type MergeValues = Partial<Record<MergeKey, string>>;

// Recipient roles resolved per deal; anything else in a recipient list is a fixed email address.
export const RECIPIENT_ROLES = [
  { key: 'client', label: 'Client (contact + partner emails)' },
  { key: 'solicitor', label: 'Solicitor' },
  { key: 'broker', label: 'Broker' },
  { key: 'property_manager', label: 'Property manager' },
] as const;
export type RecipientRole = (typeof RECIPIENT_ROLES)[number]['key'];

export interface CommsAttachment {
  fileId: number;
  name: string;
  // Fills {{property_address}}, {{ba_name}} and {{ba_mobile}} in the PDF's top boxes for each deal.
  fillPlaceholders: boolean;
}

export interface CommsTemplate {
  code: CommsCode;
  name: string;
  dealTypes: string;
  trigger: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  // Plain text: a blank line starts a new paragraph; lines starting "1. ", "2. "... form a numbered list.
  body: string;
  notes: string;
  attachments: CommsAttachment[];
  // Document the sender attaches on the email screen for each deal (e.g. the exchanged contract). Real send needs it.
  sendAttachment?: string;
}

const P = (...parts: string[]) => parts.join('\n\n');

export const DEFAULT_TEMPLATES: Record<CommsCode, CommsTemplate> = {
  "I1": {
    code: "I1",
    name: "Solicitor introduction",
    dealTypes: "All",
    trigger: "Deal enters Deal Closed and Solicitor Company = Metri Legal or KG & Co Legal (Other: no email)",
    to: ["solicitor"],
    cc: ["client", "property@buyersclub.com.au", "contracts@buyersclub.com.au"],
    bcc: [],
    subject: "Solicitor introduction | Buyers Club",
    body: P(
      "Hi {{solicitor_first_name}},",
      "I’d like to introduce you to our client, {{client_full_name}}, who is purchasing {{property_address}}.",
      "{{client_first_name}}, {{solicitor_first_name}} from {{solicitor_firm}} will act for you on this purchase. They’ll review the contract, advise you on any terms and manage the legal side through to settlement.",
      "{{solicitor_first_name}}, please let us know once the contract has been received and reviewed.",
      "Purchaser details: purchasing entity {{purchasing_entity}} · purchaser(s) {{client_full_name}} · mobile {{client_mobile}} · email {{client_email}}",
      "Selling agent: {{agent_name}}, {{agent_phone}}, {{agent_email}}",
      "{{solicitor_first_name}}, you’re welcome to contact {{client_first_name}} directly from here. Please keep us cc’d so we can stay across progress.",
      "Kind regards,\n{{ba_name}} | Buyers Club",
    ),
    notes: "Luca’s Option A (new solicitor intro). Option B is the existing contract review email.",
    attachments: [],
  },
  'E1.1': {
    code: 'E1.1',
    name: 'Exchange email to client – Established',
    dealTypes: 'Established',
    trigger: 'Deal leaves Exchange WIP (contract exchanged) and Deal Type = Established',
    to: ['client'],
    cc: ['property@buyersclub.com.au', 'contracts@buyersclub.com.au'],
    bcc: ['shayur.s@buyersclub.com.au', 'brooke.k@buyersclub.com.au', 'amy.y@buyersclub.com.au', 'fathima.r@buyersclub.com.au'],
    subject: 'Contract exchanged – next steps | Buyers Club',
    body: [
      'Hi {{client_first_name}},',
      '{{property_address}} is now exchanged.',
      "Here's what happens next and who looks after each part:",
      [
        '1. Deposit: your solicitor, {{solicitor_name}}, will send payment instructions. Always call the owner of the trust account to confirm bank details before transferring.',
        '2. Finance: your broker, {{broker_name}}, will order the valuation and work towards formal approval.',
        "3. Pest & building inspection: our team will book this. We'll review the report with you before the clause is satisfied.",
        "4. Insurance & property management: our team will arrange a building and landlord insurance quote, and we'll introduce your property manager once finance is formally approved.",
        '5. Settlement: your solicitor will confirm the key dates and tell you when signatures or funds are needed.',
      ].join('\n'),
      'The attached checklist sets out what you need to do and what to expect between now and settlement.',
      "We'll keep you updated at each stage. If you have any questions, reply to this email or feel free to call me on {{ba_mobile}}.",
      'Kind regards,\n{{ba_name}} | Buyers Club',
    ].join('\n\n'),
    notes:
      "From Luca's doc: Shayur books the P&B and starts the insurance quote. Brooke and Amy invoice the exchange stage. Fathima tracks finance.",
    attachments: [],
  },
  "E1.2": {
    code: "E1.2",
    name: "Exchanged contract to solicitor – Established",
    dealTypes: "Established",
    trigger: "Exchanged contract added to the client file (Exchanged Contract Received tick box, to be created)",
    to: ["solicitor"],
    cc: ["broker", "fathima.r@buyersclub.com.au", "property@buyersclub.com.au", "contracts@buyersclub.com.au"],
    bcc: [],
    subject: "Contract of sale | Buyers Club",
    body: P(
      "Hi {{solicitor_first_name}},",
      "Please find attached the exchanged contract of sale for {{property_address}}, for your file in case you haven’t received it yet. Could you please send through the key dates (deposit, finance, pest & building and settlement) so we can update our records?",
      "{{broker_first_name}}, you’re copied in so you have the contract for the finance file. Please let us know straight away if an extension may be needed.",
      "Thanks,\n{{ba_name}} | Buyers Club",
    ),
    notes: "",
    attachments: [],
    sendAttachment: "Exchanged contract of sale",
  },
  "E2.1": {
    code: "E2.1",
    name: "Land exchange email to client – House & Land",
    dealTypes: "New split (House & Land)",
    trigger: "Deal leaves Exchange WIP (contract exchanged) and Deal Type = House & Land",
    to: ["client"],
    cc: ["property@buyersclub.com.au", "contracts@buyersclub.com.au"],
    bcc: ["brooke.k@buyersclub.com.au", "amy.y@buyersclub.com.au", "fathima.r@buyersclub.com.au", "kata.m@buyersclub.com.au", "julie.l@buyersclub.com.au"],
    subject: "Land contract exchanged – next steps | Buyers Club",
    body: P(
      "Hi {{client_first_name}},",
      "Your land contract for {{property_address}} is now exchanged.",
      "Here’s what happens next:",
      "1. Deposit: your solicitor, {{solicitor_name}}, will send payment instructions. Always call your solicitor to confirm bank details before transferring.\n2. Build contract: {{builder_name}} will prepare your build contract for signing. We’ll walk you through it before you sign.\n3. Finance: your broker, {{broker_name}}, will use both contracts to work towards formal approval.\n4. Land settlement: on registration. Your solicitor manages this and will confirm the dates.\n5. Construction: once finance is approved and the land settles, the builder starts. We’ll update you at each build stage.",
      "The attached checklist sets out what you need to do and what to expect from here.",
      "If you have any questions, reply to this email or feel free to call me on {{ba_mobile}}.",
      "Kind regards,\n{{ba_name}} | Buyers Club",
    ),
    notes: "From Luca’s doc: Brooke and Amy invoice the land exchange stage. Fathima tracks finance. Kata tracks the deal through construction and sets the status to Pre BA.",
    attachments: [],
  },
  "E2.2": {
    code: "E2.2",
    name: "Land contract to solicitor – House & Land",
    dealTypes: "New split (House & Land)",
    trigger: "Exchanged land contract added to the client file (Land Contract Received tick box, to be created)",
    to: ["solicitor"],
    cc: ["broker", "fathima.r@buyersclub.com.au", "property@buyersclub.com.au", "contracts@buyersclub.com.au"],
    bcc: [],
    subject: "Land contract of sale | Buyers Club",
    body: P(
      "Hi {{solicitor_first_name}},",
      "Please find attached the exchanged land contract for {{property_address}}, for your file in case you haven’t received it yet. Could you please send through the key dates (deposit, finance and settlement) and the expected registration date so we can update our records?",
      "{{broker_first_name}}, you’re copied in so you have the land contract for the finance file. The build contract will follow once signed. Please hold the valuation until you have both contracts if the lender requires it.",
      "Thanks,\n{{ba_name}} | Buyers Club",
    ),
    notes: "",
    attachments: [],
    sendAttachment: "Exchanged land contract",
  },
  "E3.1": {
    code: "E3.1",
    name: "Build contract email to client – House & Land",
    dealTypes: "New split (House & Land)",
    trigger: "Build Contract Received ticked (tick box to be created)",
    to: ["client"],
    cc: ["property@buyersclub.com.au", "contracts@buyersclub.com.au"],
    bcc: ["brooke.k@buyersclub.com.au", "amy.y@buyersclub.com.au", "fathima.r@buyersclub.com.au"],
    subject: "Build contract exchanged – next steps | Buyers Club",
    body: P(
      "Hi {{client_first_name}},",
      "Your build contract with {{builder_name}} for {{property_address}} is now exchanged.",
      "Here’s what happens next:",
      "1. Finance: your broker, {{broker_name}}, now has both contracts and will work towards formal approval.\n2. Build deposit: {{builder_name}} will invoice this once finance is approved.\n3. Construction: the build starts after land settlement. Progress claims go through your broker, and we’ll update you at each stage.\n4. Practical completion: our team arranges the practical completion inspection (PCI) once the build is finished.",
      "If you have any questions, reply to this email or feel free to call me on {{ba_mobile}}.",
      "Kind regards,\n{{ba_name}} | Buyers Club",
    ),
    notes: "From Luca’s doc: Brooke and Amy invoice the build contract stage. Fathima tracks finance. contracts@ is cc’d so Leanne Brown can use the build contract for the PM agreement.",
    attachments: [],
  },
  "E3.2": {
    code: "E3.2",
    name: "Build contract to solicitor – House & Land",
    dealTypes: "New split (House & Land)",
    trigger: "Build Contract Received ticked (tick box to be created)",
    to: ["solicitor"],
    cc: ["broker", "fathima.r@buyersclub.com.au", "property@buyersclub.com.au", "contracts@buyersclub.com.au"],
    bcc: [],
    subject: "Build contract | Buyers Club",
    body: P(
      "Hi {{solicitor_first_name}},",
      "FYI, please find attached the signed build contract with {{builder_name}} for {{property_address}}, for your file.",
      "{{broker_first_name}}, you’re copied in so you now have both contracts. Please proceed with the valuation and formal approval.",
      "Thanks,\n{{ba_name}} | Buyers Club",
    ),
    notes: "",
    attachments: [],
    sendAttachment: "Signed build contract",
  },
  "F1": {
    code: "F1",
    name: "Formal approval FYI to internal team",
    dealTypes: "All",
    trigger: "Finance Status = Formally approved",
    to: ["shayur.s@buyersclub.com.au", "brooke.k@buyersclub.com.au", "amy.y@buyersclub.com.au"],
    cc: ["julie.l@buyersclub.com.au", "fathima.r@buyersclub.com.au", "property@buyersclub.com.au", "contracts@buyersclub.com.au"],
    bcc: [],
    subject: "Formal approval received | Buyers Club",
    body: P(
      "Hi team,",
      "FYI, finance is now formally approved for {{client_full_name}} on {{property_address}}.",
      "Client: {{client_full_name}}, {{client_mobile}}, {{client_email}} · Purchasing entity: {{purchasing_entity}} · Deal type: {{deal_type}} · Lender: {{lender_name}} · Settlement: {{settlement_date}}",
      "Thanks,\n{{ba_name}} | Buyers Club",
    ),
    notes: "",
    attachments: [],
  },
  "F2": {
    code: "F2",
    name: "Property manager introduction",
    dealTypes: "All",
    trigger: "Finance Status = Formally approved",
    to: ["property_manager"],
    cc: ["client", "property@buyersclub.com.au", "contracts@buyersclub.com.au"],
    bcc: [],
    subject: "Property manager introduction | Buyers Club",
    body: P(
      "Hi {{pm_first_name}},",
      "I’d like to introduce you to our client, {{client_full_name}}, whose finance is now formally approved for {{property_address}}. Settlement is due {{settlement_date}}.",
      "{{client_first_name}}, {{pm_first_name}} from {{pm_agency}} will manage your property. They’ll send you the management agreement, complete the pre-settlement inspection and look after the tenancy and rent from settlement.",
      "Property: {{property_address}} ({{deal_type}}) · Occupancy: {{occupancy}} · Current rent / lease expiry: {{current_rent}} / {{lease_expiry}}",
      "Client: {{client_full_name}}, {{client_mobile}}, {{client_email}} · Purchasing entity: {{purchasing_entity}}",
      "{{pm_first_name}}, please send the management agreement to {{client_first_name}}. For House & Land, the build contract is with contracts@ if you need it for the agreement.",
      "Thanks,\n{{ba_name}} | Buyers Club",
    ),
    notes: "",
    attachments: [],
  },
  "U1": {
    code: "U1",
    name: "Pre-settlement inspection request – Established",
    dealTypes: "Established",
    trigger: "Deal enters Unconditional and Deal Type = Established",
    to: ["property_manager"],
    cc: ["property@buyersclub.com.au", "contracts@buyersclub.com.au"],
    bcc: [],
    subject: "Pre-settlement inspection | Buyers Club",
    body: P(
      "Hi {{pm_first_name}},",
      "{{property_address}} is now unconditional, with settlement due {{settlement_date}}.",
      "Could you please book the pre-settlement inspection and send us the report once it’s done, so we can raise anything with the vendor before settlement?",
      "Property: {{property_address}} · Occupancy: {{occupancy}} · Selling agent (for access): {{agent_name}}, {{agent_phone}}",
      "Thanks,\n{{ba_name}} | Buyers Club",
    ),
    notes: "",
    attachments: [],
  },
};

export const COMMS_CODES = Object.keys(DEFAULT_TEMPLATES) as CommsCode[];

const TOKEN = /\{\{\s*([a-z_]+)\s*\}\}/g;

export function usedFields(t: Pick<CommsTemplate, 'subject' | 'body'>): MergeKey[] {
  const keys = new Set<string>();
  for (const s of [t.subject, t.body]) for (const m of s.matchAll(TOKEN)) keys.add(m[1]);
  return MERGE_FIELDS.map((f) => f.key).filter((k) => keys.has(k));
}

export const gapText = (key: string) => `[${MERGE_FIELDS.find((f) => f.key === key)?.label || key}]`;

export function mergeText(s: string, values: MergeValues): string {
  return s.replace(TOKEN, (_, k: string) => values[k as MergeKey]?.trim() || gapText(k));
}

export type BodyBlock = { kind: 'p'; text: string } | { kind: 'ol'; items: string[] };

export function bodyBlocks(body: string): BodyBlock[] {
  return body
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean)
    .map((b): BodyBlock => {
      const lines = b.split('\n').map((l) => l.trim());
      return lines.every((l) => /^\d+\.\s/.test(l))
        ? { kind: 'ol', items: lines.map((l) => l.replace(/^\d+\.\s+/, '')) }
        : { kind: 'p', text: b };
    });
}

export const isEmail = (s: string) => /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/.test(s.trim());
export const splitEmails = (s: string) => s.split(/[;,\s]+/).map((e) => e.trim()).filter(isEmail);

