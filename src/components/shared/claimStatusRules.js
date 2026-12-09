import { getClaimOutcome, CANCELLED_OUTCOME, TOTAL_LOSS_OUTCOME } from './claimOutcome';
import {
  EXTRA_STATUSES, INTERNAL_PHASES, RETIRED_STATUS_VALUES, SECONDARY_STATUSES, internalPhaseOf,
  journeyStatusNamesForOutcome,
} from './claimStatusV2';
import { claimCopyOnFile, claimInvoiceContext, computeInvoiceSummary, deriveInvoiceStatus } from './invoiceChecklist';

/**
 * The status rules: the system sets as much of a claim's status as it can from
 * what is already on the claim, so the three levels never drift or overlap.
 *
 *   Journey   moves on from the dates: booked in → on site → repairs complete →
 *             returned (or salvage collected on a write-off). Forward only.
 *   Internal  before repair, from the repairer, estimate and authority; after
 *             repair, from Financials. Intake statuses stay with the handler.
 *   Extra     clears itself when its issue is resolved, and never repeats the
 *             internal status.
 *
 * A status the person changed in the same save is never overridden. Every
 * automatic change is returned with its reason, so it can be shown in the history
 * as set by the system. job_status (the legacy copy of the journey) and
 * invoice_status (the claim's invoicing summary, read by the timers and chasers)
 * are kept in step here too.
 */

const REPAIR_RANK = {
  'Awaiting BID': 0, 'Booked In': 1, 'On-Site': 2, 'Awaiting Parts': 2.5,
  'Repairs Complete': 3, 'Returned to Customer': 4, 'Rectification': 5,
};
const TOTAL_LOSS_RANK = { 'Total Loss': 0, 'Salvage Collected': 1 };
const JOURNEY_DATES = ['booking_in_date', 'on_site_date', 'completion_date', 'hand_over_date', 'salvage_collected_date', 'rectification_hand_over_date'];
const PRE_REPAIR_FIELDS = ['bodyshop_id', 'estimate_completed', 'authority_received', 'final_authority_received', 'supplementary_estimate_completed', 'supplementary_authority_received', 'on_site_date'];
const PRE_RANK = { 'Awaiting Estimate': 1, 'Awaiting Authority': 2, 'Authorised': 3, 'Awaiting Sup Authority': 4, 'In Repair': 5 };
const POST_RANK = { 'Awaiting BLD Invoice': 0, 'Invoice Pending': 1, 'Invoiced': 2, 'File Complete': 3 };
const INTAKE = INTERNAL_PHASES.find((p) => p.id === 'intake').statuses;
const PRE = INTERNAL_PHASES.find((p) => p.id === 'pre_repair').statuses;
const BEFORE_REPAIR_EXTRAS = ['Awaiting Recovery', 'Awaiting Images from Client', 'Awaiting Engineer', 'Parts Ordered', 'Parts Delay'];

const blank = (v) => v === null || v === undefined || v === '';
const val = (v) => (blank(v) ? '' : String(v).trim());
const changed = (prev, next, field) => JSON.stringify(prev?.[field] ?? null) !== JSON.stringify(next?.[field] ?? null);
const anyChanged = (prev, next, fields) => fields.some((f) => changed(prev, next, f));

export const isRectificationOpen = (c) => (c?.journey_status || c?.job_status) === 'Rectification' && !c?.rectification_hand_over_date;

/** The vehicle has left the repairer: handed back on a repair, salvage collected on a write-off. */
export function isReleased(c) {
  if (!c) return false;
  if (getClaimOutcome(c) === TOTAL_LOSS_OUTCOME) return !!c.salvage_collected_date;
  return !!c.hand_over_date && !isRectificationOpen(c);
}

/** Has the claim any invoicing on file yet (so its invoicing can be read from Financials)? */
const hasInvoicingData = (c) => !!c?.invoice_sent_date || Object.keys(c?.invoice_tracker?.items || {}).length > 0;

/** The journey stage the dates say a claim has reached. */
export function journeyFromDates(c) {
  const outcome = getClaimOutcome(c);
  if (outcome === TOTAL_LOSS_OUTCOME) return c.salvage_collected_date ? 'Salvage Collected' : 'Total Loss';
  if (c.hand_over_date) return 'Returned to Customer';
  if (c.completion_date) return 'Repairs Complete';
  if (c.on_site_date) return 'On-Site';
  if (c.booking_in_date) return 'Booked In';
  return 'Awaiting BID';
}

