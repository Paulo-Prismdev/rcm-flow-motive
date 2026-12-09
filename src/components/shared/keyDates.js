// Which key dates a claim needs, worked out from what kind of claim it is.
//
//   Repair                 estimate → authority (supplementary only when there is a
//                          supplementary estimate) → final authority → bodyshop
//                          instructed → booking in → on site → completed → handed back
//   Paying privately       as a repair, with no insurer authorities
//   Total loss             estimate → total loss marked → salvage, which is either
//                          collected by the salvage agent or retained by the client
//   Potential total loss   as a repair, but it cannot be completed until the
//                          outcome is decided
//   Cancelled              nothing
//   Rectification          its own booking in, completed and handed back
//
// A date that does not apply to this job can be marked N/A (held in
// key_dates_na).
//
// A claim is finished by setting its internal status to File Complete, by hand.
// That is refused while (completionBlockers):
//   - any required key date is blank and not marked N/A
//   - any update on the claim is flagged (starred)
//   - Financials is not complete: figures missing, or an invoice still to be
//     sent, received or paid (with its copy on file)
// The Claim complete date is stamped when the file is completed.

import { getClaimOutcome, CANCELLED_OUTCOME, TOTAL_LOSS_OUTCOME, POTENTIAL_TOTAL_LOSS_OUTCOME } from './claimOutcome';
import { computeInvoiceSummary, claimInvoiceContext } from './invoiceChecklist';

export const SALVAGE_AGENT = 'Collected by salvage agent';
export const SALVAGE_CLIENT = 'Retained by client';
export const SALVAGE_OPTIONS = [SALVAGE_AGENT, SALVAGE_CLIENT];

const PRIVATE_TYPES = ['Paying Privately', '3rd Party Paying Privately'];
const blank = (v) => v === null || v === undefined || v === '';

export const isKeyDateNA = (claim, key) => claim?.key_dates_na?.[key] === true;
export const clientRetainedSalvage = (claim) => claim?.salvage_disposition === SALVAGE_CLIENT;

const isRectification = (c) =>
  (c?.journey_status || c?.job_status) === 'Rectification'
  || ['rectification_booking_in_date', 'rectification_completion_date', 'rectification_hand_over_date'].some((k) => !blank(c?.[k]));

/**
 * Every key date for this claim, in screen order:
 * { key, label, card, required, canNA, hint? }. Dates that do not belong on this
 * kind of claim are left out altogether.
 */
export function keyDateDefs(claim) {
  const c = claim || {};
  const outcome = getClaimOutcome(c);
  const totalLoss = outcome === TOTAL_LOSS_OUTCOME;
  const privatePaying = PRIVATE_TYPES.includes(c.claim_type);
  const cancelled = outcome === CANCELLED_OUTCOME;
  const req = !cancelled;
  const hasSupEstimate = !blank(c.supplementary_estimate_completed);
  const defs = [];
  const add = (card, key, label, required, extra = {}) => defs.push({ card, key, label, required: req && required, canNA: true, ...extra });

  // Estimate & authority
  add('Estimate & authority', 'estimate_completed', 'Estimate completed', true);
  if (!totalLoss) {
    add('Estimate & authority', 'supplementary_estimate_completed', 'Supplementary estimate', false, { canNA: false, hint: 'Only if there is one' });
    if (!privatePaying) {
      add('Estimate & authority', 'authority_received', 'Authority received', true);
      if (hasSupEstimate || !blank(c.supplementary_authority_received)) {
        add('Estimate & authority', 'supplementary_authority_received', 'Supplementary authority', hasSupEstimate);
      }
      add('Estimate & authority', 'final_authority_received', 'Final authority', true);
    }
  }

  // Repair / vehicle
  const vehicleCard = totalLoss ? 'Vehicle & salvage' : 'Repair';
  add(vehicleCard, 'bs_instructed', 'Bodyshop instructed', !totalLoss);
  add(vehicleCard, 'booking_in_date', 'Booking in (BID)', !totalLoss);
  add(vehicleCard, 'on_site_date', 'On site', !totalLoss);
  if (totalLoss) {
    add(vehicleCard, 'total_loss_marked_date', 'Total loss confirmed', true);
    defs.push({ card: vehicleCard, key: 'salvage_disposition', label: 'Salvage', required: req, canNA: false, kind: 'salvage' });
    add(vehicleCard, 'salvage_collected_date', clientRetainedSalvage(c) ? 'Date retained by client' : 'Salvage collected', true, { canNA: false });
  } else {
    add(vehicleCard, 'ecd', 'Est. completion (ECD)', false, { canNA: false });
    add(vehicleCard, 'completion_date', 'Repair completed', true);
    add(vehicleCard, 'hand_over_date', 'Handed back', true, { canNA: false });
  }

  // Rectification
  if (isRectification(c) && !totalLoss) {
    add('Rectification', 'rectification_booking_in_date', 'Booking in', true);
    add('Rectification', 'rectification_completion_date', 'Completed', true, { canNA: false });
    add('Rectification', 'rectification_hand_over_date', 'Handed back', true, { canNA: false });
  }

  // Claim
  add('Claim', 'date_received', 'Date received', true, { canNA: false });
  defs.push({ card: 'Claim', key: 'claim_complete_date', label: 'File complete', required: false, canNA: false, kind: 'complete' });
  return defs;
}

