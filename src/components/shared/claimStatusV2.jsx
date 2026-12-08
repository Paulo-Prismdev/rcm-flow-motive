// ── Claim Status v2: three fields, plus the outcome ──
// 1. Claim Outcome (outcome) — single-select: Repair, Potential Total Loss, Total
//    Loss or Cancelled. What the claim IS, and the only thing that decides which
//    journey it runs. See claimOutcome.js.
// 2. Client Journey Status (journey_status) — single-select, dictates timeline
//    position. The STAGE the claim has reached, never an outcome.
// 3. Main internal status (secondary_status) — single-select, dictates the group
//    the job sits in on the table view. Internal only.
// 4. Additional internal status (tertiary_status) — single-select, extra
//    information only (no grouping/timeline effect). Internal only.
//
// Everything here is gated behind CLAIM_STATUS_V2_ENABLED. With the flag off, the app
// continues to use the legacy single flat status list (job_status / secondary_status).
// Flip this const to true to enable the new UI and migration tool against live data.
// Rollback = flip back to false. Legacy job_status is never overwritten by the v2 logic.
// Note: secondary_status is reused from the legacy schema (it was already a single string),
// so existing values carry over naturally as the v2 group status.


// 1a. The repair journey — the stages a repair passes through, in display order.
export const REPAIR_JOURNEY_STATUSES = [
  { name: 'Awaiting BID', color: 'blue', description: 'Received, waiting to be booked in with a repairer.' },
  { name: 'Booked In', color: 'indigo', description: 'A booking date is agreed with the repairer.' },
  { name: 'On-Site', color: 'cyan', description: 'The vehicle is with the repairer.' },
  { name: 'Awaiting Parts', color: 'amber', description: 'On site, held up waiting for parts.' },
  { name: 'Repairs Complete', color: 'green', description: 'The work is finished and the vehicle is ready to go back.' },
  { name: 'Returned to Customer', color: 'green', description: 'The vehicle is back with the customer.' },
  { name: 'Rectification', color: 'orange', description: 'Back in for rectification work on the original repair.' },
  { name: 'Claim Complete', color: 'green', description: 'Everything closed out: paperwork and invoicing done.' },
];

// 1b. The total loss journey — its own short run, never the repair stages.
export const TOTAL_LOSS_JOURNEY_STATUSES = [
  { name: 'Total Loss', color: 'gray', description: 'Write-off confirmed, with the salvage still to be collected.' },
  { name: 'Salvage Collected', color: 'purple', description: 'The salvage has been taken away. This is the day the job goes on the invoicing radar.' },
  { name: 'Claim Complete', color: 'green', description: 'Everything closed out: salvage paperwork and invoicing done.' },
];

// Every journey stage, either journey. Use journeyStatusesForOutcome when the
// list depends on what the claim is.
export const JOURNEY_STATUSES = [...REPAIR_JOURNEY_STATUSES, ...TOTAL_LOSS_JOURNEY_STATUSES];

/** The stages available for an outcome: the total loss run, or the repair run. */
export const journeyStatusesForOutcome = (outcome) =>
  (outcome === 'Total Loss' ? TOTAL_LOSS_JOURNEY_STATUSES : REPAIR_JOURNEY_STATUSES);

export const journeyStatusNamesForOutcome = (outcome) =>
  journeyStatusesForOutcome(outcome).map((s) => s.name);

const JOURNEY_BY_NAME = Object.fromEntries(JOURNEY_STATUSES.map((s) => [s.name, s]));

/** The one-line meaning of a journey stage, for the picker and the tooltips. */
export const getJourneyDescription = (name) => JOURNEY_BY_NAME[name]?.description || '';

// Colour lookup for journey statuses (reused by StatusBadge / table dots).
export const JOURNEY_COLOR_MAP = Object.fromEntries(JOURNEY_STATUSES.map((s) => [s.name, s.color]));
export const getJourneyColor = (name) => JOURNEY_COLOR_MAP[name];

