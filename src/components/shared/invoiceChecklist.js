/**
 * Shared definition + logic for the claim invoicing flow.
 *
 * The invoices live in the Financials section and are INTERNAL ONLY. Their
 * uploaded files are stored as ClaimDocument rows under an `inv_` item key,
 * which the general Docs checklist ignores, so they never surface in the Docs
 * area or in the referrer / repairer / client portals.
 *
 * Amounts are worked out from the job figures (final repair cost, excess, VAT
 * status, referrer and repairer fees, credit repair rates) exactly as the party
 * cards used to, so there is only one place each figure is entered. An invoice
 * can be adjusted by hand on a single claim, and once it has been sent or
 * received its amount is locked at the figure it went out at — with a deliberate
 * unlock and a "calculated vs invoiced" warning if the job figures later move.
 *
 * A total loss job runs the same flow with its own paperwork: no Final Insurer
 * Invoice, no Final Authority and no VAT & excess invoices — the Salvage Agent
 * Invoice and the Total Loss Confirmation stand in their place, and the invoice we
 * raise is our share of the storage charge the salvage agent billed the repairer
 * for. The job's type is read through `isTotalLossClaim` (see ./totalLoss), and an
 * item that no longer applies to a job that changed type keeps everything recorded
 * against it: the summary hands those back as `dormant` rather than dropping them.
 *
 * A job the customer is paying for privately runs its own version too: no insurer on
 * it, so no Final Authority and no VAT & excess invoices either, and the repairer's
 * own invoice for the whole repair is one we pay — its total being what we recover
 * from the customer, on our own invoice to them (`client_invoice_out`).
 *
 * Where an item overlaps an existing Financials field (invoice amount, invoice
 * sent date, payment received, excess contribution paid, authority received…)
 * the item reads from and writes to that same claim field rather than keeping
 * its own copy, so each date and each paid status is recorded in exactly one
 * place.
 */

import {
  isCreditRepairClaim,
  creditRepairHireFee,
  creditRepairCommission,
  claimLockedRates,
  fmtGBP,
  VAT_RATE,
} from './creditRepairRates';
import { excessMode } from './excessState';
import { NO_FEE_REASON, feeState, noFeeOnJob } from './feeState';
import { isTotalLossClaim } from './totalLoss';
import { finalPurchaseOrder, purchaseOrderFigures } from './purchaseOrders';
import {
  INVOICE_FILE_PREFIX,
  INVOICE_ITEMS,
  canRequestFromReferrer,
  canRequestInvoice,
  invoiceDocKey,
  invoiceDocumentKind,
  isInvoiceDocKey,
  isInvoiceDocument,
  isRecommendedItem,
} from './invoiceItems';
import { ACG_PARTY, acgFeePercent, isAcgClaim, referralPercentAfterAcg } from './acgProcessing';
import { contributionAmount, paysClientDirectly, payeeDetails, viaRepairerShare } from './excessContribution';
import {
  hireChargeNet,
  hireFlagged,
  hireSetup,
  hireSplitApplies,
  hireSplitNet,
  hireSplitPartyName,
} from './hireCharge';

// The items a claim can carry, the keys their files are filed under and the rules
// that read them live in ./invoiceItems, re-exported here so every part of the
// invoicing flow imports from one place.
export {
  INVOICE_FILE_PREFIX,
  INVOICE_ITEMS,
  INVOICE_SECTIONS,
  canRequestFromReferrer,
  canRequestInvoice,
  invoiceDocKey,
  invoiceDocumentKind,
  isInvoiceDocKey,
  isInvoiceDocument,
  isRecommendedItem,
} from './invoiceItems';

/** Recipient of "Request from accounts" when settings hold nothing else. */
export const DEFAULT_ACCOUNTS_EMAIL = 'accounts@rcmltd.co.uk';

/** Accounts email lives in AppConfig under this key, editable in Settings. */
export const ACCOUNTS_EMAIL_CONFIG_KEY = 'accounts_email';



export const INVOICE_STATUS_META = {
  'Not Ready for Invoicing': { label: 'Figures missing', tone: 'warning' },
  'Ready to Invoice': { label: 'Ready to invoice', tone: 'neutral' },
  'Invoice Required - Pending': { label: 'Pending invoices', tone: 'warning' },
  Invoiced: { label: 'Invoiced', tone: 'positive' },
  'Invoice Paid': { label: 'Paid', tone: 'positive' },
  'Invoice Overdue': { label: 'Overdue', tone: 'negative' },
  'Not Applicable': { label: 'Not applicable', tone: 'faded' },
};

/**
 * Whether an item that no longer applies to a job still holds anything worth
 * keeping: a filed copy, a figure, a date, a payment or an accounts request. What
 * it holds is shown rather than deleted when a claim changes type.
 */
function itemHasRecord(claim, item, hasFile) {
  if (hasFile(item.key)) return true;
  const entry = (claim?.invoice_tracker?.items || {})[item.key] || {};
  if (entry.paid === true || entry.requested === true || entry.not_applicable === true) return true;
  if (isStored(entry.amount) || isStored(entry.date) || isStored(entry.paid_date)) return true;
  if (entry.figures && Object.keys(entry.figures).length > 0) return true;
  return item.bindings
    ? Object.values(item.bindings).some((field) => isStored(claim?.[field]))
    : false;
}

const toNum = (v) => {
  if (v === null || v === undefined || v === '') return 0;
  const n = Number(v);
  return Number.isNaN(n) ? 0 : n;
};

const isStored = (v) => v !== null && v !== undefined && v !== '';
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export const today = () => new Date().toISOString().split('T')[0];