const isSatisfied = (claim, def) => {
  if (def.kind === 'salvage') return !blank(claim?.salvage_disposition);
  return !blank(claim?.[def.key]) || (def.canNA && isKeyDateNA(claim, def.key));
};

/** What Financials still needs before the file can be completed. */
export function financialsBlockers(claim) {
  try {
    const summary = computeInvoiceSummary(claim, claimInvoiceContext(claim));
    const out = [];
    if (summary.missing?.length) {
      out.push({ key: 'financials_figures', label: `Financials figures missing (${summary.missing.map((m) => m.label).join(', ')})` });
    }
    if (summary.outstanding > 0) {
      out.push({ key: 'financials_invoices', label: `${summary.outstanding} invoice${summary.outstanding === 1 ? '' : 's'} still to be sent, received or paid in Financials` });
    }
    return out;
  } catch {
    return [{ key: 'financials', label: 'Financials could not be checked' }];
  }
}

/**
 * What stops this claim being completed (set to File Complete).
 * flaggedCount: how many updates on the claim are flagged (starred), when known.
 * Returns [{ key, label }]; empty when the claim can be completed.
 */
export function completionBlockers(claim, { flaggedCount = 0 } = {}) {
  const c = claim || {};
  const outcome = getClaimOutcome(c);
  if (outcome === CANCELLED_OUTCOME) return [];
  const out = keyDateDefs(c)
    .filter((d) => d.required && !isSatisfied(c, d))
    .map((d) => ({ key: d.key, label: d.label }));
  if (outcome === POTENTIAL_TOTAL_LOSS_OUTCOME) out.unshift({ key: 'outcome', label: 'Outcome (repair or total loss) still to be decided' });
  if (flaggedCount > 0) out.push({ key: 'flagged', label: `${flaggedCount} flagged update${flaggedCount === 1 ? '' : 's'} to resolve` });
  out.push(...financialsBlockers(c));
  return out;
}

/** How many top-level updates in a list are flagged (starred). */
export const countFlagged = (updates) => (updates || []).filter((u) => u.starred && !u.parent_update_id).length;

export const canCompleteClaim = (claim) => completionBlockers(claim).length === 0;

/** One readable line listing what is still needed. */
export function describeBlockers(blockers) {
  if (!blockers.length) return '';
  const names = blockers.map((b) => b.label);
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** Is this save completing the file (moving it to File Complete) where it was not before? */
export function completesClaim(prev, next) {
  return next?.secondary_status === 'File Complete' && prev?.secondary_status !== 'File Complete';
}