// ── Next step ──
// The logical next stage from wherever the claim is. Where the job genuinely
// branches (a repair may need parts or may finish, a returned vehicle may need
// rectification) both readings are offered, primary one first.
const REPAIR_NEXT_STEPS = {
  'Awaiting BID': ['Booked In'],
  'Booked In': ['On-Site'],
  'On-Site': ['Awaiting Parts', 'Repairs Complete'],
  'Awaiting Parts': ['Repairs Complete'],
  'Repairs Complete': ['Returned to Customer'],
  'Returned to Customer': ['Claim Complete', 'Rectification'],
  'Rectification': ['Claim Complete'],
};

const TOTAL_LOSS_NEXT_STEPS = {
  'Total Loss': ['Salvage Collected'],
  'Salvage Collected': ['Claim Complete'],
};

/**
 * The stage(s) that logically follow the claim's current stage. Empty when the
 * journey has nowhere left to go (Claim Complete), or when the claim is
 * cancelled — there is no next step from a cancelled job.
 */
export function nextJourneySteps(journey, outcome) {
  if (outcome === 'Cancelled') return [];
  const steps = outcome === 'Total Loss' ? TOTAL_LOSS_NEXT_STEPS : REPAIR_NEXT_STEPS;
  if (!journey) {
    // Nothing recorded yet: offer the first stage of the claim's own journey.
    const first = journeyStatusesForOutcome(outcome)[0];
    return first ? [first.name] : [];
  }
  return steps[journey] || [];
}

// ── Internal statuses ──
// Main internal status (secondary_status): what the file is waiting on next. One
// list, in three phases. Most of it is set by the system (see claimStatusRules):
// only the intake statuses are picked by hand. Never a journey stage or an outcome
// (those have their own fields), and never one of the extra statuses below.
export const INTERNAL_PHASES = [
  {
    id: 'intake',
    label: 'Intake',
    hint: 'Before the job can be placed. Picked by hand, apart from Waiting Repairer Allocation.',
    statuses: ['New', 'Awaiting Claim Number', 'Waiting Indemnity Details', 'Awaiting Private Estimate', 'Waiting Repairer Allocation'],
  },
  {
    id: 'pre_repair',
    label: 'Before repair',
    hint: 'Set by the system from the repairer, estimate and authority on the claim.',
    statuses: ['Awaiting Estimate', 'Awaiting Authority', 'Awaiting Sup Authority', 'Authorised'],
  },
  {
    id: 'post_repair',
    label: 'After repair',
    hint: 'Set by the system from Financials once the vehicle is back.',
    statuses: ['Awaiting BLD Invoice', 'Invoice Pending', 'Invoiced', 'File Complete'],
  },
];

export const SECONDARY_STATUSES = INTERNAL_PHASES.flatMap((p) => p.statuses);

// Internal statuses the system sets. A handler can still pick one, but the system
// moves it on as the claim changes.
export const AUTO_INTERNAL_STATUSES = [
  'Waiting Repairer Allocation',
  ...INTERNAL_PHASES.find((p) => p.id === 'pre_repair').statuses,
  ...INTERNAL_PHASES.find((p) => p.id === 'post_repair').statuses,
];
export const isAutoInternalStatus = (name) => AUTO_INTERNAL_STATUSES.includes(name);

export const internalPhaseOf = (name) => INTERNAL_PHASES.find((p) => p.statuses.includes(name))?.id || null;

// Extra status (tertiary_status): a side issue running alongside the main line.
// Its own short list, never repeating the internal status, the journey or the
// outcome. Some clear themselves (see claimStatusRules).
export const EXTRA_STATUSES = [
  'Awaiting Recovery',
  'Awaiting Images from Client',
  'Awaiting Engineer',
  'Parts Ordered',
  'Parts Delay',
  'Awaiting Hire / Courtesy Car',
  'Awaiting Liability',
  'On Hold',
];
export const TERTIARY_STATUSES = EXTRA_STATUSES;

