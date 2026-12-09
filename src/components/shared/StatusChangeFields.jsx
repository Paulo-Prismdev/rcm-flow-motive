import React from 'react';
import { ArrowRight } from 'lucide-react';
import {
  INTERNAL_PHASES,
  EXTRA_STATUSES,
  isAutoInternalStatus,
  journeyStatusesForOutcome,
  nextJourneySteps,
  suggestedInternalStatuses,
  getInternalStatusDescription,
} from './claimStatusV2';
import { OUTCOMES, CANCELLED_OUTCOME, getClaimOutcome, getOutcomeDescription } from './claimOutcome';
import { useStatusConfigs } from './StatusConfigContext';
import { completionBlockers, describeBlockers } from './keyDates';

// The claim status form: outcome, journey stage, then the two internal statuses.
// value: { outcome, journey, secondary, tertiary, on_site_date, hand_over_date,
//          completion_date, claim_complete_date, salvage_collected_date } —
// each '' means "no change / clear".
//
// The outcome decides which journey the stages are offered from, so a total loss
// is never offered the repair stages (and can therefore reach Claim Complete).
// Under the journey there is a one-click next step for wherever the claim has got
// to, and both internal pickers open with the statuses that read naturally at
// that stage, with the full list below so nothing is restricted.
//
// The internal status is picked from its three phases (Intake, Before repair,
// After repair) and the extra status from its own short list, so the two never
// overlap. Statuses the system sets itself are marked "auto": they can still be
// picked, but normally move on their own. Settings → Status Management can switch
// a status off or give it its own description; it cannot add names that would
// overlap another level.
export default function StatusChangeFields({ value, onChange, claim, flaggedCount = 0 }) {
  const { claimStatuses } = useStatusConfigs();
  const today = new Date().toISOString().split('T')[0];
  const onSiteDate = value?.on_site_date || claim?.on_site_date || today;
  const bookingDate = value?.booking_in_date || claim?.booking_in_date || today;
  const rectBookingDate = value?.rectification_booking_in_date || claim?.rectification_booking_in_date || today;
  const totalLossDate = value?.total_loss_marked_date || claim?.total_loss_marked_date || today;
  const completionDate = value?.completion_date || claim?.completion_date || today;
  const handOverDate = value?.hand_over_date || claim?.hand_over_date || today;
  const salvageDate = value?.salvage_collected_date || claim?.salvage_collected_date || today;

  const configured = React.useMemo(() => {
    return (claimStatuses || [])
      .filter(s => s.is_active !== false)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  }, [claimStatuses]);

  // A status switched off in Settings is not offered (unless the claim holds it).
  const switchedOff = React.useMemo(
    () => new Set((claimStatuses || []).filter(s => s.is_active === false).map(s => s.status_name)),
    [claimStatuses],
  );
  const offered = (name, current) => name === current || !switchedOff.has(name);

  // A configured status may carry its own description; the built-in meaning is
  // the fallback so every status explains itself.
  const describe = (name) =>
    configured.find(s => s.status_name === name)?.description || getInternalStatusDescription(name);

  const outcome = value?.outcome || getClaimOutcome(claim);
  // File Complete (closing the file) is offered only once every key date is in or
  // N/A, no update is flagged and Financials is complete.
  const alreadyComplete = claim?.secondary_status === 'File Complete';
  const blockers = alreadyComplete ? [] : completionBlockers({ ...claim, outcome }, { flaggedCount });
  const completeBlocked = blockers.length > 0;
  const isCancelled = outcome === CANCELLED_OUTCOME;
  const journeyStages = journeyStatusesForOutcome(outcome);
  const nextSteps = nextJourneySteps(value?.journey, outcome);

  const journeyLabelFor = (stage) => journeyStages.find(s => s.name === stage)?.description || '';

  // Prevent the two internal statuses from holding the same value — setting one
  // to match the other clears the opposite field.
  const set = (field, v) => {
    const next = { ...value, [field]: v };

    if (field === 'outcome') {
      const validStages = journeyStatusesForOutcome(v).map(s => s.name);
      if (v === CANCELLED_OUTCOME) {
        // A cancelled job is closed and nothing else: no journey stage, no
        // internal statuses and no key dates belong on it.
        next.journey = '';
        next.secondary = '';
        next.tertiary = '';
      } else if (v === 'Total Loss') {
        // A write-off starts its own journey at Total Loss.
        if (!validStages.includes(next.journey)) next.journey = 'Total Loss';
      } else if (next.journey && !validStages.includes(next.journey)) {
        // The stage belongs to the total loss journey — clear it to be set again.
        next.journey = '';
      }
      next.on_site_date = '';
      next.completion_date = '';
      next.hand_over_date = '';
      next.salvage_collected_date = '';
    }

    // Entering a stage that owns a date records that date; moving on clears the
    // ones that belong to another stage.
    if (field === 'journey') {
      next.booking_in_date = v === 'Booked In' ? bookingDate : '';
      next.rectification_booking_in_date = v === 'Rectification' ? rectBookingDate : '';
      next.total_loss_marked_date = v === 'Total Loss' ? totalLossDate : '';
      if (v === 'On-Site') {
        next.on_site_date = onSiteDate;
        next.completion_date = '';
        next.hand_over_date = '';
        next.salvage_collected_date = '';
      } else if (v === 'Repairs Complete') {
        next.completion_date = completionDate;
        next.on_site_date = '';
        next.hand_over_date = '';
        next.salvage_collected_date = '';
      } else if (v === 'Returned to Customer') {
        next.hand_over_date = handOverDate;
        next.on_site_date = '';
        next.completion_date = '';
        next.salvage_collected_date = '';
      } else if (v === 'Salvage Collected') {
        next.salvage_collected_date = salvageDate;
        next.on_site_date = '';
        next.completion_date = '';
        next.hand_over_date = '';
      } else {
        next.on_site_date = '';
        next.completion_date = '';
        next.hand_over_date = '';
        next.salvage_collected_date = '';
      }
    }
    onChange(next);
  };

  const selectCls = 'w-full px-3 py-2 text-sm bg-background border border-border rounded-lg';
  const labelCls = 'block text-xs text-muted-foreground mb-1';
  const hintCls = 'text-xs text-muted-foreground mt-0.5';

  const journeyValue = value?.journey || '';
  const suggested = suggestedInternalStatuses(journeyValue);
  const autoTag = (name) => (isAutoInternalStatus(name) ? ' (auto)' : '');
  const currentSecondary = value?.secondary || '';
  const currentTertiary = value?.tertiary || '';
  const knownInternal = INTERNAL_PHASES.some(p => p.statuses.includes(currentSecondary));

  const showOnSiteDate = journeyValue === 'On-Site';
  const showBookingDate = journeyValue === 'Booked In';
  const showRectBookingDate = journeyValue === 'Rectification';
  const showTotalLossDate = journeyValue === 'Total Loss';
  const showCompletionDate = journeyValue === 'Repairs Complete';
  const showHandOverDate = journeyValue === 'Returned to Customer';
  const showSalvageDate = journeyValue === 'Salvage Collected';

  const outcomeField = (
    <div>
      <label className={labelCls}>Outcome</label>
      <select value={outcome} onChange={(e) => set('outcome', e.target.value)} className={selectCls}>
        {OUTCOMES.map((o) => <option key={o.value} value={o.value}>{o.value}</option>)}
      </select>
      <p className={hintCls}>{getOutcomeDescription(outcome)}</p>
    </div>
  );

  // A cancelled job is closed: it holds the outcome alone, so there is no other
  // status to pick and no key date to record.
  if (isCancelled) {
    return (
      <div className="space-y-3">
        {outcomeField}
        <div className="rounded-lg border border-danger/30 bg-danger-bg px-3 py-2">
          <p className="text-xs text-danger-fg">
            A cancelled job is closed. It sits in Closed → Cancelled, with no customer journey stage,
            internal status or key dates — those are cleared when it is saved.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {outcomeField}

      <div>
        <label className={labelCls}>Customer Journey Status</label>
        <select value={journeyValue} onChange={(e) => set('journey', e.target.value)} className={selectCls}>
          <option value="">No journey status</option>
          {journeyStages.map((s) => (
            <option key={s.name} value={s.name}>{s.name}</option>
          ))}
          {/* A stage left over from the other journey (e.g. a salvage stage on a
              claim that is being switched back to a repair) stays visible so it
              is not silently replaced. */}
          {journeyValue && !journeyStages.some(s => s.name === journeyValue) && (
            <option value={journeyValue}>{journeyValue} (not on this journey)</option>
          )}
        </select>
        {journeyLabelFor(journeyValue) && <p className={hintCls}>{journeyLabelFor(journeyValue)}</p>}

        {nextSteps.length > 0 && (
          <div className="flex items-center gap-2 flex-wrap mt-2">
            <span className="text-xs text-muted-foreground">Next step:</span>
            {nextSteps.map((step, i) => (
              <button
                key={step}
                type="button"
                onClick={() => set('journey', step)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors ${
                  i === 0
                    ? 'border-primary text-primary hover:bg-primary/10'
                    : 'border-border text-muted-foreground hover:bg-muted'
                }`}
              >
                {step}
                {i === 0 && <ArrowRight className="w-3 h-3" />}
              </button>
            ))}
          </div>
        )}
      </div>

      {showBookingDate && (
        <div>
          <label className={labelCls}>Booking-In Date</label>
          <input type="date" value={bookingDate} onChange={(e) => onChange({ ...value, booking_in_date: e.target.value })} className={selectCls} />
          <p className={hintCls}>The date the vehicle is booked in with the repairer — recorded in Key Dates as Booking in (BID).</p>
        </div>
      )}
      {showTotalLossDate && (
        <div>
          <label className={labelCls}>Total Loss Confirmed Date</label>
          <input type="date" value={totalLossDate} onChange={(e) => onChange({ ...value, total_loss_marked_date: e.target.value })} className={selectCls} />
          <p className={hintCls}>The day the write-off was confirmed — recorded in Key Dates.</p>
        </div>
      )}
      {showRectBookingDate && (
        <div>
          <label className={labelCls}>Rectification Booking-In Date</label>
          <input type="date" value={rectBookingDate} onChange={(e) => onChange({ ...value, rectification_booking_in_date: e.target.value })} className={selectCls} />
          <p className={hintCls}>When the vehicle goes back in for rectification — recorded in Key Dates.</p>
        </div>
      )}
      {showOnSiteDate && (
        <div>
          <label className={labelCls}>On-Site Date</label>
          <input type="date" value={onSiteDate} onChange={(e) => onChange({ ...value, on_site_date: e.target.value })} className={selectCls} />
          <p className={hintCls}>Recorded in Key Dates as the on-site date.</p>
        </div>
      )}
      {showCompletionDate && (
        <div>
          <label className={labelCls}>Completion Date</label>
          <input type="date" value={completionDate} onChange={(e) => onChange({ ...value, completion_date: e.target.value })} className={selectCls} />
          <p className={hintCls}>Repairs complete — recorded in Key Dates as the completion date.</p>
        </div>
      )}
      {showHandOverDate && (
        <div>
          <label className={labelCls}>Hand-Over Date</label>
          <input type="date" value={handOverDate} onChange={(e) => onChange({ ...value, hand_over_date: e.target.value })} className={selectCls} />
          <p className={hintCls}>Vehicle handed back to customer — recorded in Key Dates.</p>
        </div>
      )}
      {showSalvageDate && (
        <div>
          <label className={labelCls}>Salvage Collected Date</label>
          <input type="date" value={salvageDate} onChange={(e) => onChange({ ...value, salvage_collected_date: e.target.value })} className={selectCls} />
          <p className={hintCls}>The day the salvage was collected — this is what the job's invoicing is chased from.</p>
        </div>
      )}

      <div>
        <label className={labelCls}>Internal status (groups the claim on the Repairs list)</label>
        <select value={currentSecondary} onChange={(e) => set('secondary', e.target.value)} className={selectCls}>
          <option value="">No internal status</option>
          {currentSecondary && !knownInternal && <option value={currentSecondary}>{currentSecondary} (retired)</option>}
          {INTERNAL_PHASES.map(phase => (
            <optgroup key={phase.id} label={phase.label}>
              {phase.statuses.filter(n => offered(n, currentSecondary)).map(n => (
                <option key={n} value={n} disabled={n === 'File Complete' && completeBlocked}>
                  {suggested.includes(n) ? '★ ' : ''}{n}{autoTag(n)}{n === 'File Complete' && completeBlocked ? ' (not ready to close)' : ''}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <p className={hintCls}>
          {currentSecondary ? describe(currentSecondary) : ''}
          {currentSecondary && isAutoInternalStatus(currentSecondary) ? ' Set automatically from the claim — you only need to change it to correct it.' : ''}
        </p>
        {completeBlocked && ['Returned to Customer', 'Salvage Collected'].includes(journeyValue) && (
          <p className="text-xs text-warning-fg mt-1">Not ready to mark File Complete — still needed: {describeBlockers(blockers)}.</p>
        )}
      </div>

      <div>
        <label className={labelCls}>Extra status (a temporary blocker on top of the internal status)</label>
        <select value={currentTertiary} onChange={(e) => set('tertiary', e.target.value)} className={selectCls}>
          <option value="">No extra status</option>
          {currentTertiary && !EXTRA_STATUSES.includes(currentTertiary) && <option value={currentTertiary}>{currentTertiary} (retired)</option>}
          {EXTRA_STATUSES.filter(n => offered(n, currentTertiary)).map(n => <option key={n} value={n}>{n}</option>)}
        </select>
        {currentTertiary && <p className={hintCls}>{describe(currentTertiary)}</p>}
      </div>
    </div>
  );
}