// Shared claim grouping — the Repairs list, the portals, the dashboard and the
// reports all group claims with getGroupKey below.

import { INTERNAL_PHASES, JOURNEY_STATUSES, getJourneyColor, isExceptionJourney } from './claimStatusV2';
import { isCancelledClaim, getClaimOutcome } from './claimOutcome';

const STATUS_COLORS = {
  blue: '#3b82f6', green: '#22c55e', orange: '#f97316',
  red: '#ef4444', purple: '#a855f7', yellow: '#eab308',
  gray: '#6b7280', cyan: '#06b6d4', indigo: '#6366f1', amber: '#f59e0b',
};

// The one grouping used by the Repairs list, the portals, the dashboard and
// reports, so a claim sits in the same place everywhere:
//   Cancelled / Claim Complete      → closed
//   Rectification                   → its own group
//   internal status New             → New
//   vehicle on site (dates)         → On Site
//   back with the customer          → its after-repair internal status
//                                     (Awaiting BLD Invoice … File Complete)
//   total loss                      → Total Loss
//   otherwise                       → the journey stage
export function getGroupKey(c) {
  const journey = c.journey_status || c.job_status;
  if (isCancelledClaim(c)) return 'Cancelled';
  // Finished work has one group: File Complete. A claim closed at the Claim
  // Complete journey stage sits there too, so the two never show as separate groups.
  if (journey === 'Claim Complete') return 'File Complete';
  if (journey === 'Rectification') return 'Rectification';
  if (c.secondary_status === 'New') return 'New';
  // On site until the vehicle leaves: handed back on a repair, or collected as
  // salvage on a write-off.
  if (c.on_site_date && !c.hand_over_date && !c.salvage_collected_date) return 'On Site';
  if (journey === 'On-Site') return 'On Site';
  if (c.secondary_status === 'File Complete' && journey !== 'Rectification') return 'File Complete';
  if (journey === 'Returned to Customer' || journey === 'Salvage Collected') {
    return POST_REPAIR_GROUPS.includes(c.secondary_status) ? c.secondary_status : 'Awaiting BLD Invoice';
  }
  if (getClaimOutcome(c) === 'Total Loss' || journey === 'Total Loss') return 'Total Loss';
  if (journey && !isExceptionJourney(journey)) return journey;
  return 'New';
}

const POST_REPAIR_GROUPS = INTERNAL_PHASES.find((p) => p.id === 'post_repair')?.statuses || [];

// Group headers in order. Closed groups (Claim Complete, Cancelled) come last.
// File Complete (every invoice paid and filed) is finished work too, so it sits
// with the closed claims whether or not the journey has been moved to Claim Complete.
export const CLOSED_GROUPS = ['File Complete', 'Cancelled'];
export const GROUP_STATUSES = [
  'New',
  'Awaiting BID',
  'Booked In',
  'On Site',
  'Awaiting Parts',
  'Repairs Complete',
  'Total Loss',
  ...POST_REPAIR_GROUPS.filter((g) => !CLOSED_GROUPS.includes(g)),
  'Rectification',
  ...CLOSED_GROUPS,
];
export const OPEN_GROUP_STATUSES = GROUP_STATUSES.filter((g) => !CLOSED_GROUPS.includes(g));

// Kept for older callers: the group list no longer takes custom statuses (a
// status name can only belong to one level, so there is nothing to add).
export function buildGroupStatuses() {
  return GROUP_STATUSES;
}

// Dot colour for a group header. statusConfigs is the ClaimStatusConfig list
// (optional) — used to resolve per-status colours, falling back to journey
// colours then gray.
export function getStatusDot(statusName, statusConfigs) {
  if (statusName === 'Awaiting BID') return STATUS_COLORS.indigo;
  if (statusName === 'On Site') return STATUS_COLORS.cyan;
  if (statusName === 'Cancelled') return STATUS_COLORS.red;
  if (statusName === 'Total Loss') return STATUS_COLORS.orange;
  if (statusName === 'File Complete') return STATUS_COLORS.green;
  const cfg = statusConfigs?.find((s) => s.status_name === statusName);
  return STATUS_COLORS[cfg?.color] || STATUS_COLORS[getJourneyColor(statusName)] || '#6b7280';
}

// ── Journey-status grouping (simplified for external portals) ──
// External users (Referrer / Client) only need to see which Journey Status a
// claim is in — no secondary-status or on-site special-casing.

// Ordered list of journey status names (from JOURNEY_STATUSES).
export const JOURNEY_GROUP_STATUSES = JOURNEY_STATUSES.map((s) => s.name);

// Group key = journey status only, with a sensible fallback.
export function getJourneyGroupKey(c) {
  return c.journey_status || c.job_status || 'New';
}

// Dot colour for a journey-status group header.
export function getJourneyStatusDot(statusName) {
  return STATUS_COLORS[getJourneyColor(statusName)] || '#6b7280';
}