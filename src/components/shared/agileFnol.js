import { isCancelledClaim } from './claimOutcome';

/**
 * Agile FNOL fees. Agile charge us a fee for every FNOL report that becomes a claim,
 * but only for the clients and referrers that report through our Agile FNOL system
 * (ticked on the client record, or on the referrer: uses_agile_fnol). One standard fee
 * applies unless that client or referrer has its own (agile_fnol_fee). Each month
 * Agile send a detailed report, grouped by client or referrer; it is dropped in on
 * the Agile FNOL page and checked line by line against our claims.
 */

export const FEE_CONFIG_KEY = 'agile_fnol_fee';

export const readAgileFee = (configs = []) => {
  const v = Number(configs.find((c) => c.config_key === FEE_CONFIG_KEY)?.config_value);
  return Number.isFinite(v) && v > 0 ? v : null;
};

const clean = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const normReg = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const ownFee = (r) => (Number(r?.agile_fnol_fee) > 0 ? Number(r.agile_fnol_fee) : null);

/**
 * Who is on Agile FNOL: ticked clients and ticked referrers, by id and by name,
 * each with its own fee where it has one.
 */
export function agileIndex({ clients = [], referrers = [], fee = null } = {}) {
  const tc = clients.filter((c) => c.uses_agile_fnol === true);
  const tr = referrers.filter((r) => r.uses_agile_fnol === true);
  const map = (list) => ({
    ids: new Map(list.map((r) => [r.id, r])),
    names: new Map(list.map((r) => [clean(r.name), r]).filter(([k]) => k)),
  });
  return { fee, clients: tc, referrers: tr, c: map(tc), r: map(tr) };
}

/** The ticked referrer or client a claim comes through, referrer first. */
export function agileParty(claim, index) {
  if (!claim || !index) return null;
  const ref = index.r.ids.get(claim.referrer_id) || (claim.referrer ? index.r.names.get(clean(claim.referrer)) : null);
  if (ref) return { kind: 'referrer', record: ref };
  const cl = index.c.ids.get(claim.client_id) || (claim.client_name ? index.c.names.get(clean(claim.client_name)) : null);
  if (cl) return { kind: 'client', record: cl };
  return null;
}

export const isAgileClaim = (claim, index) => !!agileParty(claim, index);

/** The fee Agile should charge for this claim: its referrer's or client's own, else the standard. */
export const feeFor = (claim, index) => ownFee(agileParty(claim, index)?.record) ?? index?.fee ?? null;

/** A claim we expect Agile to charge for: through a ticked client or referrer, not cancelled, not a draft. */
export const isChargeable = (claim, index) => isAgileClaim(claim, index) && !claim.draft && !isCancelledClaim(claim);

/** The month a claim falls in: the day it was received (else created). */
export const claimMonth = (claim) => String(claim?.date_received || claim?.created_date || '').slice(0, 7);

export const monthLabel = (key) => {
  if (!key) return '';
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
};

export const recentMonths = (n = 12) => {
  const now = new Date();
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
};

/** Chargeable claims grouped by month. */
export function expectedByMonth(claims, index) {
  const out = {};
  for (const c of claims) {
    if (!isChargeable(c, index)) continue;
    const m = claimMonth(c);
    if (m) (out[m] = out[m] || []).push(c);
  }
  return out;
}

export const ROW_STATUS = {
  ok: { label: 'Matched', tone: 'success' },
  not_charged: { label: 'Not charged (£0)', tone: 'muted' },
  cancelled: { label: 'Claim cancelled', tone: 'danger' },
  not_agile: { label: 'Not ticked for Agile', tone: 'warning' },
  not_found: { label: 'No matching claim', tone: 'danger' },
  duplicate: { label: 'Charged twice', tone: 'danger' },
  charged_before: { label: 'Charged in an earlier report', tone: 'danger' },
  fee: { label: 'Different fee', tone: 'warning' },
};
export const isIssue = (status) => !['ok', 'not_charged'].includes(status);