/** A date the way the tracker shows and writes it: 14 Oct 2026. */
export const formatInvoiceDay = (value) => {
  if (!value) return '';
  const d = new Date(value);
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

/** The repair cost with VAT taken out of it. */
export const repairNet = (claim) => round2(toNum(claim?.final_repair_cost) / (1 + VAT_RATE));
/** The VAT content of the final repair cost. */
export const repairVat = (claim) => round2(toNum(claim?.final_repair_cost) - repairNet(claim));

/** The second referrer's agreed share of the repair, set on this claim. */
export const secondReferrerPercent = (claim) => toNum(claim?.invoice_tracker?.second_referrer_percent);

/**
 * A fixed fee agreed with a referrer as an alternative to their percentage. Where one
 * is set it is the fee the invoice bills, ahead of the percentage: the percentage
 * stays on the claim as the agreed rate, and clearing the fixed fee puts it back in
 * charge. Entered ex VAT, like every other fee here, so VAT goes on it only where that
 * referrer is VAT registered.
 */
export const referrerFixedFee = (claim) => toNum(claim?.invoice_tracker?.referrer_fee_gbp);
export const secondReferrerFixedFee = (claim) => toNum(claim?.invoice_tracker?.second_referrer_fee_gbp);

/**
 * A referrer's VAT status, which decides whether VAT goes on their invoice: a
 * non-VAT referrer invoices their fee alone, so the expected amount matches what
 * they actually bill. The status sits on the referrer's own record, is carried
 * onto the claim when they are picked, and is synced from the referrer directory.
 * Until it is set otherwise, a referrer reads as VAT registered.
 */
export const referrerVatRegistered = (claim) => claim?.referrer_vat_registered !== false;
export const secondReferrerVatRegistered = (claim) => claim?.invoice_tracker?.second_referrer_vat_registered !== false;

/* ── Total loss: the storage charge and our share of it ───────────────────── *
 * The salvage agent's invoice carries the storage charge and their own admin
 * charges, read and kept apart. Only the storage drives the invoice we raise,
 * at the share set in Settings → Invoicing, with VAT on our share of it.
 */

export const STORAGE_FEE_CONFIG_KEY = 'storage_fee_percent';
export const DEFAULT_STORAGE_FEE_PERCENT = 50;

const percentValue = (value, fallback) => {
  if (!isStored(value)) return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? round2(n) : fallback;
};

/** The share of the storage charge held in AppConfig, editable in Settings. */
export function readStorageFeePercent(configs = []) {
  const raw = configs.find((c) => c.config_key === STORAGE_FEE_CONFIG_KEY)?.config_value;
  return percentValue(raw, DEFAULT_STORAGE_FEE_PERCENT);
}

/** The share this claim invoices: its own figure where one is set, otherwise the setting. */
export const storageFeePercent = (claim) =>
  percentValue(claim?.invoice_tracker?.storage_fee_percent, DEFAULT_STORAGE_FEE_PERCENT);

/** One figure read off the claim's Salvage Agent Invoice. */
const salvageFigure = (claim, key) => {
  const stored = (claim?.invoice_tracker?.items?.salvage_invoice_in?.figures || {})[key];
  return isStored(stored) ? round2(toNum(stored)) : null;
};

/** The storage charge ex VAT read off the Salvage Agent Invoice. */
export const salvageStorageCharge = (claim) => salvageFigure(claim, 'storage_charge_ex_vat');
/** The salvage agent's admin charges, read separately — never part of our fee. */
export const salvageAdminCharges = (claim) => salvageFigure(claim, 'admin_charges');

const PRIVATE_TYPES = ['Paying Privately', '3rd Party Paying Privately'];

export const isPrivatePayingClaim = (claim) => PRIVATE_TYPES.includes(claim?.claim_type);

/**
 * The two kinds of private-paying job are settled the same way — the repairer's own
 * invoice is one we pay and our invoice for the repair is one we send — but they
 * differ in who that invoice goes to: where the third party is paying, it is written
 * to them rather than to our client.
 */
export const isThirdPartyPayingClaim = (claim) => claim?.claim_type === '3rd Party Paying Privately';

/**
 * Visibility context for a claim. `vatExcess` comes from the claim's stored
 * snapshot of the linked client's "we handle their VAT and excess" flag, falling
 * back to the client record where one is loaded.
 */
export function invoiceContext(claim, vatExcess) {
  const tracker = claim?.invoice_tracker || {};
  const totalLoss = isTotalLossClaim(claim);
  const creditRepair = isCreditRepairClaim(claim);
  // A job the customer pays for privately: we settle the repairer's invoice for the
  // whole repair and recover it from the customer, so the job carries the repairer's
  // final invoice as an invoice we pay and our own invoice to the customer beside it.
  const privatePaying = isPrivatePayingClaim(claim);
  return {
    hasReferrer: !!claim?.referrer,
    secondReferrerEnabled: tracker.second_referrer_enabled === true,
    hasSecondReferrerName: !!tracker.second_referrer_name,
    totalLoss,
    // A write-off the client kept has no salvage agent, so no salvage agent invoice.
    clientRetainedSalvage: claim?.salvage_disposition === 'Retained by client',
    // A total loss job carries none of the VAT & excess invoices — the salvage
    // invoice and the Total Loss Confirmation stand in their place — so handling
    // the client's VAT and excess reads as not applying to it, and neither the
    // customer's VAT status nor their excess is asked for.
    //
    // A credit repair job carries none of them either, however the customer is set
    // up: the repairer invoices the partner, and we invoice the partner our hire fee
    // and our commission, so there is no VAT or excess of the customer's to bill.
    //
    // Nor does a job the customer is paying for privately, however they are set up:
    // there is no insurer on it and no policy excess, so we invoice the customer for
    // the whole repair ourselves and none of the VAT & excess invoices apply.
    vatExcess: !!vatExcess && !totalLoss && !creditRepair && !privatePaying,
    // That same handling on its own, before those gates: what would apply were the
    // job's own outcome and type not standing in the way.
    vatExcessHandled: !!vatExcess,
    hasReferralFee: toNum(claim?.referral_fee_repairer) > 0 || toNum(claim?.referral_fee_repairer_gbp) > 0,
    creditRepair,
    hasRepairer: !!claim?.bodyshop || !!claim?.bodyshop_id,
    privatePaying,
    // Hire to be invoiced on this job: the courtesy vehicle charged to the insurer,
    // who covers the whole of it — and, where the hire is split, the share paid out
    // to the client or repairer, which has its own invoice in.
    hire: hireFlagged(claim),
    hireSplit: hireSplitApplies(claim),
    // Our contribution towards the client's excess, paid to them by us: a payment we
    // make on its own item. A privately paid or credit repair job has no policy
    // excess of the customer's to contribute to.
    excessDirect: paysClientDirectly(claim) && !privatePaying && !creditRepair,
  };
}

/** Context worked out from the claim alone, for the claims list. */
export function claimInvoiceContext(claim) {
  return invoiceContext(claim, claim?.client_vat_excess_handled === true);
}

/**
 * The claim's VAT/excess applicability, preferring the snapshot held on the
 * claim itself and falling back to the loaded client record.
 */
export function claimHandlesVatExcess(claim, client) {
  const stored = claim?.client_vat_excess_handled;
  if (stored === true || stored === false) return stored;
  return client?.handles_vat_excess === true;
}

/**
 * Whether a repairer referral fee is expected: money the repairer pays us for
 * the referral. Only on jobs where a repairer is on the claim, the job isn't
 * credit repair, and the customer isn't paying us privately.
 */
export const repairerReferralApplies = (claim, ctx) =>
  !ctx.creditRepair && !ctx.privatePaying && (ctx.hasRepairer || ctx.hasReferralFee);

function matchesRequirement(requirement, ctx) {
  switch (requirement) {
    case 'referrer': return !!ctx.hasReferrer;
    case 'second_referrer': return !!ctx.secondReferrerEnabled;
    case 'vat_excess': return !!ctx.vatExcess;
    case 'referral_fee': return !!ctx.hasReferralFee;
    case 'repairer_referral':
      return !!ctx.hasReferralFee || (!ctx.privatePaying && !ctx.creditRepair && !!ctx.hasRepairer);
    case 'credit_repair': return !!ctx.creditRepair;
    case 'not_credit_repair': return !ctx.creditRepair;
    case 'private_paying': return !!ctx.privatePaying;
    case 'not_private_paying': return !ctx.privatePaying;
    case 'total_loss': return !!ctx.totalLoss;
    case 'not_total_loss': return !ctx.totalLoss;
    case 'salvage_agent': return !!ctx.totalLoss && !ctx.clientRetainedSalvage;
    case 'has_repairer': return !!ctx.hasRepairer;
    case 'hire': return !!ctx.hire;
    case 'hire_split': return !!ctx.hireSplit;
    case 'excess_direct': return !!ctx.excessDirect;
    default: return true;
  }
}

export function isInvoiceItemVisible(item, ctx = {}) {
  const requirements = Array.isArray(item.requires) ? item.requires : [item.requires];
  return requirements.every((requirement) => matchesRequirement(requirement, ctx));
}

/**
 * The item as it reads on this claim. A credit repair job's repairer invoices the
 * partner rather than an insurer, so the Final Insurer Invoice carries the partner's
 * own name and party there; a job the customer pays for privately takes the same
 * invoice as an invoice we pay, addressed to us by the repairer, with its own date
 * and no authority to be measured against. Where the third party is the one paying
 * for the repair, our own invoice for it is written to them rather than to our
 * client. Nothing about any of these changes reaches the item's key — the rest of
 * the flow goes on working off that alone.
 */
export function claimInvoiceItem(item, claim) {
  if (!item) return item;
  if (item.creditRepair && isCreditRepairClaim(claim)) return { ...item, ...item.creditRepair };
  if (item.privatePaying && isPrivatePayingClaim(claim)) return { ...item, ...item.privatePaying };
  if (item.thirdParty && isThirdPartyPayingClaim(claim)) return { ...item, ...item.thirdParty };
  if (item.acg && isAcgClaim(claim)) return { ...item, ...item.acg };
  return item;
}

/**
 * The total recorded off the repairer's final invoice — the Final Insurer Invoice,
 * or the Final Repair Invoice where it is one of the invoices we pay. Read off the
 * invoice's own entry, so it is the same figure on any kind of job, and null until a
 * copy of that invoice has been read.
 */
export function recordedFinalInvoiceTotal(claim) {
  const stored = toNum(claim?.invoice_tracker?.items?.final_invoice?.amount);
  return stored > 0 ? round2(stored) : null;
}

/** What the repairer's final invoice is called on this claim. */
export const finalInvoiceLabel = (claim) =>
  claimInvoiceItem(INVOICE_ITEMS.find((item) => item.key === 'final_invoice'), claim)?.label
  || 'Final Insurer Invoice';

/** Who an invoice is to (out) or from (in). */
export function invoicePartyName(claim, item) {
  const tracker = claim?.invoice_tracker || {};
  switch (item?.party) {
    case 'referrer': return claim?.referrer || '';
    // Their own record's name, so the invoice's party, and the check that the
    // invoice came from the company we asked, both read off the referrer.
    case 'second_referrer': return tracker.second_referrer_name || '';
    case 'repairer': return claim?.bodyshop || '';
    case 'client': return claim?.client_name || '';
    // The other side of the incident, where they are the ones paying for the repair.
    case 'third_party': return claim?.tp_name || '';
    case 'credit_repair': return claim?.credit_repair_company_name || '';
    // ACG collect our referral fee on the repairer's behalf, so our invoice is to them.
    case 'acg': return ACG_PARTY.name;
    // The hire split invoice goes to whoever shares the hire charge with us.
    case 'hire_split_party': return hireSplitPartyName(claim);
    case 'authorising_party':
      return claim?.authorising_party_name || claim?.insurer || claim?.referrer || claim?.client_name || '';
    default: return '';
  }
}

/* ── Amount workings ───────────────────────────────────────────────────────
 * Every calculated invoice returns its workings, so each row can show exactly
 * how its amount was reached.
 */

const awaiting = (hint) => ({
  amount: 0, ex: 0, vat: 0, total: 0,
  derived: true, awaiting: true, hint, workings: [],
});

/**
 * An invoice worked out from the repair cost, on a job that has no repair cost to
 * work from: on a total loss the amount is set by hand instead.
 */
const awaitingRepairCost = (claim) => awaiting(isTotalLossClaim(claim)
  ? 'A total loss job has no repair cost — set this amount by hand'
  : 'Enter the final repair cost');

/**
 * An invoice whose fee was waived on this job: there is nothing to bill, so its
 * amount is a settled £0 rather than a figure still waiting to be worked out.
 */
const noFeeAmount = () => ({
  amount: 0, ex: 0, vat: 0, total: 0,
  derived: true, awaiting: false, hint: 'No fee on this job', workings: [],
});

const withVat = (ex, workings, hint) => {
  const net = round2(ex);
  const vat = round2(net * VAT_RATE);
  return {
    amount: round2(net + vat), ex: net, vat, total: round2(net + vat),
    derived: true, awaiting: false, hint, workings,
  };
};

/**
 * A fixed fee agreed with a referrer instead of their share of the repair: it is the
 * fee the invoice bills, ahead of the percentage, and it waits on nothing — the repair
 * cost plays no part in it. Entered ex VAT, with VAT added only where that referrer is
 * VAT registered, exactly as the percentage is.
 */
function fixedFeeAmount(fixed, pct, vatReg) {
  const workings = [{ label: 'Fixed fee (ex VAT)', value: fmtGBP(fixed) }];
  if (pct > 0) workings.push({ label: 'Agreed rate', value: `${pct}% — overridden by the fixed fee` });
  workings.push({ label: 'Referrer VAT status', value: vatReg ? 'VAT registered' : 'Not VAT registered' });
  const against = pct > 0 ? `, ahead of the agreed ${pct}%` : '';
  if (!vatReg) {
    return withoutVat(fixed, [
      ...workings,
      { label: 'Non-VAT referrer — no VAT charged', value: '—' },
      { label: 'Total', value: fmtGBP(fixed), total: true },
    ], `Fixed fee of ${fmtGBP(fixed)}${against} — no VAT on it, the referrer isn't VAT registered`);
  }
  const vat = round2(fixed * VAT_RATE);
  return withVat(fixed, [
    ...workings,
    { label: 'VAT (20%)', value: fmtGBP(vat) },
    { label: 'Total', value: fmtGBP(round2(fixed + vat)), total: true },
  ], `Fixed fee of ${fmtGBP(fixed)}${against}`);
}

/** The same amount with no VAT on it, for a party that isn't VAT registered. */
const withoutVat = (ex, workings, hint) => {
  const net = round2(ex);
  return {
    amount: net, ex: net, vat: 0, total: net,
    derived: true, awaiting: false, hint, workings,
  };
};

/** The repairer referral fee before any excess contribution comes off it. */
function repairerReferralFee(claim) {
  if (noFeeOnJob(claim, 'repairer_referral')) return noFeeAmount();
  const fixed = toNum(claim.referral_fee_repairer_gbp);
  if (fixed > 0) {
    return withVat(fixed, [
      { label: 'Fixed referral fee (ex VAT)', value: fmtGBP(fixed) },
      { label: 'VAT (20%)', value: fmtGBP(round2(fixed * VAT_RATE)) },
      { label: 'Total', value: fmtGBP(round2(fixed * (1 + VAT_RATE))), total: true },
    ], 'Fixed referral fee');
  }
  if (toNum(claim.final_repair_cost) <= 0) return awaitingRepairCost(claim);
  const pct = toNum(claim.referral_fee_repairer);
  if (pct <= 0) return awaiting('Set the repairer referral fee');
  const net = repairNet(claim);
  // ACG processing payment: their charge comes off our percentage, and the invoice
  // is raised to them.
  if (isAcgClaim(claim)) {
    const acgPct = acgFeePercent(claim);
    const ours = referralPercentAfterAcg(claim);
    const acgFee = round2(net * ours / 100);
    const acgVat = round2(acgFee * VAT_RATE);
    return withVat(acgFee, [
      { label: 'Repair cost ex VAT', value: fmtGBP(net) },
      { label: 'Referral fee agreed', value: `${pct}%` },
      { label: 'Less ACG charge', value: `${acgPct}%` },
      { label: `Our fee (${ours}%)`, value: fmtGBP(acgFee) },
      { label: 'VAT (20%)', value: fmtGBP(acgVat) },
      { label: 'Total (invoiced to ACG)', value: fmtGBP(round2(acgFee + acgVat)), total: true },
    ], `${pct}% less ACG's ${acgPct}% = ${ours}% of the repair cost ex VAT, invoiced to ACG`);
  }
  const fee = round2(net * pct / 100);
  const vat = round2(fee * VAT_RATE);
  return withVat(fee, [
    { label: 'Repair cost ex VAT', value: fmtGBP(net) },
    { label: `Referral fee (${pct}%)`, value: fmtGBP(fee) },
    { label: 'VAT (20%)', value: fmtGBP(vat) },
    { label: 'Total', value: fmtGBP(round2(fee + vat)), total: true },
  ], `${pct}% of the repair cost ex VAT`);
}

/**
 * Our part of the client's excess contribution, where the repairer took that much
 * less excess from the client and we cover it (see ./excessContribution): it comes
 * off the referral fee invoice after VAT. The excess is the client's contribution,
 * not a supply, so the fee and the VAT on it are unchanged and the deduction is its
 * own line. While who covers it is still to be chosen, the invoice waits.
 */
function withContributionDeduction(result, claim) {
  if (!result || result.awaiting) return result;
  const share = viaRepairerShare(claim);
  if (!share.applies) return result;
  if (!share.decided) {
    return awaiting(`${share.hint} (Client insurance › Excess contribution) — the referral invoice waits for it`);
  }
  if (!(share.ours > 0)) {
    return {
      ...result,
      workings: [
        ...result.workings.filter((row) => !row.total),
        { label: 'Excess contribution', value: `${fmtGBP(share.amount)} — covered by the repairer` },
        ...result.workings.filter((row) => row.total),
      ],
    };
  }
  const before = round2(result.total);
  const total = round2(Math.max(0, before - share.ours));
  const short = round2(share.ours - before);
  return {
    ...result,
    amount: total,
    total,
    deduction: share.ours,
    hint: `${result.hint} — less the ${fmtGBP(share.ours)} excess contribution we cover`,
    workings: [
      ...result.workings.filter((row) => !row.total),
      { label: 'Fee inc VAT', value: fmtGBP(before) },
      {
        label: share.coveredBy === 'Split'
          ? `Less our share of the excess contribution (no VAT) — repairer covers ${fmtGBP(share.repairers)}`
          : 'Less the excess contribution we cover (no VAT)',
        value: `−${fmtGBP(share.ours)}`,
      },
      ...(short > 0 ? [{ label: 'Contribution exceeds the fee — still owed to the repairer', value: fmtGBP(short) }] : []),
      { label: 'Total', value: fmtGBP(total), total: true },
    ],
  };
}

const AMOUNT_RESOLVERS = {
  // The referrer invoices us their agreed share of the repair cost (ex VAT) — with
  // VAT on it only where the referrer is VAT registered. A fixed fee agreed with them
  // instead is the fee the invoice bills, ahead of the percentage.
  referrer_fee: (claim) => {
    if (noFeeOnJob(claim, 'referrer')) return noFeeAmount();
    const vatReg = referrerVatRegistered(claim);
    const pct = toNum(claim.percent_to_referrer);
    const fixed = referrerFixedFee(claim);
    if (fixed > 0) return fixedFeeAmount(fixed, pct, vatReg);
    if (toNum(claim.final_repair_cost) <= 0) return awaitingRepairCost(claim);
    if (pct <= 0) return awaiting('Set the referrer fee % or a fixed fee');
    const net = repairNet(claim);
    const fee = round2(net * pct / 100);
    const workings = [
      { label: 'Repair cost ex VAT', value: fmtGBP(net) },
      { label: `Referrer fee (${pct}%)`, value: fmtGBP(fee) },
      { label: 'Referrer VAT status', value: vatReg ? 'VAT registered' : 'Not VAT registered' },
    ];
    if (!vatReg) {
      return withoutVat(fee, [
        ...workings,
        { label: 'Non-VAT referrer — no VAT charged', value: '—' },
        { label: 'Total', value: fmtGBP(fee), total: true },
      ], `${pct}% of the repair cost ex VAT — no VAT on it, the referrer isn't VAT registered`);
    }
    const vat = round2(fee * VAT_RATE);
    return withVat(fee, [
      ...workings,
      { label: 'VAT (20%)', value: fmtGBP(vat) },
      { label: 'Total', value: fmtGBP(round2(fee + vat)), total: true },
    ], `${pct}% of the repair cost ex VAT`);
  },
  // A second referrer invoices us their own share, worked out exactly as the
  // main referrer's is: their % of the repair cost ex VAT, plus VAT — or the fixed
  // fee agreed with them, where one is set.
  second_referrer_fee: (claim) => {
    if (noFeeOnJob(claim, 'second_referrer')) return noFeeAmount();
    const vatReg = secondReferrerVatRegistered(claim);
    const pct = secondReferrerPercent(claim);
    const fixed = secondReferrerFixedFee(claim);
    if (fixed > 0) return fixedFeeAmount(fixed, pct, vatReg);
    if (toNum(claim.final_repair_cost) <= 0) return awaitingRepairCost(claim);
    if (pct <= 0) return awaiting('Set the second referrer fee % or a fixed fee');
    const net = repairNet(claim);
    const fee = round2(net * pct / 100);
    const workings = [
      { label: 'Repair cost ex VAT', value: fmtGBP(net) },
      { label: `Second referrer fee (${pct}%)`, value: fmtGBP(fee) },
      { label: 'Referrer VAT status', value: vatReg ? 'VAT registered' : 'Not VAT registered' },
    ];
    if (!vatReg) {
      return withoutVat(fee, [
        ...workings,
        { label: 'Non-VAT referrer — no VAT charged', value: '—' },
        { label: 'Total', value: fmtGBP(fee), total: true },
      ], `${pct}% of the repair cost ex VAT — no VAT on it, the referrer isn't VAT registered`);
    }
    const vat = round2(fee * VAT_RATE);
    return withVat(fee, [
      ...workings,
      { label: 'VAT (20%)', value: fmtGBP(vat) },
      { label: 'Total', value: fmtGBP(round2(fee + vat)), total: true },
    ], `${pct}% of the repair cost ex VAT`);
  },
  // The repairer pays us a referral fee: a fixed £ figure where one is set,
  // otherwise the agreed percentage of the repair cost ex VAT.
  repairer_referral_fee: (claim) => withContributionDeduction(repairerReferralFee(claim), claim),
  // Our contribution towards the client's excess, paid to the client ourselves. No
  // VAT: the excess is the client's own contribution, not a supply. The sheet shows
  // the bank details it goes to — or says they are still to be added.
  excess_contribution_payment: (claim) => {
    const amount = contributionAmount(claim);
    if (!(amount > 0)) return awaiting('Enter the excess contribution amount (Client insurance › Excess contribution)');
    const payee = payeeDetails(claim);
    const bank = payee.complete
      ? [
        { label: 'Pay to', value: payee.name },
        { label: 'Sort code', value: payee.sortCode },
        { label: 'Account number', value: payee.accountNumber },
        ...(payee.reference ? [{ label: 'Reference', value: payee.reference }] : []),
      ]
      : [{ label: 'Bank details', value: 'Not recorded — add them under Client insurance › Excess contribution' }];
    return {
      ...withoutVat(amount, [
        { label: 'Excess contribution (no VAT)', value: fmtGBP(amount) },
        ...bank,
        { label: 'Total', value: fmtGBP(amount), total: true },
      ], payee.complete
        ? `Our contribution towards the client's excess, paid to ${payee.name}`
        : "Our contribution towards the client's excess — the client's bank details are still to be added"),
      payeeMissing: !payee.complete,
    };
  },
  // The VAT content of the repair plus the customer's policy excess. A non-VAT
  // customer has no VAT to recover, so only their excess is billed.
  vat_excess: (claim) => {
    const gross = toNum(claim.final_repair_cost);
    if (gross <= 0) return awaiting('Enter the final repair cost');
    // An excess marked TBC on authority is not £0 (0 means waived): the invoice
    // waits for the figure rather than billing the VAT content on its own.
    if (claim.excess_tbc === true) return awaiting('The policy excess is TBC on authority — this invoice waits for the figure');
    const vatReg = claim.client_vat_status === 'VAT Registered';
    const vatContent = repairVat(claim);
    // A waived excess is £0 — nothing payable — so the item bills the VAT content
    // alone and says so, rather than reading as a figure of nothing.
    const waived = excessMode(claim) === 'waived';
    const excess = isStored(claim.policy_excess) ? round2(toNum(claim.policy_excess)) : 0;
    const vat = vatReg ? vatContent : 0;
    const total = round2(excess + vat);
    return {
      amount: total, ex: excess, vat, total, derived: true, awaiting: false,
      hint: waived
        ? (vatReg ? 'Excess waived — the VAT content of the repair only' : 'Excess waived — nothing payable')
        : vatReg
          ? 'Customer excess plus the VAT content of the repair'
          : 'Customer excess only — non-VAT customer',
      workings: [
        { label: 'Repair cost inc VAT', value: fmtGBP(gross) },
        { label: 'VAT content of the repair', value: fmtGBP(vatContent) },
        { label: 'Customer VAT status', value: claim.client_vat_status || 'Not set' },
        ...(vatReg ? [] : [{ label: 'Non-VAT — no VAT recoverable', value: '—' }]),
        { label: 'Policy excess', value: waived ? 'Waived — nothing payable' : fmtGBP(excess) },
        { label: 'Total', value: fmtGBP(total), total: true },
      ],
    };
  },
  // Hire we arranged for the customer, invoiced to the insurer: the day rate agreed
  // with them over the days hired, plus VAT. The insurer is covering the cost, so it
  // pays the whole charge — where the vehicle came from the client or the repairer,
  // their share is paid out to them on its own invoice in (hire_share_payout).
  hire_charge: (claim) => {
    const { dayRate, days, splitParty } = hireSetup(claim);
    if (!(dayRate > 0) || !(days > 0)) {
      return awaiting('Enter the day rate agreed with the insurer and the number of days hired');
    }
    const charge = hireChargeNet(claim);
    const split = hireSplitNet(claim);
    const vat = round2(charge * VAT_RATE);
    return withVat(charge, [
      { label: 'Day rate agreed with the insurer', value: fmtGBP(dayRate) },
      { label: 'Days hired', value: String(days) },
      { label: 'Hire charge ex VAT', value: fmtGBP(charge) },
      { label: 'VAT (20%)', value: fmtGBP(vat) },
      { label: 'Total', value: fmtGBP(round2(charge + vat)), total: true },
    ], split > 0
      ? `${days} day${days === 1 ? '' : 's'} at ${fmtGBP(dayRate)} — the insurer covers the whole hire, and ${fmtGBP(split)} goes to the ${splitParty.toLowerCase()}`
      : `${days} day${days === 1 ? '' : 's'} at ${fmtGBP(dayRate)}`);
  },
  // The share of the hire paid out to whoever provided the vehicle — the client or the
  // repairer. The insurer has paid us the whole charge, so this is their invoice to us:
  // it comes in, is checked against their share and is marked paid when we settle it.
  hire_share_payout: (claim) => {
    const split = hireSplitNet(claim);
    if (!(split > 0)) return awaiting('Set the share of the hire that goes to the client or the repairer');
    const party = hireSetup(claim).splitParty.toLowerCase();
    const vat = round2(split * VAT_RATE);
    return withVat(split, [
      { label: 'Hire charge ex VAT', value: fmtGBP(hireChargeNet(claim)) },
      { label: `Paid to the ${party} ex VAT`, value: fmtGBP(split) },
      { label: 'VAT (20%)', value: fmtGBP(vat) },
      { label: 'Total', value: fmtGBP(round2(split + vat)), total: true },
    ], `The ${party}'s share of the hire charge — paid out to them`);
  },
  // Total loss: our share of the storage the vehicle ran up with the repairer —
  // storage only, never the salvage agent's admin charges — plus VAT. The figure
  // is read off the Salvage Agent Invoice, so the invoice waits for that copy
  // rather than for anything typed on the claim.
  storage_fee: (claim) => {
    const storage = salvageStorageCharge(claim);
    if (storage === null) return awaiting('Read the storage charge off the Salvage Agent Invoice');
    const pct = storageFeePercent(claim);
    const share = round2(storage * pct / 100);
    const vat = round2(share * VAT_RATE);
    return {
      ...withVat(share, [
        { label: 'Storage charge ex VAT', value: fmtGBP(storage) },
        { label: `Our share (${pct}%)`, value: fmtGBP(share) },
        { label: 'VAT (20%)', value: fmtGBP(vat) },
        { label: 'Total', value: fmtGBP(round2(share + vat)), total: true },
      ], `${pct}% of the storage charge ex VAT`),
      calculation: `Storage ${fmtGBP(storage)} ex VAT × ${pct}% = ${fmtGBP(share)} + ${fmtGBP(vat)} VAT = ${fmtGBP(round2(share + vat))}`,
    };
  },
  // A job the customer is paying for privately: we settle the repairer's own invoice
  // for the whole repair and recover the whole of it from whoever is paying for it —
  // our client, or the third party where the third party is the one paying — so our
  // invoice to them is that invoice's total, VAT included. It waits for the invoice to
  // be saved, because that is the figure it bills.
  client_invoice: (claim) => {
    const payer = isThirdPartyPayingClaim(claim) ? 'the third party' : 'the customer';
    const total = recordedFinalInvoiceTotal(claim);
    if (total === null) return awaiting(`Save the Final Repair Invoice — ${payer} is billed its total`);
    const { ex, vat } = splitGross(total);
    return {
      amount: total, ex, vat, total, derived: true, awaiting: false,
      hint: `The whole of the Final Repair Invoice, recovered from ${payer}`,
      workings: [
        { label: 'Final Repair Invoice total (inc VAT)', value: fmtGBP(total) },
        { label: 'Ex VAT', value: fmtGBP(ex) },
        { label: 'VAT (20%)', value: fmtGBP(vat) },
        { label: 'Total', value: fmtGBP(total), total: true },
      ],
    };
  },
  // Credit repair: a single agreed fee we invoice the partner for.
  credit_repair_hire_fee: (claim) => creditRepairWorkings(creditRepairHireFee(claim), 'Upfront hire fee'),
  credit_repair_commission: (claim) => creditRepairWorkings(creditRepairCommission(claim), 'Repair commission'),
};

function creditRepairWorkings(result, label) {
  if (!result || result.awaiting) {
    return { ...awaiting(result?.hint || `Awaiting the ${label.toLowerCase()}`), workings: [] };
  }
  const amount = round2(result.amount);
  return {
    amount, ex: amount, vat: 0, total: amount, derived: true, awaiting: false,
    hint: result.hint,
    workings: [
      { label, value: fmtGBP(amount) },
      { label: 'Total', value: fmtGBP(amount), total: true },
    ],
  };
}

/** The amount an item works out to, or null when it is entered by hand. */
export function resolveInvoiceAmount(item, claim) {
  if (!item?.amountSource) return null;
  const resolver = AMOUNT_RESOLVERS[item.amountSource];
  return resolver ? resolver(claim) : null;
}

/** The amount stored against an item (bound claim field or tracker entry). */
function storedAmount(item, claim) {
  const entry = (claim?.invoice_tracker?.items || {})[item.key] || {};
  const bound = item.bindings?.amount ? claim?.[item.bindings.amount] : null;
  if (item.bindings?.amount && isStored(bound)) return toNum(bound);
  return isStored(entry.amount) ? toNum(entry.amount) : null;
}

/** Split a total that had no workings of its own (a hand-entered amount). */
const splitGross = (total) => {
  const ex = round2(total / (1 + VAT_RATE));
  return { ex, vat: round2(total - ex) };
};

/**
 * Resolve an item's tracked values, reading bound claim fields where they exist.
 * `hasFiles` marks whether the item already has an uploaded file, which is what
 * makes a close-out document "received" even before a date is recorded.
 */
export function getInvoiceItemState(item, claim, hasFiles = false) {
  const entry = (claim?.invoice_tracker?.items || {})[item.key] || {};
  const b = item.bindings || {};
  const asDocument = isInvoiceDocument(item);
  // The fee this invoice bills was waived on the job — no fee on this job reads as
  // "not applicable" rather than as an invoice still to be chased. It is worked out
  // from the fee itself, so setting a fee again brings the invoice straight back.
  const noFee = !!item.noFeeSlot && noFeeOnJob(claim, item.noFeeSlot);

  // A document the system generates itself — the Final Purchase Order on a job the
  // customer is paying for privately — is satisfied by the record of what was
  // generated, not by a copy on file: there is nothing to upload, and it is green
  // from the moment the order exists.
  if (item.generatedBy === 'purchase_order') {
    const po = finalPurchaseOrder(claim);
    const figures = po ? purchaseOrderFigures(po) : null;
    return {
      amount: figures?.total ?? 0,
      ex: figures?.net ?? 0,
      vat: figures?.vat ?? 0,
      total: figures?.total ?? 0,
      derived: true,
      awaiting: false,
      hint: null,
      calculation: '',
      workings: figures
        ? [
          { label: 'Ex VAT', value: fmtGBP(figures.net) },
          { label: 'VAT (20%)', value: fmtGBP(figures.vat) },
          { label: 'Total inc VAT', value: fmtGBP(figures.total) },
        ]
        : [],
      purchaseOrder: po,
      date: po?.date || '',
      paid: false,
      paidDate: '',
      paidBy: '',
      received: !!po,
      copyAttached: !!po,
      dateRecordedNoCopy: false,
      reinvoice: null,
      awaitingCorrected: false,
      notApplicable: entry.not_applicable === true,
      notApplicableReason: entry.not_applicable_reason || '',
      invoiceNumber: po?.number || '',
      detailsSource: null,
      keptDetailsWithoutCopy: false,
      locked: false,
      adjusted: false,
      variance: null,
      requested: false,
      requestedAt: '',
      requestedFrom: 'accounts',
      reminderAt: '',
      reminderBy: '',
    };
  }
  const calc = resolveInvoiceAmount(item, claim);
  // A close-out document records the total read off it, which never counts as
  // money owed, but is what the authority is checked against.
  const stored = storedAmount(item, claim);

  const date = (b.date ? claim?.[b.date] : entry.date) || '';
  const paidDate = asDocument ? '' : ((b.paid_date ? claim?.[b.paid_date] : entry.paid_date) || '');

  let paid = false;
  if (!asDocument) {
    paid = b.paid ? claim?.[b.paid] === true : entry.paid === true;
    if (!b.paid && b.paid_date) paid = !!paidDate;
    if (item.status_field && claim?.[item.status_field] === item.paid_status) paid = true;
  }

  const awaiting = !!calc && calc.awaiting && stored === null;
  // A calculated invoice locks to the figure it was sent or received at, so a
  // later change to the job figures cannot move an invoice already gone out.
  const locked = !!calc && stored !== null && (!!date || paid);
  const adjusted = !!calc && stored !== null && !locked;
  const variance = !noFee && locked && !calc.awaiting && Math.abs(calc.amount - stored) >= 0.01
    ? {
      invoiced: stored,
      calculated: calc.amount,
      reason: item.varianceReason,
      // Our own invoices are locked at the figure they went out at, so their
      // warning says what moved underneath them. An invoice we received is simply
      // what the other party billed, so it reads as the amount it came in at
      // against the amount that was expected.
      text: item.direction === 'in'
        ? `Invoice is ${fmtGBP(round2(Math.abs(stored - calc.amount)))} ${stored < calc.amount ? 'less' : 'more'} than expected (calculated ${fmtGBP(calc.amount)}, invoiced ${fmtGBP(stored)})`
        : `${item.varianceReason} — calculated ${fmtGBP(calc.amount)}, invoiced ${fmtGBP(stored)}`,
    }
    : null;

  const amount = asDocument
    ? (stored !== null ? stored : 0)
    : (stored !== null ? stored : (calc?.amount ?? 0));
  const ex = asDocument
    ? (stored !== null ? (entry.ex != null ? toNum(entry.ex) : splitGross(stored).ex) : 0)
    : awaiting ? 0
      : stored !== null ? (entry.ex != null ? toNum(entry.ex) : splitGross(stored).ex)
        : calc?.ex ?? 0;
  const vat = asDocument
    ? (stored !== null ? (entry.vat != null ? toNum(entry.vat) : splitGross(stored).vat) : 0)
    : awaiting ? 0
      : stored !== null ? (entry.vat != null ? toNum(entry.vat) : splitGross(stored).vat)
        : calc?.vat ?? 0;

  const workings = calc?.workings?.length
    ? calc.workings
    : (amount > 0
      ? [
        { label: 'Amount entered (total inc VAT)', value: fmtGBP(amount) },
        { label: 'Ex VAT', value: fmtGBP(ex) },
        { label: 'VAT (20%)', value: fmtGBP(vat) },
      ]
      : []);

  return {
    amount,
    ex,
    vat,
    total: amount,
    derived: !!calc,
    awaiting,
    hint: calc?.hint || null,
    // How the amount adds up, in one line, where a working says more than the
    // rows do — our share of a total loss storage charge.
    calculation: calc?.calculation || '',
    workings,
    // An amount taken off after VAT: our part of the client's excess contribution on
    // the referral fee invoice. The ex VAT and VAT figures are the fee's own.
    deduction: calc?.deduction || 0,
    // The client's bank details are still to be added for a contribution we pay them.
    payeeMissing: !!calc?.payeeMissing,
    date,
    paid,
    paidDate,
    paidBy: entry.paid_by || '',
    // A close-out document is only received/sent once a copy is actually filed:
    // its date on its own is not enough.
    received: asDocument ? !!hasFiles : false,
    // The copy itself, on file. A raise or collect step finishes on this and
    // nothing else, and a paid invoice that is still missing it says so. A payment
    // with no invoice behind it (copyOptional) is never held up or chased for one.
    copyAttached: !!hasFiles || item.copyOptional === true,
    dateRecordedNoCopy: asDocument && !hasFiles && !!date,
    // A copy is on file but is waiting to be replaced by a corrected one: the
    // item stays amber until the corrected copy lands.
    reinvoice: entry.reinvoice_requested || null,
    awaitingCorrected: !!entry.reinvoice_requested,
    notApplicable: entry.not_applicable === true || noFee,
    notApplicableReason: noFee ? NO_FEE_REASON : entry.not_applicable_reason || '',
    // Set where the fee itself is what makes the invoice not applicable, so the card
    // offers no "mark as applicable" switch for something only the fee can change.
    noFee,
    invoiceNumber: entry.invoice_number || '',
    // The file the details were read from, and whether those details are still
    // recorded with no copy left behind them.
    detailsSource: entry.details_source || null,
    keptDetailsWithoutCopy: !asDocument && !!entry.details_source && !hasFiles,
    locked,
    adjusted,
    variance,
    requested: entry.requested === true,
    requestedAt: entry.requested_at || '',
    // Who the invoice was asked for from — accounts, or the referrer themselves:
    // kept on the item so every screen words the request, the chase and the
    // reminder the same way.
    requestedFrom: entry.requested_from || 'accounts',
    reminderAt: entry.reminder_sent_at || '',
    reminderBy: entry.reminder_by || '',
  };
}

/**
 * The word an item's own date reads as — on its row, its sheet, its pill and its
 * history entry. It is the item's own `dateLabel` where it sets one, because the
 * close-out papers that are merely addressed elsewhere (the repairer's Final Insurer
 * Invoice, and the Collection Note) are still copies we receive, and read Received
 * however the invoice they copy is addressed. Everything else: received for an
 * invoice that comes in to us, sent for one we raise ourselves.
 */
export const itemDateWord = (item) => item?.dateLabel || (item?.direction === 'in' ? 'Received' : 'Sent');

export function invoiceItemStatus(item, state) {
  if (state.notApplicable) return 'not_applicable';
  if (isInvoiceDocument(item)) {
    if (!state.received) return 'outstanding';
    return itemDateWord(item).toLowerCase();
  }
  if (state.paid) return 'paid';
  if (state.requested) return 'requested';
  if (state.amount > 0 || state.date) return itemDateWord(item).toLowerCase();
  return 'outstanding';
}

/** Whether an invoice is done: paid, or (for close-out paperwork) received. */
const isItemComplete = (item, state) =>
  state.notApplicable || (isInvoiceDocument(item) ? state.received : state.paid);

/**
 * Whether the invoice has been dealt with — requested from accounts, sent,
 * received, paid, or (for an invoice whose amount is typed in rather than
 * worked out) recorded at an amount. A calculated amount on its own is not
 * "dealt with": the invoice still has to go out.
 */
const isItemHandled = (item, state) =>
  isInvoiceDocument(item)
    ? state.received || !!state.date
    : state.paid || !!state.date || state.requested || (!state.derived && state.amount > 0);

/**
 * The copy mirror for a claim, built from its filed Invoice Documents: the items
 * holding a copy, and nothing for those that don't.
 */
export function invoiceCopyMap(files = []) {
  const map = {};
  for (const file of files) {
    if (isInvoiceDocKey(file?.item_key)) map[file.item_key.slice(INVOICE_FILE_PREFIX.length)] = true;
  }
  return map;
}

/** Whether two copy mirrors list the same invoices. */
export function sameInvoiceCopies(a, b) {
  const held = (map) => Object.keys(map || {}).filter((key) => map[key]).sort();
  const ours = held(a);
  const theirs = held(b);
  return ours.length === theirs.length && ours.every((key, i) => key === theirs[i]);
}

/**
 * "A copy is filed" for a claim whose documents aren't loaded, read from the mirror
 * the claim carries of them (invoice_copies). The claims list judges an invoice by
 * it exactly as the Financials screen judges it by the files themselves.
 */
export function claimCopyOnFile(claim) {
  const copies = claim?.invoice_copies || {};
  return (itemKey) => copies[itemKey] === true;
}

/**
 * Summary across the items visible on this claim.
 * `hasFile(itemKey)` reports whether an invoice item already holds a copy: the
 * claim's filed documents on the Financials screen, or the copy mirror recorded on
 * the claim itself everywhere else. Either way an invoice is only finished once its
 * copy is attached and it is paid, and anything still missing its copy is listed in
 * `copiesMissing`. `ignoreCopies` judges the invoices on their money and dates
 * alone, for readings that predate the mirror.
 */
export function computeInvoiceSummary(claim, ctx, hasFile = claimCopyOnFile(claim), { ignoreCopies = false } = {}) {
  const rows = INVOICE_ITEMS
    .filter((item) => isInvoiceItemVisible(item, ctx))
    // The item as it reads on this claim, so a credit repair job's final invoice is
    // named and addressed from the partner everywhere these rows are shown.
    .map((item) => claimInvoiceItem(item, claim))
    .map((item) => ({ item, state: getInvoiceItemState(item, claim, hasFile(item.key)) }));

  // Items this job no longer carries but which still hold something — a claim
  // switched to or from Total Loss, or to a job the customer pays for privately and
  // away from it again, keeps its files, figures and payments. What is looked for is
  // exactly that change: an item that would apply to this job with the one thing that
  // decides it turned round — its total-loss state the other way, and read as a job
  // the customer is not paying for privately — and which holds something recorded.
  // They take no part in the progress, the money or the queues.
  const otherReadings = [
    { ...ctx, totalLoss: !ctx.totalLoss, vatExcess: ctx.vatExcessHandled },
    { ...ctx, privatePaying: false },
    // Hire invoicing switched off again: anything already recorded against its
    // invoices is still shown rather than disappearing with the tick.
    { ...ctx, hire: true, hireSplit: true },
  ];
  const dormant = INVOICE_ITEMS
    .filter((item) => !isInvoiceItemVisible(item, ctx)
      && otherReadings.some((other) => isInvoiceItemVisible(item, other))
      && itemHasRecord(claim, item, hasFile))
    .map((item) => ({ item, state: getInvoiceItemState(item, claim, hasFile(item.key)) }));

  let complete = 0;
  let total = 0;
  let outstanding = 0;
  let owedToUs = 0;
  let weOwe = 0;
  let toCollect = 0;
  let toPay = 0;
  const copiesMissing = [];

  for (const { item, state } of rows) {
    // Recommended items are encouraged separately: they are left out of the
    // progress, of what is still outstanding and of what is owed or to pay, so a
    // missing Collection Note can never leave the job looking unfinished.
    if (state.notApplicable || isRecommendedItem(item)) continue;
    total += 1;

    // A copy on file: for a close-out document that is the whole of it, for an
    // invoice it is what the raise and collect steps finish on.
    const attached = isInvoiceDocument(item) ? state.received : state.copyAttached;
    if (!ignoreCopies && !attached) copiesMissing.push({ key: item.key, label: item.label });

    // Paid (or, for a document, received). A copy is part of being done: an invoice
    // without its copy is still outstanding, whichever screen is asking.
    const settled = isItemComplete(item, state);
    if (settled && (ignoreCopies || attached)) { complete += 1; continue; }

    outstanding += 1;
    if (isInvoiceDocument(item) || settled) continue;
    if (item.direction === 'out') {
      owedToUs += state.amount;
      toCollect += 1;
    } else {
      weOwe += state.amount;
      toPay += 1;
    }
  }

  return {
    rows,
    dormant,
    complete,
    total,
    outstanding,
    copiesMissing,
    owedToUs: round2(owedToUs),
    weOwe: round2(weOwe),
    // How many invoices the two totals above are still waiting on, counted off
    // the very rows those totals are made of — so the count and the money can
    // never disagree: every invoice paid reads 0, and the close-out paperwork
    // (never money) counts as neither.
    toCollect,
    toPay,
    allComplete: total > 0 && complete === total,
    missing: missingJobFigures(claim, ctx),
  };
}

/** Summary for the claims list, where the linked client isn't loaded. */
export function claimInvoiceSummary(claim) {
  return computeInvoiceSummary(claim, claimInvoiceContext(claim));
}

/**
 * The job figures this claim needs before its invoices can be raised. Only the
 * figures that apply to the claim's type and set-up are ever listed.
 */
export function missingJobFigures(claim, ctx) {
  const missing = [];
  // A total loss job has no repair cost to set: the storage charge read off its
  // Salvage Agent Invoice is the figure its invoicing stands on, and the invoice
  // that waits for it says so on its own card.
  if (!ctx.totalLoss && toNum(claim?.final_repair_cost) <= 0) {
    missing.push({ key: 'final_repair_cost', label: 'Final repair cost' });
  }

  // A second referrer's fee is needed wherever a second referrer is paying —
  // credit repair included — and is asked for like any other figure the invoices
  // are worked out from.
  // A fee deliberately waived — 0% or £0 — is set, not missing.
  if (ctx.secondReferrerEnabled && feeState(claim, 'second_referrer') === 'missing') {
    missing.push({ key: 'second_referrer_percent', label: 'Second referrer fee % (or fixed £ fee)' });
  }

  // Hire to be invoiced: the agreed day rate and the days hired are what its invoice
  // is worked out from — and the share, where the hire is split.
  if (ctx.hire) {
    const hire = hireSetup(claim);
    if (!(hire.dayRate > 0)) missing.push({ key: 'hire_day_rate', label: 'Hire day rate' });
    if (!(hire.days > 0)) missing.push({ key: 'hire_days', label: 'Hire days' });
    if (hire.splitParty !== 'None' && !(hireSplitNet(claim) > 0)) {
      missing.push({ key: 'hire_split_amount', label: `Hire ${hire.splitParty.toLowerCase()} share` });
    }
  }

  if (ctx.creditRepair) {
    const rates = claimLockedRates(claim);
    if (!claim?.hire_category) missing.push({ key: 'hire_category', label: 'Hire category' });
    if (!rates || rates.hireFee === null) missing.push({ key: 'hire_fee', label: 'Partner hire fee' });
    if (!rates || rates.commissionPercent === null) missing.push({ key: 'commission_percent', label: 'Partner commission %' });
    if (rates && !rates.commissionBasis) missing.push({ key: 'commission_basis', label: 'Commission basis (net or gross)' });
    return missing;
  }

  if (ctx.hasReferrer && feeState(claim, 'referrer') === 'missing') {
    missing.push({ key: 'percent_to_referrer', label: 'Referrer fee % (or fixed £ fee)' });
  }
  // The repairer is invoiced for our share of the storage on a total loss instead.
  if (!ctx.totalLoss && repairerReferralApplies(claim, ctx) && feeState(claim, 'repairer_referral') === 'missing') {
    missing.push({ key: 'referral_fee', label: 'Repairer referral fee (or fixed £ fee)' });
  }
  // Excess and VAT status only matter where we bill the customer's VAT and
  // excess — and a customer paying us privately has no policy excess to bill.
  if (ctx.vatExcess) {
    if (!claim?.client_vat_status || claim.client_vat_status === 'Unknown') {
      missing.push({ key: 'client_vat_status', label: 'Customer VAT status' });
    }
    if (!ctx.privatePaying && claim?.excess_tbc === true) {
      missing.push({ key: 'policy_excess', label: 'Policy excess (TBC on authority)' });
    } else if (!ctx.privatePaying && !isStored(claim?.policy_excess)) {
      missing.push({ key: 'policy_excess', label: 'Policy excess' });
    }
  }
  return missing;
}

/**
 * The claim's overall invoicing status, worked out from the invoices themselves:
 * it can never read "Invoiced" while invoices are still to be raised, copies are
 * still to be filed or figures are still missing.
 */
export function deriveInvoiceStatus(claim, hasFile = claimCopyOnFile(claim), { financialsView = false, ignoreCopies = false } = {}) {
  const ctx = claimInvoiceContext(claim);
  const summary = computeInvoiceSummary(claim, ctx, hasFile, { ignoreCopies });
  const rows = summary.rows.filter((r) => !r.state.notApplicable);

  if (rows.length === 0) return 'Not Applicable';
  if (summary.missing.length > 0) return 'Not Ready for Invoicing';

  // Overdue means one of our own invoices has gone out and is still unpaid past
  // the due date. The Final Insurer Invoice is the repairer's, not ours, so it takes no
  // part in this.
  const unpaidOut = rows.some(({ item, state }) =>
    !isInvoiceDocument(item) && item.direction === 'out' && !!state.date && !state.paid);
  const overdue = unpaidOut && !!claim?.invoice_due_date && claim.invoice_due_date < today();

  // An invoice that has been paid while its copy is still missing is not finished
  // work: the claim reads as pending, exactly as it does on its own Financials
  // screen, until the copy is filed.
  const paidWaitingCopy = !ignoreCopies && rows.some(({ item, state }) =>
    !isInvoiceDocument(item) && state.paid && !state.copyAttached);

  // The Financials screen reads the job's invoicing as one line of progress, so it
  // is never "Ready to invoice" or "Invoiced": it is finished only once every
  // applicable invoice is attached and paid — the Collection Note aside, which is
  // recommended rather than required. Short of that it reads "Pending invoices",
  // with what is missing listed beside it.
  if (financialsView) {
    if (summary.complete === summary.total) return 'Invoice Paid';
    return overdue ? 'Invoice Overdue' : 'Invoice Required - Pending';
  }

  if (summary.complete === summary.total) return 'Invoice Paid';

  // Only the invoices themselves decide whether the claim has been invoiced;
  // the close-out paperwork is tracked by the progress count.
  const invoices = rows.filter(({ item }) => !isInvoiceDocument(item));
  if (!invoices.some(({ item, state }) => isItemHandled(item, state))) return 'Ready to Invoice';
  if (invoices.some(({ item, state }) => !isItemHandled(item, state)) || paidWaitingCopy) {
    return 'Invoice Required - Pending';
  }

  return overdue ? 'Invoice Overdue' : 'Invoiced';
}

/**
 * Claims the old "Email Accounts" button marked Invoiced while their invoices
 * are still outstanding, or their figures are still missing. Listed for review —
 * never changed automatically.
 */
export function invoiceStatusNeedsReview(claim) {
  const stored = claim?.invoice_status;
  if (stored !== 'Invoiced' && stored !== 'Invoice Paid') return null;
  // Judged on the invoices' own money and dates, with the copies left out: this
  // review is about a status set before the claim mirrored its copies, and an
  // invoice that has been paid is invoiced, copy or no copy.
  const ctx = claimInvoiceContext(claim);
  const copies = claimCopyOnFile(claim);
  const derived = deriveInvoiceStatus(claim, copies, { ignoreCopies: true });
  if (derived === 'Invoiced' || derived === 'Invoice Paid') return null;
  return {
    stored,
    derived,
    outstanding: computeInvoiceSummary(claim, ctx, copies, { ignoreCopies: true }).outstanding,
  };
}

/**
 * Build the claim patch for a single change to one invoice item.
 * Bound values are written to their claim field; everything else is stored in
 * invoice_tracker.items so there is still only one place per value.
 * Amount and paid changes are ignored for close-out documents.
 */
export function buildInvoiceItemPatch(item, claim, changes, ctx) {
  const asDocument = isInvoiceDocument(item);
  const b = item.bindings || {};
  const source = claim.invoice_tracker || {};
  const items = { ...(source.items || {}) };
  const entry = { ...(items[item.key] || {}) };
  const patch = {};

  const write = (slot, value) => {
    if (b[slot]) patch[b[slot]] = value;
    else entry[slot] = value;
  };

  const has = (key) => Object.prototype.hasOwnProperty.call(changes, key);

  if (!asDocument && has('amount')) {
    const raw = changes.amount;
    const n = raw === '' || raw === null || raw === undefined ? null : Number(raw);
    write('amount', n === null || Number.isNaN(n) ? null : n);
    // A hand-entered amount has no workings of its own, so any split held from
    // the calculated figure is dropped and worked out from the new total.
    entry.ex = null;
    entry.vat = null;
  }

  // The split read off an invoice itself, kept alongside that invoice's total.
  if (!asDocument && has('ex')) {
    const n = changes.ex === '' || changes.ex === null || changes.ex === undefined ? null : Number(changes.ex);
    entry.ex = n === null || Number.isNaN(n) ? null : n;
  }
  if (!asDocument && has('vat')) {
    const n = changes.vat === '' || changes.vat === null || changes.vat === undefined ? null : Number(changes.vat);
    entry.vat = n === null || Number.isNaN(n) ? null : n;
  }

  // The invoice's own number, recorded against the item it belongs to.
  if (has('invoice_number')) {
    entry.invoice_number = changes.invoice_number || '';
  }

  if (has('date')) {
    write('date', changes.date || null);
    // Marking a calculated invoice as sent or received locks it to the figure it
    // goes out at, split and all, so its workings survive the lock.
    if (item.amountSource && changes.date && !isStored(getInvoiceItemState(item, claim).date) && storedAmount(item, claim) === null) {
      const calc = resolveInvoiceAmount(item, claim);
      if (calc && !calc.awaiting) {
        if (b.amount) patch[b.amount] = calc.amount;
        else entry.amount = calc.amount;
        entry.ex = calc.ex;
        entry.vat = calc.vat;
      }
    }
    // Keep the existing flags that mean the same thing in step with the date,
    // so the tracker and the Financials fields never disagree.
    if (!getInvoiceItemState(item, claim).paid) {
      if (item.date_flag) patch[item.date_flag] = !!changes.date;
      if (item.date_status_field && changes.date) {
        patch[item.date_status_field] = item.date_status_value;
      }
    }
  }

  // The paid date is asked for, never assumed: a payment is only recorded with
  // the date the money landed, and marking it unpaid clears that date again.
  if (!asDocument && has('paid')) {
    const paid = !!changes.paid;
    const current = getInvoiceItemState(item, claim);
    write('paid', paid);
    write('paid_date', paid ? (changes.paid_date || current.paidDate || null) : null);
    write('paid_by', paid ? (changes.paid_by || current.paidBy || '') : null);
    if (item.status_field) patch[item.status_field] = paid ? item.paid_status : item.unpaid_status;
  }

  if (!asDocument && has('paid_date')) {
    write('paid_date', changes.paid_date || null);
  }

  if (has('not_applicable')) {
    entry.not_applicable = !!changes.not_applicable;
    // A recommended item that won't be coming records why, so the reason sits on
    // its card and in the history; needing it again clears it.
    entry.not_applicable_reason = changes.not_applicable ? (changes.not_applicable_reason || null) : null;
  }

  // An insurer's invoice written in the client's name at their request: the flag and
  // the note saying who asked for it sit together on its entry, so the invoice reads
  // as the insurer's own from then on.
  if (has('addressed_to_client')) {
    entry.addressed_to_client = !!changes.addressed_to_client;
    entry.addressed_to_client_note = changes.addressed_to_client
      ? (changes.addressed_to_client_note || entry.addressed_to_client_note || '')
      : null;
  }

  items[item.key] = entry;
  return { patch: { ...patch, invoice_tracker: { ...source, items } } };
}

/**
 * Patch that records an invoice read off an uploaded document: its number and
 * figures, and the date that marks it received or sent — which locks the amount,
 * as it always has. The amount is written first, so the date locks the invoice's
 * own figure rather than the calculated one.
 *
 * `origin` is the file the details were read from, remembered against the item so
 * the copy behind a recorded invoice can always be pointed at later — and so
 * removing that copy can take the details with it. Where the invoice's total also
 * became the claim's final repair cost, the file that supplied it is remembered
 * the same way. Where the invoice total was left waiting on a corrected copy, the
 * re-invoice request is recorded against the item here too.
 */
export function buildInvoiceReviewPatch(item, claim, figures, origin) {
  const amountPatch = buildInvoiceItemPatch(item, claim, {
    amount: figures.amount_total,
    ex: figures.amount_ex_vat,
    vat: figures.vat_amount,
  }).patch;

  const withAmount = { ...claim, ...amountPatch };
  const date = figures.invoice_date || '';
  const datePatch = date ? buildInvoiceItemPatch(item, withAmount, { date }).patch : {};

  const source = datePatch.invoice_tracker || amountPatch.invoice_tracker || claim.invoice_tracker || {};
  const items = { ...(source.items || {}) };
  const entry = { ...(items[item.key] || {}) };
  entry.invoice_number = figures.invoice_number || '';
  // A close-out document's own figures are kept on its entry: they never count
  // as money owed, but the Final Insurer Invoice's total is what the authority is
  // checked against — and a corrected copy clears the request for one.
  if (isInvoiceDocument(item)) {
    const total = toNum(figures.amount_total);
    entry.amount = total === null ? null : round2(total);
    entry.ex = toNum(figures.amount_ex_vat);
    entry.vat = toNum(figures.vat_amount);
    entry.reinvoice_requested = origin?.reinvoice || null;
  }
  // The figures read off a copy beyond its own total — a salvage invoice's storage
  // charge, read separately from the admin charges beside it — are kept on its
  // entry, so the invoice worked out from them always has them to hand.
  const extra = {};
  for (const field of item.extraFigures || []) {
    const value = figures[field.key];
    if (isStored(value)) extra[field.key] = round2(toNum(value));
  }
  if (Object.keys(extra).length > 0) entry.figures = { ...(entry.figures || {}), ...extra };
  // An invoice the insurer had written in the client's name: recorded with the note
  // that says so, so every later reading of this invoice treats the whole of it as
  // the insurer's share.
  if (origin?.addressed_to_client) {
    entry.addressed_to_client = true;
    entry.addressed_to_client_note = origin.addressed_to_client;
  }
  if (origin?.file_url) {
    const at = new Date().toISOString();
    entry.details_source = {
      file_url: origin.file_url,
      file_name: origin.file_name || '',
      at,
    };
    if (origin.repair_cost) {
      entry.repair_cost_source = {
        file_url: origin.file_url,
        file_name: origin.file_name || '',
        amount: origin.repair_cost,
        at,
      };
    }
  }
  items[item.key] = entry;

  return { ...amountPatch, ...datePatch, invoice_tracker: { ...source, items } };
}

/**
 * Clear everything an item's details were read off the file being removed: the
 * amounts read from it and their split, its invoice number, the date it set and
 * the status that date drives, the reminder of where the details came from and
 * the amount lock the date created.
 *
 * What was never read off the invoice deliberately stays: a payment and an
 * accounts request are separate decisions, so undoing a payment still takes the
 * paid action. A final repair cost that came from this invoice is never moved
 * behind anyone's back either — it is left standing and flagged for checking, and
 * the claim's own invoicing status is worked out from the invoices as usual.
 */
export function buildInvoiceDetailsClearPatch(item, claim, { fileUrl, clearedBy } = {}) {
  const asDocument = isInvoiceDocument(item);
  const b = item.bindings || {};
  const source = claim.invoice_tracker || {};
  const items = { ...(source.items || {}) };
  const entry = { ...(items[item.key] || {}) };
  const state = getInvoiceItemState(item, claim);
  const calc = resolveInvoiceAmount(item, claim);
  const patch = {};
  const clearPoints = [];

  if (!asDocument && (entry.amount != null || entry.ex != null || entry.vat != null)) {
    entry.amount = null;
    entry.ex = null;
    entry.vat = null;
    clearPoints.push(calc && !calc.awaiting
      ? `the amount read from it, back to the calculated ${fmtGBP(calc.amount)}`
      : 'the amount read from it');
  }

  // A close-out document's own figures go with the details read off its copy,
  // and the authorised cost it recorded goes with them too.
  if (asDocument && (entry.amount != null || entry.ex != null || entry.vat != null || entry.figures)) {
    entry.amount = null;
    entry.ex = null;
    entry.vat = null;
    entry.figures = null;
    clearPoints.push('the figures read from it');
  }
  if (!asDocument && entry.figures) {
    entry.figures = null;
    clearPoints.push('the split figures read from it');
  }
  if (asDocument && item.readsAuthority && isStored(claim.authority_cost_gross)) {
    patch.authority_cost_gross = null;
    patch.authority_cost_net = null;
    clearPoints.push(`the authorised cost it recorded (${fmtGBP(toNum(claim.authority_cost_gross))})`);
  }
  if (entry.reinvoice_requested) {
    entry.reinvoice_requested = null;
    clearPoints.push('the re-invoice request left against it');
  }

  if (state.invoiceNumber) {
    entry.invoice_number = '';
    clearPoints.push(`the invoice number it recorded (${state.invoiceNumber})`);
  }
  if (state.locked) clearPoints.push('the amount lock, so the calculated figure shows again');

  if (state.date) {
    if (b.date) patch[b.date] = null;
    else entry.date = null;
    if (item.date_flag) patch[item.date_flag] = false;
    const dateWord = itemDateWord(item).toLowerCase();
    clearPoints.push(`the ${dateWord} date it set (${formatInvoiceDay(state.date)})`);
  }

  // A final repair cost read off this invoice stands, flagged rather than moved.
  const repairSource = entry.repair_cost_source || null;
  const repairCostFlagged = !!repairSource && (!fileUrl || repairSource.file_url === fileUrl);
  if (repairCostFlagged) {
    entry.repair_cost_source = null;
    entry.repair_cost_check = {
      reason: `Read from the ${item.label} copy that was removed`,
      amount: repairSource.amount,
      at: new Date().toISOString(),
      by: clearedBy || '',
    };
    clearPoints.push(`the final repair cost of ${fmtGBP(repairSource.amount)} left as it is and flagged for checking`);
  }

  // The record of where the details came from goes with them.
  entry.details_source = null;

  items[item.key] = entry;
  patch.invoice_tracker = { ...source, items };

  // The claim is invoiced once the Final Insurer Invoice is on file, so reverting that
  // date reverts the status it set — worked out from the invoices themselves.
  if (item.date_status_field && claim[item.date_status_field] === item.date_status_value) {
    patch[item.date_status_field] = deriveInvoiceStatus({ ...claim, ...patch });
    clearPoints.push('the invoiced status it set');
  }

  if (!state.paid) {
    clearPoints.push(state.requested
      ? 'put the item back to Requested, as it was'
      : 'put the item back to outstanding');
  }

  return { patch, clearPoints, repairCostFlagged };
}

/** Patch for tracker-level settings (the second-referrer switch and its name). */
export function buildTrackerMetaPatch(claim, changes) {
  const source = claim.invoice_tracker || {};
  return { invoice_tracker: { ...source, ...changes } };
}

/**
 * Patch that records (or clears) an accounts request for one invoice. Only that
 * invoice is touched — the claim's own invoice status is left alone.
 */
export function buildInvoiceRequestPatch(claim, itemKey, { requested, requested_at, requested_by, requested_from }) {
  const source = claim.invoice_tracker || {};
  const items = { ...(source.items || {}) };
  const entry = { ...(items[itemKey] || {}) };
  entry.requested = !!requested;
  entry.requested_at = requested ? (requested_at || new Date().toISOString()) : null;
  entry.requested_by = requested ? (requested_by || '') : null;
  entry.requested_from = requested ? (requested_from || entry.requested_from || 'accounts') : null;
  // A reminder belongs to the request it chased: undoing the request takes the
  // reminder with it rather than leaving a chase standing on its own.
  if (!requested) {
    entry.reminder_sent_at = null;
    entry.reminder_by = null;
  }
  items[itemKey] = entry;
  return { invoice_tracker: { ...source, items } };
}

/**
 * Patch that records a reminder sent after an invoice request — the chase itself,
 * kept on the item beside the request it chases.
 */
export function buildInvoiceReminderPatch(claim, itemKey, { reminder_sent_at, reminder_by }) {
  const source = claim.invoice_tracker || {};
  const items = { ...(source.items || {}) };
  const entry = { ...(items[itemKey] || {}) };
  entry.reminder_sent_at = reminder_sent_at || new Date().toISOString();
  entry.reminder_by = reminder_by || '';
  items[itemKey] = entry;
  return { invoice_tracker: { ...source, items } };
}

/**
 * Two invoice patches for one claim, written as one: where a single document is
 * filed against two invoices at once, each patch carries its own tracker entry, and
 * both are built from the claim as it stands — so applying them one after the other
 * would have the second drop what the first recorded. The entries are merged here
 * instead, with the claim's own fields from both, so nothing either patch wrote is
 * lost.
 */
export function mergeInvoicePatches(...patches) {
  const merged = { invoice_tracker: {} };
  for (const patch of patches) {
    if (!patch) continue;
    const { invoice_tracker: tracker, ...fields } = patch;
    merged.invoice_tracker = {
      ...merged.invoice_tracker,
      ...(tracker || {}),
      items: { ...(merged.invoice_tracker.items || {}), ...(tracker?.items || {}) },
    };
    Object.assign(merged, fields);
  }
  return merged;
}