// One-line meaning of each status, used as the fallback when a status carries no
// description of its own in Settings → Status Management.
export const INTERNAL_STATUS_DESCRIPTIONS = {
  'New': 'Just received, nothing started yet.',
  'Awaiting Claim Number': 'Waiting on the insurer to issue the claim number.',
  'Waiting Indemnity Details': 'Waiting on the customer to complete the indemnity form.',
  'Awaiting Private Estimate': 'Waiting on the customer’s own estimate before we can move.',
  'Waiting Repairer Allocation': 'An approved repairer still has to be chosen. Set automatically while no repairer is on the claim.',
  'Awaiting Estimate': 'With the repairer, waiting on their estimate. Set automatically when a repairer is allocated.',
  'Awaiting Authority': 'Estimate in, waiting on authorisation. Set automatically when the estimate is received.',
  'Awaiting Sup Authority': 'Supplementary estimate in, waiting on its authority. Set automatically.',
  'Authorised': 'Authorised to repair. Set automatically when the authority is received; stays while the vehicle is repaired.',
  'Awaiting BLD Invoice': 'Vehicle back, waiting on the repairer’s invoice. Set automatically from Financials.',
  'Invoice Pending': 'Repairer’s invoice in, our invoices still to go out. Set automatically from Financials.',
  'Invoiced': 'All our invoices raised, waiting on payment. Set automatically from Financials.',
  'File Complete': 'Every invoice paid and filed. Set automatically from Financials.',
  'Awaiting Recovery': 'Waiting for the vehicle to be recovered. Clears itself when the vehicle is on site.',
  'Awaiting Images from Client': 'Waiting on photos from the customer. Clears itself when images are added.',
  'Awaiting Engineer': 'Waiting on an engineer to inspect the vehicle.',
  'Parts Ordered': 'Parts ordered, delivery awaited. Clears itself when all parts are on site.',
  'Parts Delay': 'Parts are delayed and the repair is held up. Clears itself when all parts are on site.',
  'Awaiting Hire / Courtesy Car': 'A hire or courtesy car still has to be arranged.',
  'Awaiting Liability': 'Waiting on liability to be agreed.',
  'On Hold': 'Paused for a reason given in the updates.',
};

export const getInternalStatusDescription = (name) => INTERNAL_STATUS_DESCRIPTIONS[name] || '';

// Internal statuses offered first in the picker at each stage. Only the ones a
// person sets matter here: the rest are set by the system.
const INTERNAL_STATUSES_BY_STAGE = {
  '': ['New', 'Awaiting Claim Number', 'Waiting Indemnity Details', 'Awaiting Private Estimate', 'Waiting Repairer Allocation'],
  'Awaiting BID': ['New', 'Awaiting Claim Number', 'Waiting Indemnity Details', 'Awaiting Private Estimate', 'Waiting Repairer Allocation', 'Awaiting Estimate'],
  'Booked In': ['Awaiting Estimate', 'Awaiting Authority', 'Authorised'],
  'On-Site': ['Awaiting Estimate', 'Awaiting Authority', 'Awaiting Sup Authority', 'Authorised'],
  'Awaiting Parts': ['Authorised', 'Awaiting Sup Authority'],
  'Repairs Complete': ['Authorised', 'Awaiting Sup Authority'],
  'Total Loss': ['Awaiting Authority', 'Authorised'],
};

/** Internal statuses worth offering first at this journey stage. */
export const suggestedInternalStatuses = (journey) => INTERNAL_STATUSES_BY_STAGE[journey || ''] || [];

/** Old values that used to sit in the internal or extra status, and where each belongs now. */
export const RETIRED_STATUS_VALUES = {
  // Journey stages: the journey says this.
  'On Site': 'journey', 'In Repair': 'journey', 'In Progress': 'journey', 'Booked In': 'journey',
  'Awaiting BID': 'journey', 'Awaiting Parts': 'journey', 'Repairs Complete': 'journey',
  'Quality Check': 'journey', 'Completed': 'journey', 'Placed With Repairer': 'journey',
  // Outcomes: the outcome says this.
  'Total Loss': 'outcome', 'Potential Total Loss': 'outcome', 'Cancelled': 'outcome', 'Closed': 'outcome',
  // Invoicing: Financials says this.
  'Awaiting Invoice for Credit Repair': 'financials',
  // Side issues: the extra status.
  'Placed, Awaiting Images': 'extra:Awaiting Images from Client',
  'Awaiting RCM to arrange Hire': 'extra:Awaiting Hire / Courtesy Car',
};