/** The internal status before repair, from the repairer, estimate and authority. */
export function preRepairStatus(c) {
  const authorised = !!(c.authority_received || c.final_authority_received);
  const supPending = !!c.supplementary_estimate_completed && !c.supplementary_authority_received;
  if (authorised) {
    if (supPending) return 'Awaiting Sup Authority';
    // On site with the authority in: the repair is under way.
    return c.on_site_date ? 'In Repair' : 'Authorised';
  }
  if (c.estimate_completed) return 'Awaiting Authority';
  if (c.bodyshop_id) return 'Awaiting Estimate';
  return 'Waiting Repairer Allocation';
}

/** The internal status after repair, from Financials. */
export function postRepairStatus(c) {
  const copies = claimCopyOnFile(c);
  const summary = computeInvoiceSummary(c, claimInvoiceContext(c), copies);
  const repairerInvoice = summary.rows.find(({ item, state }) =>
    ['final_invoice', 'salvage_invoice_in'].includes(item.key) && !state.notApplicable);
  if (repairerInvoice && !repairerInvoice.state.date) return 'Awaiting BLD Invoice';
  const derived = deriveInvoiceStatus(c, copies);
  // Everything raised (paid or not) reads Invoiced: File Complete is never set by
  // the system, only by the handler closing the file.
  if (['Invoice Paid', 'Invoiced', 'Invoice Overdue'].includes(derived)) return 'Invoiced';
  return 'Invoice Pending';
}

/** Is this a value the internal status may hold now? */
export const isCurrentInternal = (v) => SECONDARY_STATUSES.includes(v);
export const isCurrentExtra = (v) => EXTRA_STATUSES.includes(v);

/**
 * The automatic changes for a claim being saved.
 *   prev  the claim as it was (or {} for a new claim)
 *   next  the claim as it will be, the person's own changes included
 * Returns { patch, changes }: the status fields to add to the save, and one
 * { field, from, to, reason } per automatic change.
 */
