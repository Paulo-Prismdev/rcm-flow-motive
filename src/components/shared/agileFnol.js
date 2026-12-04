import { isCancelledClaim } from './claimOutcome';

/**
 * Agile FNOL fees. Agile charge us a fee for every FNOL report that becomes a claim,
 * but only for clients that report through our Agile FNOL system (ticked on the
 * client record: uses_agile_fnol). Each month Agile send a detailed report; it is
 * dropped in on the Agile FNOL page, read, and checked line by line against the
 * claims we expect to be charged for.
 */

export const FEE_CONFIG_KEY = 'agile_fnol_fee';

export const readAgileFee = (configs = []) => {
  const v = Number(configs.find((c) => c.config_key === FEE_CONFIG_KEY)?.config_value);
  return Number.isFinite(v) && v > 0 ? v : null;
};

const clean = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const normReg = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The clients ticked as using Agile FNOL, as lookups by id and by name. */
export function agileClientIndex(clients = []) {
  const ticked = clients.filter((c) => c.uses_agile_fnol === true);
  return {
    list: ticked,
    ids: new Set(ticked.map((c) => c.id)),
    names: new Set(ticked.map((c) => clean(c.name)).filter(Boolean)),
  };
}

export const isAgileClaimClient = (claim, index) =>
  !!claim && (index.ids.has(claim.client_id) || (!!claim.client_name && index.names.has(clean(claim.client_name))));

/** A claim we expect Agile to charge for: an Agile client, not cancelled, not a draft. */
export const isChargeable = (claim, index) =>
  isAgileClaimClient(claim, index) && !claim.draft && !isCancelledClaim(claim);

/** The month a claim falls in for Agile: the day it was received (else created). */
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
    if (!m) continue;
    (out[m] = out[m] || []).push(c);
  }
  return out;
}

export const ROW_STATUS = {
  ok: { label: 'Matched', tone: 'success' },
  not_agile: { label: 'Client not ticked for Agile', tone: 'warning' },
  cancelled: { label: 'Claim cancelled', tone: 'danger' },
  not_found: { label: 'No matching claim', tone: 'danger' },
  duplicate: { label: 'Charged twice', tone: 'danger' },
  other_month: { label: 'Claim from another month', tone: 'warning' },
  fee: { label: 'Different fee', tone: 'warning' },
};

/**
 * Check each line of an Agile report against our claims. A line matches a claim by
 * registration first, then by any reference on it (claim ref, job number, client ref).
 * Returns the lines with a status, and the chargeable claims for the month that
 * aren't on the report at all.
 */
export function reconcile({ rows = [], claims = [], index, month, fee }) {
  const byReg = new Map();
  const byRef = new Map();
  for (const c of claims) {
    if (c.draft) continue;
    const reg = normReg(c.reg);
    if (reg) (byReg.get(reg) || byReg.set(reg, []).get(reg)).push(c);
    for (const ref of [c.claim_ref, c.job_number, c.client_ref]) {
      const r = clean(ref);
      if (r && r.length >= 4) byRef.set(r, c);
    }
  }
  // Several claims on one reg: prefer one in the report's month, then an Agile client's.
  const pick = (list) => list.find((c) => claimMonth(c) === month && isAgileClaimClient(c, index))
    || list.find((c) => claimMonth(c) === month)
    || list.find((c) => isAgileClaimClient(c, index))
    || list[0];

  const seen = new Set();
  const lines = rows.map((row) => {
    const regList = byReg.get(normReg(row.reg)) || [];
    const claim = regList.length ? pick(regList) : byRef.get(clean(row.reference)) || null;
    let status = 'ok';
    if (!claim) status = 'not_found';
    else if (seen.has(claim.id)) status = 'duplicate';
    else if (isCancelledClaim(claim)) status = 'cancelled';
    else if (!isAgileClaimClient(claim, index)) status = 'not_agile';
    else if (month && claimMonth(claim) && claimMonth(claim) !== month) status = 'other_month';
    else if (fee && Number(row.amount) > 0 && Math.abs(Number(row.amount) - fee) > 0.01) status = 'fee';
    if (claim) seen.add(claim.id);
    return {
      ...row,
      claim_id: claim?.id || '',
      job_number: claim?.job_number || '',
      claim_client: claim?.client_name || '',
      status,
    };
  });

  const expected = claims.filter((c) => isChargeable(c, index) && claimMonth(c) === month);
  const missing = expected.filter((c) => !seen.has(c.id));
  const reportTotal = rows.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  const issues = lines.filter((l) => l.status !== 'ok').length + missing.length;
  return { lines, missing, expected, reportTotal: Math.round(reportTotal * 100) / 100, issues };
}

/** What the reading of a report should come back as. */
export const REPORT_SCHEMA = {
  type: 'object',
  properties: {
    readable: { type: 'boolean', description: 'false if this is not an Agile FNOL charges report or cannot be read' },
    month: { type: 'string', description: 'The month the report covers as YYYY-MM, if shown' },
    total: { type: 'number', description: 'Total charged on the report, excluding VAT if VAT is shown separately' },
    rows: {
      type: 'array',
      description: 'One entry per chargeable FNOL report / claim line',
      items: {
        type: 'object',
        properties: {
          reg: { type: 'string', description: 'Vehicle registration' },
          date: { type: 'string', description: 'Date of the report or incident, YYYY-MM-DD if possible' },
          reference: { type: 'string', description: 'Any claim / job / FNOL reference on the line' },
          client: { type: 'string', description: 'Client, fleet or company name on the line' },
          amount: { type: 'number', description: 'Amount charged for this line, excluding VAT' },
        },
      },
    },
  },
};

export const REPORT_PROMPT = `This is a monthly report from Agile, who charge us for each FNOL (first notification of loss) report that became a claim.
Read every charged line. For each line give the vehicle registration, the date, any reference number, the client or fleet name, and the amount charged excluding VAT (leave amount empty if the report doesn't show a per-line amount).
Also give the month the report covers (YYYY-MM) and the total charged excluding VAT.
Do not invent lines or values. If this is not a charges report, set readable to false.`;

export const fmtGBP = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '—'
  : Number(n).toLocaleString('en-GB', { style: 'currency', currency: 'GBP' }));
