/**
 * Which claim an email belongs to, and what kind of update it is. Pure functions
 * (no network), so they can be tested on their own.
 *
 * A claim is matched by something written in the subject or body that identifies
 * that one claim: the claim/job number, the vehicle reg (ours or the third party's),
 * or a claim reference (insurer, third party insurer, referrer or client). A known
 * sender on its own never files an email: one repairer or insurer has many claims.
 * Replies follow the claim their thread was already filed to.
 */

const FREE_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.co.uk', 'outlook.com', 'outlook.co.uk', 'live.com',
  'live.co.uk', 'icloud.com', 'me.com', 'yahoo.com', 'yahoo.co.uk', 'aol.com', 'btinternet.com', 'sky.com',
  'msn.com', 'mail.com', 'ymail.com', 'talktalk.net', 'virginmedia.com', 'protonmail.com',
]);
const OWN_DOMAINS = new Set(['rcmautomotive.co.uk', 'rcmltd.co.uk']);
const WEAK_REFS = /^(tbc|tba|n\/?a|none|unknown|pending|awaiting|-+|0+)$/i;

const norm = (s: unknown) => String(s ?? '').trim();
const lower = (s: unknown) => norm(s).toLowerCase();
const domainOf = (email: string) => lower(email).split('@')[1] || '';
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function isClosedClaim(c: any): boolean {
  if (c.archived) return true;
  const outcome = c.outcome || '';
  if (outcome === 'Cancelled') return true;
  return c.secondary_status === 'File Complete' || c.journey_status === 'Claim Complete';
}

/** A reg as a pattern that also finds it written with spaces: MJ16KYE → M J 1 6 K Y E with optional spaces. */
function regPattern(reg: string): RegExp | null {
  const r = norm(reg).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (r.length < 5) return null;
  return new RegExp(`(?<![A-Z0-9])${r.split('').map(escapeRe).join('\\s?')}(?![A-Z0-9])`, 'i');
}

function refPattern(ref: string): RegExp | null {
  const r = norm(ref);
  if (r.length < 5 || WEAK_REFS.test(r)) return null;
  if (/^\d+$/.test(r) && r.length < 6) return null; // short plain numbers are too likely to appear by chance
  return new RegExp(`(?<![A-Za-z0-9])${escapeRe(r)}(?![A-Za-z0-9])`, 'i');
}

export type MatchIndex = { claim: any; tests: { re: RegExp; why: string }[] }[];

/** Builds the patterns for every claim once per run. */
export function buildMatchIndex(claims: any[]): MatchIndex {
  return claims.map((c) => {
    const tests: { re: RegExp; why: string }[] = [];
    const job = norm(c.job_number).toUpperCase();
    const num = job.match(/(\d{2,})$/)?.[1];
    if (num) tests.push({ re: new RegExp(`\\bCLM[-\\s]?0*${Number(num)}\\b`, 'i'), why: `claim number ${job}` });
    for (const [field, label] of [['reg', 'reg'], ['tp_reg', 'third party reg']]) {
      const re = regPattern(c[field]);
      if (re) tests.push({ re, why: `${label} ${norm(c[field]).toUpperCase()}` });
    }
    for (const [field, label] of [['claim_ref', 'insurer claim no.'], ['tp_claim_ref', 'third party claim no.'], ['referrer_ref', 'referrer ref'], ['client_ref', 'client ref']]) {
      const re = refPattern(c[field]);
      if (re) tests.push({ re, why: `${label} ${norm(c[field])}` });
    }
    return { claim: c, tests };
  });
}

export type MatchResult =
  | { kind: 'match'; claim: any; reason: string }
  | { kind: 'ambiguous'; candidates: any[]; reason: string }
  | { kind: 'none'; reason: string };

/**
 * subject/body: the email's text. threadClaimId: the claim this email's thread was
 * filed to before, if any.
 */
export function matchEmail(index: MatchIndex, subject: string, body: string, threadClaimId?: string | null): MatchResult {
  const hits = new Map<string, { claim: any; whys: string[]; inSubject: boolean }>();
  for (const { claim, tests } of index) {
    for (const t of tests) {
      const inSubject = t.re.test(subject);
      if (inSubject || t.re.test(body)) {
        const h = hits.get(claim.id) || { claim, whys: [], inSubject: false };
        h.whys.push(`${t.why} in the ${inSubject ? 'subject' : 'email'}`);
        h.inSubject = h.inSubject || inSubject;
        hits.set(claim.id, h);
      }
    }
  }
  let found = [...hits.values()];
  // Several claims: a hit in the subject beats one only in the body (a body can quote
  // old emails); then open claims beat closed ones (the same car can have an old claim).
  if (found.length > 1 && found.some((h) => h.inSubject)) found = found.filter((h) => h.inSubject);
  if (found.length > 1) {
    const open = found.filter((h) => !isClosedClaim(h.claim));
    if (open.length) found = open;
  }
  if (found.length > 1 && threadClaimId && found.some((h) => h.claim.id === threadClaimId)) {
    found = found.filter((h) => h.claim.id === threadClaimId);
  }
  if (found.length === 1) return { kind: 'match', claim: found[0].claim, reason: found[0].whys.slice(0, 2).join('; ') };
  if (found.length > 1) {
    return { kind: 'ambiguous', candidates: found.map((h) => h.claim), reason: `Mentions ${found.length} claims: ${found.map((h) => h.claim.job_number).join(', ')}` };
  }
  if (threadClaimId) {
    const t = index.find((x) => x.claim.id === threadClaimId);
    if (t) return { kind: 'match', claim: t.claim, reason: 'reply in an email thread already filed to this claim' };
  }
  return { kind: 'none', reason: 'No claim number, reg or claim reference found' };
}