export function applyStatusRules(prev = {}, next = {}) {
  const patch = {};
  const changes = [];
  const set = (field, to, reason) => {
    const from = val(next[field]);
    const target = val(to);
    if (from === target) return;
    patch[field] = target || null;
    next = { ...next, [field]: target || null };
    changes.push({ field, from, to: target, reason });
  };
  const userSet = {
    journey: changed(prev, next, 'journey_status'),
    secondary: changed(prev, next, 'secondary_status'),
    tertiary: changed(prev, next, 'tertiary_status'),
  };

  // Stray spaces typed into a status (e.g. "Parts Delay ") are tidied first.
  for (const f of ['journey_status', 'secondary_status', 'tertiary_status']) {
    if (typeof next[f] === 'string' && next[f] !== next[f].trim()) {
      patch[f] = next[f].trim() || null;
      next = { ...next, [f]: patch[f] };
    }
  }

  const outcome = getClaimOutcome(next);

  // A cancelled job holds its outcome and nothing else.
  if (outcome === CANCELLED_OUTCOME) {
    if (next.journey_status) set('journey_status', '', 'Cancelled');
    if (next.secondary_status) set('secondary_status', '', 'Cancelled');
    if (next.tertiary_status) set('tertiary_status', '', 'Cancelled');
    if (next.job_status) set('job_status', '', 'Cancelled');
    return { patch, changes };
  }

  // The retired Claim Complete journey stage: the file is File Complete, and the
  // journey goes back to where the vehicle is (worked out from the dates below).
  if (val(next.journey_status) === 'Claim Complete') {
    if (val(next.secondary_status) !== 'File Complete') set('secondary_status', 'File Complete', 'Claim Complete is now File Complete');
    set('journey_status', journeyFromDates(next), 'Claim Complete is no longer a journey stage');
  }

  // ── Journey ──
  const journey = val(next.journey_status);
  const stages = journeyStatusNamesForOutcome(outcome);
  const rank = outcome === TOTAL_LOSS_OUTCOME ? TOTAL_LOSS_RANK : REPAIR_RANK;
  // A value that is not a stage of this journey is always put right, even if it
  // came in with the save (an import, an old form): the pickers only offer stages.
  const offJourney = journey && !stages.includes(journey);
  if (offJourney || !userSet.journey) {
    const target = journeyFromDates(next);
    const datesMoved = anyChanged(prev, next, JOURNEY_DATES);
    const settled = journey === 'Rectification';
    if (!journey || offJourney) {
      set('journey_status', target, journey ? `${journey} is not a stage of this journey` : 'No stage set');
    } else if (datesMoved && !settled && (rank[target] ?? -1) > (rank[journey] ?? -1)) {
      set('journey_status', target, 'From the dates on the claim');
    }
  }
  // The legacy copy of the journey, kept in step for older readers.
  if (val(next.job_status) !== val(next.journey_status)) set('job_status', next.journey_status, 'Kept in step with the journey');

  // ── Internal status ──
  // An extra status typed into the internal status (Awaiting Recovery, Awaiting
  // Liability…) moves across to the extra status, where it belongs; an internal
  // status that had been typed into the extra status swaps the other way.
  const typed = val(next.secondary_status);
  let swapped = false;
  if (typed && isCurrentExtra(typed)) {
    const currentExtra = val(next.tertiary_status);
    const swap = isCurrentInternal(currentExtra) ? currentExtra : '';
    swapped = !!swap;
    if (!currentExtra || !isCurrentExtra(currentExtra)) set('tertiary_status', typed, 'Moved from the internal status');
    set('secondary_status', swap, swap ? 'Swapped with the extra status' : `${typed} is an extra status`);
  }
  const secondary = val(next.secondary_status);
  const unknown = secondary && !isCurrentInternal(secondary);
  const movedAcross = !!typed && !secondary;
  // A status swapped across is the handler's own choice: it is kept as it is.
  // A file closed by hand (File Complete) is never moved by the system.
  const closedWithoutDate = val(next.secondary_status) === 'File Complete';
  // Back in for rectification: an old or unknown internal status reads as In Repair.
  if (isRectificationOpen(next) && unknown) set('secondary_status', 'In Repair', 'Back in for rectification');
  if ((!userSet.secondary || unknown || movedAcross) && !swapped && !closedWithoutDate && !isRectificationOpen(next)) {
    if (isReleased(next)) {
      // After repair: read from Financials, and only ever forward (a claim marked
      // Invoiced by hand is not put back to Invoice Pending).
      const target = postRepairStatus(next);
      const current = POST_RANK[secondary];
      if (current === undefined || POST_RANK[target] > current) set('secondary_status', target, 'From Financials');
    } else {
      const target = preRepairStatus(next);
      const phase = internalPhaseOf(secondary);
      const fieldsMoved = anyChanged(prev, next, PRE_REPAIR_FIELDS);
      const repairerRemoved = !!prev.bodyshop_id && !next.bodyshop_id;
      if (!secondary && !next.bodyshop_id && !next.estimate_completed) {
        set('secondary_status', 'New', 'New claim');
      } else if (unknown || !secondary) {
        set('secondary_status', target, unknown ? `${secondary} is no longer an internal status` : 'No internal status');
      } else if (phase === 'post_repair') {
        // An after-repair status on a claim with no hand-over date is left as it
        // is (the date is more likely missing than the status wrong); the
        // clean-up lists these so the date can be added.
      } else if (repairerRemoved && (PRE.includes(secondary) || secondary === 'In Repair')) {
        set('secondary_status', 'Waiting Repairer Allocation', 'Repairer removed');
      } else if (fieldsMoved && target !== 'Waiting Repairer Allocation') {
        const current = INTAKE.includes(secondary) || !secondary ? 0 : (PRE_RANK[secondary] ?? 0);
        // A supplementary estimate can arrive mid-repair (pausing In Repair), and its
        // authority puts the claim back to Authorised / In Repair.
        const supAnswered = secondary === 'Awaiting Sup Authority' && ['Authorised', 'In Repair'].includes(target);
        const supRaised = target === 'Awaiting Sup Authority' && changed(prev, next, 'supplementary_estimate_completed');
        if (PRE_RANK[target] > current || supAnswered || supRaised) {
          set('secondary_status', target, target === 'Awaiting Estimate' ? 'Repairer allocated'
            : target === 'Awaiting Authority' ? 'Estimate received'
              : target === 'Awaiting Sup Authority' ? 'Supplementary estimate received'
                : target === 'In Repair' ? (changed(prev, next, 'on_site_date') ? 'Vehicle on site' : 'Authority received')
                  : supAnswered ? 'Supplementary authority received' : 'Authority received');
        }
      }
    }
  }

  // ── Extra status ──
  const tertiary = val(next.tertiary_status);
  if (tertiary) {
    const mapped = RETIRED_STATUS_VALUES[tertiary];
    if (tertiary === val(next.secondary_status)) set('tertiary_status', '', 'Same as the internal status');
    else if (!userSet.tertiary || mapped || !isCurrentExtra(tertiary)) {
      const imagesAdded = (next.image_urls?.length || 0) > (prev.image_urls?.length || 0);
      if (mapped?.startsWith('extra:')) set('tertiary_status', mapped.slice(6), 'Renamed');
      else if (!isCurrentExtra(tertiary)) set('tertiary_status', '', `${tertiary} is not an extra status`);
      else if (['Parts Ordered', 'Parts Delay'].includes(tertiary) && next.all_parts_on_site) set('tertiary_status', '', 'All parts on site');
      else if (tertiary === 'Awaiting Recovery' && next.on_site_date) set('tertiary_status', '', 'Vehicle on site');
      else if (tertiary === 'Awaiting Images from Client' && imagesAdded) set('tertiary_status', '', 'Images added');
      else if (BEFORE_REPAIR_EXTRAS.includes(tertiary) && isReleased(next)) set('tertiary_status', '', 'Vehicle back with the customer');
    }
  }

  // ── Invoicing summary (read by the 48-hour timers and the chasers) ──
  if (hasInvoicingData(next)) {
    const derived = deriveInvoiceStatus(next);
    if (derived && val(next.invoice_status) !== derived) {
      patch.invoice_status = derived;
      next = { ...next, invoice_status: derived };
    }
  }

  // The File complete date: stamped when the file is closed, cleared if reopened.
  const fileComplete = val(next.secondary_status) === 'File Complete';
  if (fileComplete && !next.claim_complete_date) {
    patch.claim_complete_date = new Date().toISOString().slice(0, 10);
    next = { ...next, claim_complete_date: patch.claim_complete_date };
  } else if (!fileComplete && next.claim_complete_date && prev.secondary_status === 'File Complete') {
    patch.claim_complete_date = null;
    next = { ...next, claim_complete_date: null };
  }

  return { patch, changes };
}

