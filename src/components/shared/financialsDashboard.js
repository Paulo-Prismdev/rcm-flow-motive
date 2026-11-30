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

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const ignored = (claim) => !claim || claim.draft === true || claim.secondary_status === 'Cancelled';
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

/** Every claim read once: its invoice rows, worked out the way its Financials does. */
export function readClaims(claims = []) {
  return claims.filter((c) => !ignored(c)).map((claim) => {
    const summary = computeInvoiceSummary(claim, claimInvoiceContext(claim), claimCopyOnFile(claim));
    return { claim, summary };
  });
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
    const date = claim.invoice_sent_date || releaseDate(claim);
    if (!date) continue;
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
