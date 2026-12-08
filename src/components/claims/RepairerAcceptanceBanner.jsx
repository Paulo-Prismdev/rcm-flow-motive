import React, { useState } from 'react';
import { format } from 'date-fns';
import { AlertTriangle, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { askConfirm } from '@/lib/dialogs';

const today = () => new Date().toISOString().slice(0, 10);
const fmt = (d) => {
  try { return format(new Date(d), 'dd/MM/yyyy'); } catch { return d; }
};

/**
 * Whether the allocated repairer has accepted the job. A repairer on the portal
 * accepts it there; until repairers are on the portal (or when one confirms by
 * phone or email) an internal user records it here, with the date it was accepted.
 * onUpdate(patch) saves the patch onto the claim.
 */
export default function RepairerAcceptanceBanner({ claim, onUpdate, canEdit, currentUser }) {
  const [marking, setMarking] = useState(false);
  const [date, setDate] = useState(today());

  if (!claim?.bodyshop_id) return null;

  const accept = () => {
    onUpdate({
      repairer_accepted: true,
      repairer_accepted_date: date || today(),
      repairer_accepted_source: 'manual',
      repairer_accepted_by: currentUser?.display_name || currentUser?.full_name || currentUser?.email || '',
    });
    setMarking(false);
  };

  const undo = async () => {
    if (!(await askConfirm({ title: 'Mark as not yet accepted?', message: 'The claim goes back to awaiting the repairer\'s acceptance.', confirmLabel: 'Undo acceptance' }))) return;
    onUpdate({ repairer_accepted: false, repairer_accepted_date: null, repairer_accepted_source: null, repairer_accepted_by: null });
  };

  if (claim.repairer_accepted) {
    const how = claim.repairer_accepted_source === 'manual'
      ? `Recorded by ${claim.repairer_accepted_by || 'RCM'}`
      : claim.repairer_accepted_source === 'portal'
        ? 'Confirmed by the repairer on the portal'
        : 'Marked accepted (allocated before acceptance was tracked)';
    return (
      <div className="mb-4 p-3 rounded-lg border-2 border-success bg-success-bg flex items-center gap-3">
        <div className="w-5 h-5 rounded-full bg-success flex items-center justify-center flex-shrink-0">
          <Check className="w-3.5 h-3.5 text-white" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-medium text-success-fg">Repairer accepted</p>
          <p className="text-xs text-success-fg">
            {claim.repairer_accepted_date ? `Accepted on ${fmt(claim.repairer_accepted_date)}` : 'Accepted'} · {how}
          </p>
        </div>
        {canEdit && (
          <Button size="sm" variant="ghost" onClick={undo} className="text-success-fg">Undo</Button>
        )}
      </div>
    );
  }

  return (
    <div className="mb-4 p-3 rounded-lg border-2 border-warning bg-warning-bg">
      <div className="flex items-center gap-3">
        <AlertTriangle className="w-5 h-5 text-warning-fg flex-shrink-0" />
        <div className="flex-1 min-w-0">
          <p className="font-medium text-warning-fg">Awaiting repairer acceptance</p>
          <p className="text-xs text-warning-fg">The bodyshop has not yet confirmed they can handle this repair</p>
        </div>
        {canEdit && !marking && (
          <Button size="sm" onClick={() => { setDate(today()); setMarking(true); }}>Mark as accepted</Button>
        )}
      </div>
      {canEdit && marking && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-xs text-warning-fg">
            <span className="block mb-1">Date accepted</span>
            <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)}
              className="h-9 px-2 rounded-lg border border-input bg-card text-sm text-foreground" />
          </label>
          <Button size="sm" onClick={accept} disabled={!date}>Save</Button>
          <Button size="sm" variant="ghost" onClick={() => setMarking(false)}>Cancel</Button>
        </div>
      )}
    </div>
  );
}