/** True when the file looks ready to close: vehicle back and every invoice raised. */
export const suggestClaimComplete = (c) =>
  !!c && isReleased(c) && c.secondary_status === 'Invoiced';

/** A one-line description of the automatic changes, for the claim's history. */
export function describeAutoChanges(changes = []) {
  const label = { journey_status: 'Customer journey', secondary_status: 'Internal status', tertiary_status: 'Extra status' };
  return changes
    .filter((c) => label[c.field])
    .map((c) => `${label[c.field]}: ${c.from || 'none'} → ${c.to || 'none'} (${c.reason})`)
    .join(' · ');
}

/**
 * For a save that writes only some fields (a wizard step, a new claim, an
 * import): the partial update with whatever the status rules work out added.
 * `prev` is the claim as it stood ({} for a new claim).
 */
export function withStatusRules(prev, partial) {
  const { patch } = applyStatusRules(prev || {}, { ...(prev || {}), ...partial });
  return { ...partial, ...patch };
}

/**
 * For the one-off clean-up: what the rules would set on a claim as it stands,
 * reading it as though its dates, repairer, estimate and authority had just been
 * entered (so the journey catches up with its dates and the internal status with
 * the claim), while its statuses count as already there (so only values that are
 * behind, retired or on the wrong level are changed).
 */
export function cleanupStatusChanges(claim) {
  // A write-off typed into the internal or extra status on a claim still marked
  // as a repair: suggested as Potential Total Loss (kept on the repair journey,
  // so nothing is lost) for the reviewer to confirm.
  let base = claim;
  const outcomeHint = [claim.secondary_status, claim.tertiary_status].map(val)
    .find((v) => v === TOTAL_LOSS_OUTCOME || v === 'Potential Total Loss');
  const outcomeChange = outcomeHint && getClaimOutcome(claim) === 'Repair'
    ? { field: 'outcome', from: val(claim.outcome) || 'Repair', to: 'Potential Total Loss', reason: `The claim was marked "${outcomeHint}" in a status` }
    : null;
  if (outcomeChange) base = { ...claim, outcome: 'Potential Total Loss' };

  const prev = { ...base };
  for (const f of [...JOURNEY_DATES, ...PRE_REPAIR_FIELDS]) prev[f] = null;
  let result = applyStatusRules(prev, base);
  // An intake status a handler chose (waiting on a claim number, indemnity…) is
  // still true even though a repairer is on: the clean-up leaves it alone.
  const keepIntake = base.secondary_status && base.secondary_status !== 'New' && INTAKE.includes(base.secondary_status) && !isReleased(base);
  if (keepIntake && 'secondary_status' in result.patch && PRE.includes(result.patch.secondary_status)) {
    const patch = { ...result.patch };
    delete patch.secondary_status;
    result = { patch, changes: result.changes.filter((c) => c.field !== 'secondary_status') };
  }
  if (outcomeChange) {
    result = { patch: { outcome: 'Potential Total Loss', ...result.patch }, changes: [outcomeChange, ...result.changes] };
  }
  // Worth a look by hand: an after-repair status with no hand-over date.
  const after = { ...base, ...result.patch };
  const missingDate = getClaimOutcome(after) === TOTAL_LOSS_OUTCOME ? 'salvage collected' : 'hand-over';
  const journeyNow = val(after.journey_status);
  const flag = !isReleased(after) && getClaimOutcome(after) !== CANCELLED_OUTCOME
    ? (internalPhaseOf(val(after.secondary_status)) === 'post_repair'
      ? `Internal status is "${after.secondary_status}" but there is no ${missingDate} date`
      : journeyNow === 'Returned to Customer'
        ? `Journey is "${journeyNow}" but there is no ${missingDate} date`
        : null)
    : null;
  return { ...result, flag };
}
