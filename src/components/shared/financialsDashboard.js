/**
 * The Financials dashboard's own figures, read from exactly the same place every
 * claim's Financials reads them — each invoice's state from computeInvoiceSummary —
 * so a figure here can never disagree with the claim it opens:
 *
 *  - Profit for RCM, by month: each finished job's "Profit left in the job" (the
 *    same jobProfit the claim shows), placed in the month the job was invoiced.
 *  - Invoices still to come in: invoices we are due to receive on jobs that have left
 *    our hands, not yet received.
 *  - Paid in and out, by month: every invoice marked paid, in the month it was paid.
 */
import {
  claimCopyOnFile,
  claimInvoiceContext,
  computeInvoiceSummary,
  invoicePartyName,
  isInvoiceDocument,
  isRecommendedItem,
} from './invoiceChecklist';
import { bandFor, daysSince, releaseDate } from './invoicingQueue';
import { jobProfit } from '@/components/financials/jobProfit';
import { buildFinancialFlow } from '@/components/claims/financials/financialSteps';
import { isCancelledClaim } from './claimOutcome';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const ignored = (claim) => !claim || claim.draft === true || claim.secondary_status === 'Cancelled' || isCancelledClaim(claim);
const monthOf = (date) => (date ? String(date).slice(0, 7) : '');

const claimRef = (claim) => ({
  claimId: claim.id,
  reg: claim.reg || '',
  jobNumber: claim.job_number || '',
  client: claim.client_name || '',
  archived: claim.archived === true,
});

/** "2026-11" → "November 2026". */
export function monthLabel(month, short = false) {
  if (!month) return '';
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: short ? 'short' : 'long', year: 'numeric' });
}