/**
 * Check each line of an Agile report against our claims. A line matches by
 * registration first, then by any reference. `chargedElsewhere` maps claim id to the
 * month of another report that already charged it. Returns the lines with a status,
 * plus the chargeable claims of the month that no report has charged.
 */
export function reconcile({ rows = [], claims = [], index, month, chargedElsewhere = new Map() }) {
  const byReg = new Map();
  const byRef = new Map();
  for (const c of claims) {
    if (c.draft) continue;
    const reg = normReg(c.reg);
    if (reg) (byReg.get(reg) || byReg.set(reg, []).get(reg)).push(c);
    for (const ref of [c.claim_ref, c.job_number, c.client_ref, c.referrer_ref]) {
      const r = clean(ref);
      if (r && r.length >= 4) byRef.set(r, c);
    }
  }
  // Several claims on one reg: prefer an Agile claim, then the nearest to the report's month.
  const pick = (list) => [...list].sort((a, b) =>
    (isAgileClaim(b, index) - isAgileClaim(a, index))
    || (Math.abs(monthDiff(claimMonth(a), month)) - Math.abs(monthDiff(claimMonth(b), month))))[0];

  const seen = new Set();
  const lines = rows.map((row) => {
    const amount = Number(row.amount) || 0;
    const regList = byReg.get(normReg(row.reg)) || [];
    const claim = regList.length ? pick(regList) : byRef.get(clean(row.reference)) || null;
    let status = 'ok';
    if (amount <= 0) status = 'not_charged';
    else if (!claim) status = 'not_found';
    else if (seen.has(claim.id)) status = 'duplicate';
    else if (chargedElsewhere.has(claim.id)) status = 'charged_before';
    else if (isCancelledClaim(claim)) status = 'cancelled';
    else if (!isAgileClaim(claim, index)) status = 'not_agile';
    else {
      const due = feeFor(claim, index);
      if (due && Math.abs(amount - due) > 0.01) status = 'fee';
    }
    if (claim && amount > 0) seen.add(claim.id);
    return {
      ...row,
      amount,
      claim_id: claim?.id || '',
      job_number: claim?.job_number || '',
      claim_client: claim?.client_name || '',
      expected_fee: claim ? feeFor(claim, index) : null,
      charged_before_month: claim ? chargedElsewhere.get(claim.id) || '' : '',
      status,
    };
  });

  const expected = claims.filter((c) => isChargeable(c, index) && claimMonth(c) === month);
  const missing = expected.filter((c) => !seen.has(c.id) && !chargedElsewhere.has(c.id));
  const charged = lines.filter((l) => l.amount > 0);
  const reportTotal = Math.round(charged.reduce((s, l) => s + l.amount, 0) * 100) / 100;
  const issues = lines.filter((l) => isIssue(l.status)).length;
  return { lines, charged, missing, expected, reportTotal, issues };
}

const monthDiff = (a, b) => {
  if (!a || !b) return 99;
  const [ya, ma] = a.split('-').map(Number); const [yb, mb] = b.split('-').map(Number);
  return (ya - yb) * 12 + (ma - mb);
};

/** Claim id → the month of the report that charged it (amount > 0), across saved reports. */
export function chargedIndex(statements = [], exceptMonth = '') {
  const out = new Map();
  for (const s of statements) {
    if (!s.month || s.month === exceptMonth) continue;
    for (const r of s.rows || []) if (r.claim_id && Number(r.amount) > 0 && !out.has(r.claim_id)) out.set(r.claim_id, s.month);
  }
  return out;
}

/**
 * Agile's monthly report as a grid of cells (first sheet, row by row). Its layout:
 * a row holding just the client or referrer name, a header row ("Sl No.", "Claim
 * Number", "Reported Date", "Driver Name", "Vehicle No", "Created By", "Status",
 * "Document Completion", "Cost"), the lines, then a sub-total row. Returns [] if the
 * layout isn't recognised, so the caller can fall back to reading it another way.
 */