// ── Legacy journey values ──
// The three outcomes used to be journey values. They are migration relics now:
// kept so the migration tool and any record written before the split still read.
export const EXCEPTION_JOURNEY_STATUSES = ['Cancelled', 'Potential Total Loss', 'Total Loss'];

export const isExceptionJourney = (status) => EXCEPTION_JOURNEY_STATUSES.includes(status);

// Best-guess mapping from legacy flat status values to the new structure.
// Used to pre-fill the Migration Review tool. Admins correct per-claim before applying.
// Note: "Credit Hire" is removed entirely and is intentionally not mapped.
const MAP_JOURNEY = {
  'New': 'Awaiting BID',
  'Awaiting BID': 'Awaiting BID',
  'Booked In': 'Booked In',
  'On Site': 'On-Site',
  'On-Site': 'On-Site',
  'Awaiting Parts': 'Awaiting Parts',
  'In Progress': 'On-Site',
  'In Repair': 'On-Site',
  'Repairs Complete': 'Repairs Complete',
  'Completed': 'Returned to Customer',
  'Returned to Customer': 'Returned to Customer',
};

// Legacy outcome-ish values, now carried by the outcome field instead.
const MAP_OUTCOME = {
  'Cancelled': 'Cancelled',
  'Potential Total Loss': 'Potential Total Loss',
  'Total Loss': 'Total Loss',
  'Write Off': 'Total Loss',
  'Total Loss Only': 'Total Loss',
};

// Legacy secondary_status values that are valid v2 group statuses carry over directly.
// Unknown legacy values fall back to null (admin picks during review).
const MAP_SECONDARY = {
  'Awaiting Private Estimate': 'Awaiting Private Estimate',
  'Waiting Indemnity Details': 'Waiting Indemnity Details',
  'Waiting Repairer Allocation': 'Waiting Repairer Allocation',
  'Placed With Repairer': 'Placed With Repairer',
  'Awaiting Images': 'Awaiting Images from Client',
  'Awaiting Recovery': 'Awaiting Recovery',
  'Placed, Awaiting Images': 'Placed, Awaiting Images',
  'Awaiting Claim Number': 'Awaiting Claim Number',
  'Awaiting Estimate': 'Awaiting Estimate',
  'Awaiting Authority': 'Awaiting Authority',
  'Authorised': 'Authorised',
  'Awaiting Sup Authority': 'Awaiting Sup Authority',
  'Awaiting Engineer': 'Awaiting Engineer',
  'Parts Ordered': 'Parts Ordered',
  'Parts Delay': 'Parts Delay',
  'Quality Check': 'Quality Check',
  'Awaiting BLD Invoice': 'Awaiting BLD Invoice',
  'Invoice Pending': 'Invoice Pending',
  'Invoiced': 'Invoiced',
};

// Returns a suggested { outcome, journey_status, secondary_status, tertiary_status }
// for a legacy claim.
export function suggestMapping(claim) {
  const oldPrimary = (claim?.job_status || '').trim();
  const oldSecondary = (claim?.secondary_status || '').trim();

  const outcome = MAP_OUTCOME[oldPrimary] || claim?.outcome || 'Repair';
  const journey = MAP_JOURNEY[oldPrimary] || (oldPrimary && JOURNEY_STATUSES.some(s => s.name === oldPrimary) ? oldPrimary : null);
  let secondary = MAP_SECONDARY[oldSecondary] || (oldSecondary && SECONDARY_STATUSES.includes(oldSecondary) ? oldSecondary : null);
  // Legacy "In Repair" / "In Progress" primary statuses now map to journey
  // "On-Site" — carry the in-repair stage into the internal status.
  if (journey === 'On-Site' && !secondary && ['In Repair', 'In Progress'].includes(oldPrimary)) {
    secondary = 'In Repair';
  }
  // A cancellation or write-off leaves the stage unknown, so it is not invented.
  const resolvedJourney = outcome === 'Cancelled'
    ? (journey || null)
    : (outcome === 'Total Loss' ? 'Total Loss' : journey);

  return {
    outcome,
    journey_status: resolvedJourney,
    secondary_status: secondary,
    tertiary_status: null,
  };
}