export type Directory = {
  bodyshops: any[]; insurers: any[]; referrers: any[]; creditRepair: any[]; witnesses: any[];
};

/** The update type for an email from this sender, about this claim. */
export function updateTypeFor(from: string, claim: any, dir: Directory): { type: string; party: string } {
  const em = lower(from);
  const dom = domainOf(em);
  const sameDomain = (other: string) => !!other && !FREE_DOMAINS.has(dom) && domainOf(other) === dom;
  const matches = (list: string[]) => list.filter(Boolean).some((x) => lower(x) === em || sameDomain(x));

  if (OWN_DOMAINS.has(dom)) return { type: 'General Update', party: '' };

  const claimClient = [claim.client_email, claim.driver_email, claim.driver_contact_email];
  if (claimClient.filter(Boolean).some((x) => lower(x) === em)) return { type: 'Client Communication', party: claim.client_name || '' };

  const witness = dir.witnesses.find((w) => w.claim_id === claim.id && lower(w.witness_email) === em);
  if (witness) return { type: 'Witness Communication', party: witness.witness_name || '' };

  const bs = dir.bodyshops.find((b) => matches([b.email, b.bs_manager_email, b.referral_email, b.accounts_email]));
  if (bs || matches([claim.bodyshop_email])) return { type: 'Bodyshop Communication', party: bs?.name || claim.bodyshop || '' };

  const ins = dir.insurers.find((i) => matches([i.email, ...(i.useful_contacts || []).map((u: any) => u.email)]));
  if (ins) return { type: 'Insurer Communication', party: norm(ins.name) };

  const ref = dir.referrers.find((r) => matches([r.contact_email, ...(r.contacts || []).map((c: any) => c.email)]));
  if (ref || matches([claim.referrer_email])) return { type: 'Referrer Communication', party: ref?.name || claim.referrer || '' };

  const cr = dir.creditRepair.find((c) => matches([c.email, ...(c.contacts || []).map((x: any) => x.email)]));
  if (cr || matches([claim.credit_repair_company_email])) return { type: 'Credit Repair Communication', party: cr?.name || claim.credit_repair_company_name || '' };

  // A business address on the claim's own client domain (a colleague of the driver, a fleet manager).
  if (claimClient.filter(Boolean).some((x) => sameDomain(x))) return { type: 'Client Communication', party: claim.client_name || '' };

  return { type: 'Other', party: '' };
}

/** Email text tidied for the claim's update: no long runs of blank lines, signatures' noise trimmed, capped. */
export function tidyBody(text: string, max = 6000): string {
  const t = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return t.length > max ? `${t.slice(0, max)}…\n[email shortened]` : t;
}

// ── Invoices and documents ──

const INVOICE_RE = /\b(inv(oice)?s?|credit[\s_-]?note|statement[\s_-]?of[\s_-]?account|remittance|payment[\s_-]?(pack|advice|request|schedule)s?|paymentpacks?)\b/i;

/** An email about an invoice is left in the inbox, unread, for a person to deal with. */
export function isInvoiceEmail(subject: string, attachmentNames: string[], from = ''): boolean {
  return INVOICE_RE.test(subject || '') || INVOICE_RE.test(String(from).split('@')[0].replace(/[._-]/g, ' ')) || attachmentNames.some((n) => INVOICE_RE.test(String(n).replace(/[_.-]/g, ' ')));
}

const DOC_FILE = /\.(pdf|docx?|xlsx?|tiff?)$/i;
const SUPP = /\b(supp(lementary|s)?|additional|revised)\b/i;
const AUTHORITY = /\b(authority|authorities|authori[sz]ation|authori[sz]ed|auth|approval|approved|agreed[\s_-]?costs?)\b/i;
const ESTIMATE = /\b(estimates?|est|quot(e|ation)|audatex|qapter|repair[\s_-]?costs?|costings?)\b/i;

/**
 * The checklist slot for an attachment, or null when it isn't clearly an estimate or
 * an authority. The file name is read first; the subject only helps when the email
 * carries a single document. "Supplementary" must be said for the supplementary slots,
 * and an initial slot that already has a file is never filled again: the attachment
 * then stays in Docs only, for a person to sort.
 */
export function docSlotFor(fileName: string, subject: string, onlyDocument: boolean, filled: Set<string>): string | null {
  if (!DOC_FILE.test(fileName || '')) return null;
  const name = String(fileName).replace(/[_.-]/g, ' ');
  const text = onlyDocument ? `${name} ${subject || ''}` : name;
  const kind = AUTHORITY.test(text) ? 'authority' : ESTIMATE.test(text) ? 'estimate' : null;
  if (!kind) return null;
  if (SUPP.test(text)) return `supplementary_${kind}`;
  const initial = `initial_${kind}`;
  return filled.has(initial) ? null : initial;
}

/** Checklist slots that supply a Key Date (same as the claim screen's document checklist). */
export const DOC_DATE_FIELD: Record<string, string> = {
  initial_estimate: 'estimate_completed',
  initial_authority: 'authority_received',
  supplementary_estimate: 'supplementary_estimate_completed',
  supplementary_authority: 'supplementary_authority_received',
};

export const DOC_LABEL: Record<string, string> = {
  initial_estimate: 'Initial estimate',
  initial_authority: 'Initial authority',
  supplementary_estimate: 'Supplementary estimate',
  supplementary_authority: 'Supplementary authority',
};