export function parseAgileGrid(grid = []) {
  const lines = [];
  let group = '';
  let cols = null;
  const text = (v) => (v === null || v === undefined ? '' : String(v).trim());
  for (let i = 0; i < grid.length; i += 1) {
    const row = (grid[i] || []).map(text);
    const filled = row.filter(Boolean);
    const lower = row.map((v) => v.toLowerCase());
    const at = (name) => lower.findIndex((v) => v.startsWith(name));
    if (at('sl no') >= 0 && at('vehicle') >= 0) {
      cols = { no: at('sl no'), ref: at('claim number'), date: at('reported'), driver: at('driver'), reg: at('vehicle'), by: at('created by'), status: at('status'), done: at('document'), cost: at('cost') };
      continue;
    }
    if (filled.length === 1 && !/^\d/.test(filled[0]) && !/none reported|no drivers/i.test(filled[0])) {
      const next = (grid[i + 1] || []).map(text).map((v) => v.toLowerCase());
      if (next.some((v) => v.startsWith('sl no'))) { group = filled[0]; cols = null; continue; }
    }
    if (!cols) continue;
    const n = row[cols.no];
    if (!/^\d+$/.test(n)) continue;
    const d = row[cols.date] || '';
    const m = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    lines.push({
      group,
      reference: row[cols.ref] || '',
      date: m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : d.slice(0, 10),
      driver: cols.driver >= 0 ? row[cols.driver] : '',
      reg: row[cols.reg] || '',
      agile_status: cols.status >= 0 ? row[cols.status] : '',
      completion: cols.done >= 0 ? row[cols.done] : '',
      amount: Number(String(row[cols.cost] || '0').replace(/[^0-9.-]/g, '')) || 0,
    });
  }
  return lines;
}

/** Reading any other layout (or a PDF) with AI. */
export const REPORT_SCHEMA = {
  type: 'object',
  properties: {
    readable: { type: 'boolean', description: 'false if this is not an Agile FNOL claims report or cannot be read' },
    month: { type: 'string', description: 'The month the report covers as YYYY-MM, if shown' },
    rows: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          group: { type: 'string', description: 'The client or company heading the line sits under' },
          reference: { type: 'string', description: 'Claim number on the line' },
          date: { type: 'string', description: 'Reported date, YYYY-MM-DD' },
          driver: { type: 'string' },
          reg: { type: 'string', description: 'Vehicle registration' },
          agile_status: { type: 'string', description: 'Status shown, e.g. Fully Submitted' },
          amount: { type: 'number', description: 'Cost charged for the line ex VAT; 0 if nothing charged' },
        },
      },
    },
  },
};
export const REPORT_PROMPT = `This is Agile's monthly claims report: lines grouped under each client or company, each with a claim number, reported date, driver, vehicle registration, status and the cost charged (0 when not charged).
Return every line, including the ones costing 0. Do not invent anything. If it isn't this kind of report, set readable to false.`;

/** Reading Agile's invoice. */
export const INVOICE_SCHEMA = {
  type: 'object',
  properties: {
    readable: { type: 'boolean' },
    invoice_number: { type: 'string' },
    issue_date: { type: 'string', description: 'YYYY-MM-DD' },
    due_date: { type: 'string', description: 'YYYY-MM-DD' },
    subtotal: { type: 'number', description: 'Total before VAT' },
    vat: { type: 'number' },
    total: { type: 'number', description: 'Total including VAT / amount due' },
    month: { type: 'string', description: 'Month the invoice is for, YYYY-MM, from the description if shown' },
  },
};
export const INVOICE_PROMPT = 'This is an invoice from Agile Developments for FNOL claims. Read the invoice number, issue date, due date, subtotal before VAT, VAT, total, and the month it covers (from the line descriptions). If it is not an invoice, set readable to false.';

export const fmtGBP = (n) => (n === null || n === undefined || n === '' || Number.isNaN(Number(n)) ? '—'
  : Number(n).toLocaleString('en-GB', { style: 'currency', currency: 'GBP' }));