/** The month keys from `count` months ago up to this month, newest last. */
export function recentMonths(count = 12, now = new Date()) {
  const out = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

/* ── The money ledger: every penny owed, each way, and where it has got to ── */

/** The kinds of party money moves between, in the order the ledger lists them. */
export const PARTY_TYPES = [
  { key: 'insurer', label: 'Insurers' },
  { key: 'referrer', label: 'Referrers' },
  { key: 'repairer', label: 'Repairers' },
  { key: 'client', label: 'Clients' },
  { key: 'credit_repair', label: 'Credit repair' },
  { key: 'hire', label: 'Hire partners' },
  { key: 'other', label: 'Other' },
];

function partyType(item, claim) {
  switch (item.party) {
    case 'referrer':
    case 'second_referrer': return 'referrer';
    case 'repairer': return 'repairer';
    case 'client':
    case 'third_party': return 'client';
    case 'credit_repair':
    case 'acg': return 'credit_repair';
    case 'hire_split_party': return 'hire';
    case 'authorising_party':
      if (/insurer/i.test(claim?.authorised_by || '')) return 'insurer';
      if (claim?.authorised_by === 'Credit Repair') return 'credit_repair';
      return 'client';
    default: return 'other';
  }
}

/** Where an invoice has got to. */
export const LEDGER_STAGES = {
  not_raised: { out: 'Not invoiced yet', in: 'Not received yet' },
  requested: { out: 'Requested from accounts', in: 'Requested' },
  invoiced: { out: 'Invoiced — awaiting payment', in: 'Received — to pay' },
  paid: { out: 'Paid', in: 'Paid' },
};

/**
 * Every money invoice on every job, both ways: what each party owes us and what we
 * owe each party, at whatever stage it has reached — not invoiced yet (worked out
 * from the job), requested, invoiced and unpaid, or paid. A job still being repaired
 * only shows what has actually started moving; once the vehicle is back every
 * invoice it is due is here. Amounts are the invoice's own figure where it has one,
 * else what the claim works it out at (inc VAT, as it is paid).
 */
// A referrer is paid out of what RCM earns on the job: our referral invoice to the
// repairer, the repair commission on a credit repair job, or our invoice to the
// client on a private one. Their invoice is only payable once that has been paid.
const REFERRER_KEYS = ['referrer_invoice_in', 'second_referrer_invoice_in'];
const FUNDING_KEYS = ['referral_invoice_out', 'cr_repair_commission', 'client_invoice_out'];

/** RCM's own income invoices on the job that pay for its referrers. */
function fundingFor(claim, summary) {
  return summary.rows
    .filter(({ item, state }) => FUNDING_KEYS.includes(item.key) && !state.notApplicable && (state.amount > 0 || state.awaiting))
    .map(({ item, state }) => ({
      label: item.label,
      party: invoicePartyName(claim, item) || '',
      paid: !!state.paid,
      invoiced: !!state.date,
      amount: round2(state.amount),
    }));
}

/**
 * Whether an invoice we owe can be paid now. A referrer's waits for the job's own
 * income to be paid in; anything else is payable once its invoice is in.
 *   payable          — pay it now
 *   awaiting_invoice — the money it is paid from is in; their invoice isn't yet
 *   waiting_funds    — not payable until the repairer (or client) pays us
 */
function payState(item, state, funding) {
  if (item.direction !== 'in' || state.paid) return { payState: null, waitingOn: '' };
  const received = !!state.date;
  if (REFERRER_KEYS.includes(item.key) && funding.length) {
    const unpaid = funding.filter((f) => !f.paid);
    if (unpaid.length) {
      const f = unpaid[0];
      return {
        payState: 'waiting_funds',
        waitingOn: `Waiting for ${f.party || 'payment'} to pay our ${f.label}${f.amount ? ` (${fmt(f.amount)})` : ''}${f.invoiced ? '' : ' — not invoiced yet'}`,
      };
    }
    return received
      ? { payState: 'payable', waitingOn: '' }
      : { payState: 'awaiting_invoice', waitingOn: `${funding.map((f) => f.party).filter(Boolean).join(', ') || 'The job'} has paid us — waiting for their invoice` };
  }
  return received ? { payState: 'payable', waitingOn: '' } : { payState: null, waitingOn: '' };
}

const fmt = (n) => `£${Number(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function buildLedger(read = [], now = new Date()) {
  const rows = [];
  for (const { claim, summary } of read) {
    const released = releaseDate(claim);
    const funding = fundingFor(claim, summary);
    for (const { item, state } of summary.rows) {
      if (isInvoiceDocument(item) || isRecommendedItem(item) || state.notApplicable) continue;
      // Only jobs returned to the client (or salvage collected) are counted.
      if (!released) continue;
      const stage = state.paid ? 'paid' : state.date ? 'invoiced' : (state.requested || state.requestedAt) ? 'requested' : 'not_raised';
      const since = state.paid ? state.paidDate : (state.date || state.requestedAt || released || '');
      const amount = state.awaiting ? 0 : round2(state.amount);
      if (!amount && !state.awaiting && stage !== 'paid') continue; // nothing due on it
      rows.push({
        ...claimRef(claim),
        id: `${claim.id}:${item.key}`,
        direction: item.direction,
        partyType: partyType(item, claim),
        party: invoicePartyName(claim, item) || 'Unnamed party',
        invoice: item.label,
        invoiceNumber: state.invoiceNumber || '',
        amount,
        unknownAmount: !!state.awaiting,
        stage,
        stageLabel: LEDGER_STAGES[stage][item.direction === 'out' ? 'out' : 'in'],
        since: since ? String(since).slice(0, 10) : '',
        days: since ? (daysSince(since, now) ?? 0) : null,
        claimType: claim.claim_type || '',
        ...payState(item, state, funding),
      });
    }
  }
  return rows;
}

/** The outstanding (unpaid) money one way, split by stage. */
export function ledgerTotals(rows = []) {
  const open = rows.filter((r) => r.stage !== 'paid');
  const sum = (list) => round2(list.reduce((s, r) => s + r.amount, 0));
  return {
    total: sum(open),
    count: open.length,
    notRaised: sum(open.filter((r) => r.stage === 'not_raised')),
    requested: sum(open.filter((r) => r.stage === 'requested')),
    invoiced: sum(open.filter((r) => r.stage === 'invoiced')),
    unpriced: open.filter((r) => r.unknownAmount).length,
    // What we owe: what can be paid today, and what is waiting on money coming in first.
    payableNow: sum(open.filter((r) => r.payState === 'payable')),
    payableCount: open.filter((r) => r.payState === 'payable').length,
    waitingFunds: sum(open.filter((r) => r.payState === 'waiting_funds')),
    awaitingInvoice: sum(open.filter((r) => r.payState === 'awaiting_invoice')),
  };
}

/** Party type → party → invoices, each with its own totals, largest first. */
export function groupLedger(rows = []) {
  const sum = (list) => round2(list.reduce((s, r) => s + r.amount, 0));
  return PARTY_TYPES.map((type) => {
    const ofType = rows.filter((r) => r.partyType === type.key);
    const parties = new Map();
    for (const r of ofType) {
      if (!parties.has(r.party)) parties.set(r.party, []);
      parties.get(r.party).push(r);
    }
    const partyList = [...parties.entries()].map(([party, list]) => ({
      party,
      rows: [...list].sort((a, b) => (b.days ?? -1) - (a.days ?? -1)),
      owedToUs: sum(list.filter((r) => r.direction === 'out')),
      weOwe: sum(list.filter((r) => r.direction === 'in')),
      count: list.length,
    })).sort((a, b) => (b.owedToUs + b.weOwe) - (a.owedToUs + a.weOwe));
    return {
      ...type,
      parties: partyList,
      count: ofType.length,
      owedToUs: sum(ofType.filter((r) => r.direction === 'out')),
      weOwe: sum(ofType.filter((r) => r.direction === 'in')),
    };
  }).filter((t) => t.count > 0);
}

/** The ledger as a spreadsheet, for accounts. */
export function buildLedgerCsv(rows = []) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Direction', 'Party type', 'Party', 'Invoice', 'Invoice no.', 'Stage', 'Payable?', 'Amount', 'Since', 'Days', 'Reg', 'Job', 'Client'];
  const payWords = { payable: 'Payable now', awaiting_invoice: 'Funds in - awaiting their invoice', waiting_funds: 'Not yet - waiting for payment in' };
  const typeLabel = Object.fromEntries(PARTY_TYPES.map((t) => [t.key, t.label]));
  const lines = rows.map((r) => [
    r.direction === 'out' ? 'Owed to RCM' : 'RCM owes', typeLabel[r.partyType], r.party, r.invoice, r.invoiceNumber,
    r.stageLabel, payWords[r.payState] || '', r.unknownAmount ? 'Not worked out yet' : r.amount.toFixed(2), r.since, r.days ?? '', r.reg, r.jobNumber, r.client,
  ].map(esc).join(','));
  return [head.map(esc).join(','), ...lines].join('\n');
}

/**
 * Every claim read once: its invoice rows, worked out the way its Financials does.
 * The Financials page only takes jobs that have been returned to the client (or, on
 * a total loss, whose salvage has been collected): before that nothing is due yet.
 */
export function readClaims(claims = []) {
  return claims.filter((c) => !ignored(c)).map((claim) => {
    const ctx = claimInvoiceContext(claim);
    const summary = computeInvoiceSummary(claim, ctx, claimCopyOnFile(claim));
    return { claim, ctx, summary };
  });
}

/** Whether the job has left our hands — returned to the client or salvage collected. */
export const isReturned = (claim) => !!releaseDate(claim);

/* ── Jobs by stage: where each returned job's invoicing has got to ── */

/** The stages a returned job goes through, as its own Financials tab names its steps. */
export const JOB_STAGES = [
  { key: 'closeout', label: 'Awaiting close-out documents', short: 'Close-out docs', hint: "The repairer's final invoice, the Final Authority and the rest of the close-out paperwork still to come in." },
  { key: 'figures', label: 'Figures to check', short: 'Figures', hint: 'The job figures our invoices are worked out from still need checking and confirming.' },
  { key: 'raise', label: 'Our invoices to raise', short: 'Invoices out', hint: 'Invoices we need to raise (or have asked accounts to raise) and have no copy of yet.' },
  { key: 'collect', label: 'Awaiting invoices in', short: 'Invoices in', hint: 'Invoices we are waiting to receive — referrers, repairers and others.' },
  { key: 'payments', label: 'Awaiting payment', short: 'Payments', hint: 'Everything is invoiced — waiting for money to come in or go out.' },
  { key: 'complete', label: 'Complete', short: 'Complete', hint: 'Every invoice raised, received and paid.' },
];

/**
 * Each returned job at the stage its own Financials tab shows it on, with what that
 * stage is waiting on and the money still outstanding on the job each way.
 */
export function buildJobStages(read = [], now = new Date()) {
  const jobs = [];
  for (const { claim, ctx, summary } of read) {
    const returned = releaseDate(claim);
    if (!returned) continue;
    let flow;
    try { flow = buildFinancialFlow(summary, ctx, claim); } catch { continue; }
    const firstOpen = flow.steps.find((s) => !s.done);
    const stage = flow.allDone ? 'complete' : (flow.current || firstOpen?.key || 'payments');
    const step = flow.steps.find((s) => s.key === stage);
    let owedToUs = 0;
    let weOwe = 0;
    for (const { item, state } of summary.rows) {
      if (isInvoiceDocument(item) || isRecommendedItem(item) || state.notApplicable || state.paid || state.awaiting) continue;
      if (item.direction === 'out') owedToUs += state.amount || 0;
      else weOwe += state.amount || 0;
    }
    jobs.push({
      ...claimRef(claim),
      stage,
      returned: String(returned).slice(0, 10),
      days: daysSince(returned, now) ?? 0,
      waitingOn: stage === 'complete' ? [] : (step?.pendingLabels || []),
      heldOver: flow.stillWaitingOn || [],
      owedToUs: round2(owedToUs),
      weOwe: round2(weOwe),
      claimType: claim.claim_type || '',
    });
  }
  return jobs;
}

/**
 * Profit per finished job, in the month it was invoiced (the Final Insurer Invoice's
 * date, or the day the job left our hands where that is all there is). A job still
 * waiting on an invoice's figures is counted, and marked provisional — as it is on
 * the claim.
 */
export function buildJobProfits(read = []) {
  const jobs = [];
  for (const { claim, summary } of read) {
    if (!releaseDate(claim)) continue;
    const date = claim.invoice_sent_date || releaseDate(claim);
    const p = jobProfit(summary);
    if (!p.hasAny) continue;
    jobs.push({
      ...claimRef(claim),
      month: monthOf(date),
      date,
      income: p.income,
      costs: p.costs,
      profit: p.profit,
      profitGross: p.profitGross,
      provisional: p.pending.length > 0,
      pending: p.pending,
    });
  }
  return jobs;
}

/*
 * Prism.Dev as a job's second referrer is Paul's own share of RCM's profit, split off
 * that way for convenience. For RCM's own profit figure it stays in: the fee paid to
 * Prism is added back to the profit left in the job.
 */
const PRISM_REFERRER_ID = '6ad70ca7d1d3a8a14c9adba7';
export const isPrismSecondReferrer = (claim) => {
  const t = claim?.invoice_tracker || {};
  if (!t.second_referrer_enabled) return false;
  return t.second_referrer_id === PRISM_REFERRER_ID || /prism/i.test(t.second_referrer_name || '');
};

/**
 * Profit per job, counted only once the job's Financials is complete enough to trust:
 * it has left our hands, its close-out documents are all in, its figures have been
 * checked, and no invoice is still waiting on its figures. The profit is the job's
 * "Profit left in the job" plus any second referrer fee paid to Prism.
 */
export function buildConfirmedJobProfits(read = []) {
  const jobs = [];
  for (const { claim, ctx, summary } of read) {
    if (!releaseDate(claim)) continue;
    let flow;
    try { flow = buildFinancialFlow(summary, ctx, claim); } catch { continue; }
    const stepDone = (key) => !!flow.steps.find((s) => s.key === key)?.done;
    if (!stepDone('closeout') || !stepDone('figures')) continue;
    const p = jobProfit(summary);
    if (!p.hasAny || p.pending.length > 0) continue;
    let prismShare = 0;
    if (isPrismSecondReferrer(claim)) {
      for (const { item, state } of summary.rows) {
        if (item.key !== 'second_referrer_invoice_in' || state.notApplicable || state.awaiting) continue;
        prismShare += (Number(state.ex) || 0) - (Number(state.deduction) || 0);
      }
    }
    prismShare = round2(prismShare);
    jobs.push({
      ...claimRef(claim),
      month: monthOf(claim.invoice_sent_date || releaseDate(claim)),
      profitLeft: p.profit,
      prismShare,
      profit: round2(p.profit + prismShare),
    });
  }
  return jobs;
}

/** The average of buildConfirmedJobProfits, with how many jobs it is taken over. */
export function confirmedProfitAverage(jobs = []) {
  const total = round2(jobs.reduce((s, j) => s + j.profit, 0));
  return {
    jobs: jobs.length,
    total,
    prismShare: round2(jobs.reduce((s, j) => s + j.prismShare, 0)),
    average: jobs.length ? round2(total / jobs.length) : 0,
  };
}

/** The jobs in a set of months, totalled. */
export function profitTotals(jobs = []) {
  const profit = round2(jobs.reduce((s, j) => s + j.profit, 0));
  return {
    jobs: jobs.length,
    income: round2(jobs.reduce((s, j) => s + j.income, 0)),
    costs: round2(jobs.reduce((s, j) => s + j.costs, 0)),
    profit,
    average: jobs.length ? round2(profit / jobs.length) : 0,
    losses: jobs.filter((j) => j.profit < 0).length,
    provisional: jobs.filter((j) => j.provisional).length,
  };
}

/** Profit month by month, for the months given. */
export const profitByMonth = (jobs = [], months = []) =>
  months.map((month) => ({ month, ...profitTotals(jobs.filter((j) => j.month === month)) }));

/**
 * Invoices we are due to receive and haven't: on a job that has left our hands (the
 * point its paperwork is expected), not yet received or paid, and not ruled out.
 * The wait runs from the day it was requested where it was, else the day the job
 * left our hands. Rows carry the same shape as the aged invoices, so they group and
 * show the same way.
 */
export function buildStillToComeIn(read = [], now = new Date()) {
  const rows = [];
  for (const { claim, summary } of read) {
    const released = releaseDate(claim);
    if (!released) continue;
    for (const { item, state } of summary.rows) {
      if (item.direction !== 'in' || isInvoiceDocument(item) || isRecommendedItem(item)) continue;
      if (state.notApplicable || state.paid || state.date || state.copyAttached) continue;
      const since = state.requestedAt || released;
      const days = daysSince(since, now) ?? 0;
      rows.push({
        ...claimRef(claim),
        id: `${claim.id}:${item.key}`,
        direction: 'in',
        itemKey: item.key,
        party: invoicePartyName(claim, item) || 'Unnamed party',
        invoice: item.label,
        // An invoice whose figures can't be worked out yet shows no amount rather than £0.
        amount: state.awaiting ? 0 : round2(state.amount),
        unknownAmount: !!state.awaiting,
        date: String(since).slice(0, 10),
        days,
        band: bandFor(days).key,
        requested: !!state.requestedAt,
      });
    }
  }
  return rows;
}

/** Every invoice marked paid, in or out, with the date it was paid. */
export function buildPayments(read = []) {
  const rows = [];
  for (const { claim, summary } of read) {
    for (const { item, state } of summary.rows) {
      if (isInvoiceDocument(item) || isRecommendedItem(item) || state.notApplicable) continue;
      if (!state.paid || !state.paidDate) continue;
      rows.push({
        ...claimRef(claim),
        id: `${claim.id}:${item.key}`,
        direction: item.direction,
        party: invoicePartyName(claim, item) || 'Unnamed party',
        invoice: item.label,
        amount: round2(state.amount),
        paidDate: String(state.paidDate).slice(0, 10),
        month: monthOf(state.paidDate),
      });
    }
  }
  return rows;
}

/** Paid in, paid out and the difference, for one month's payments. */
export function paymentTotals(rows = []) {
  const paidIn = round2(rows.filter((r) => r.direction === 'out').reduce((s, r) => s + r.amount, 0));
  const paidOut = round2(rows.filter((r) => r.direction === 'in').reduce((s, r) => s + r.amount, 0));
  return { paidIn, paidOut, net: round2(paidIn - paidOut), count: rows.length };
}

/** Payments grouped by who they were from or to, largest first. */
export function groupByParty(rows = []) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.party)) groups.set(row.party, { party: row.party, rows: [], total: 0 });
    const g = groups.get(row.party);
    g.rows.push(row);
    g.total = round2(g.total + row.amount);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, count: g.rows.length, rows: g.rows.sort((a, b) => String(b.paidDate).localeCompare(String(a.paidDate))) }))
    .sort((a, b) => b.total - a.total);
}