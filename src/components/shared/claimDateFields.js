// The dates a claim carries, grouped as they appear on the claim, so the Repairs
// list can be filtered on any of them — not just the date it was received.
export const CLAIM_DATE_GROUPS = [
  {
    group: 'Claim',
    fields: [
      { key: 'created_date', label: 'Date created' },
      { key: 'date_received', label: 'Date received' },
      { key: 'loss_date', label: 'Date of loss' },
    ],
  },
  {
    group: 'Estimates & authority',
    fields: [
      { key: 'estimate_completed', label: 'Estimate completed' },
      { key: 'authority_received', label: 'Initial authority' },
      { key: 'supplementary_estimate_completed', label: 'Supplementary estimate' },
      { key: 'supplementary_authority_received', label: 'Supplementary authority' },
      { key: 'final_authority_received', label: 'Final authority' },
    ],
  },
  {
    group: 'Journey',
    fields: [
      { key: 'bs_instructed', label: 'Repairer instructed' },
      { key: 'booking_in_date', label: 'Booked in' },
      { key: 'on_site_date', label: 'On site' },
      { key: 'all_parts_on_site', label: 'All parts on site' },
      { key: 'completion_date', label: 'Repairs complete' },
      { key: 'hand_over_date', label: 'Returned to customer' },
      { key: 'rectification_booking_in_date', label: 'Rectification booked in' },
      { key: 'rectification_completion_date', label: 'Rectification complete' },
      { key: 'rectification_hand_over_date', label: 'Rectification handed over' },
      { key: 'ecd', label: 'Estimated completion' },
      { key: 'claim_complete_date', label: 'Claim complete' },
      { key: 'cancellation_date', label: 'Cancelled' },
    ],
  },
  {
    group: 'Total loss',
    fields: [
      { key: 'total_loss_marked_date', label: 'Marked total loss' },
      { key: 'salvage_collected_date', label: 'Salvage collected' },
    ],
  },
  {
    group: 'Invoicing',
    fields: [
      { key: 'invoice_received_repairer', label: 'Repairer invoice received' },
      { key: 'invoice_sent_referrer', label: 'Referrer invoiced' },
      { key: 'date_payment_in', label: 'Payment in' },
    ],
  },
];

export const CLAIM_DATE_FIELDS = CLAIM_DATE_GROUPS.flatMap((g) => g.fields);

/** The claim's date for one field, as YYYY-MM-DD, or '' when it isn't set. */
export function claimDateValue(claim, key) {
  const raw = claim?.[key];
  if (!raw) return '';
  return String(raw).slice(0, 10);
}

/** Whether the claim's date for this field falls inside the range (either end optional). */
export function matchesClaimDate(claim, key, from, to) {
  if (!from && !to) return true;
  const value = claimDateValue(claim, key);
  if (!value) return false;
  if (from && value < from) return false;
  if (to && value > to) return false;
  return true;
}