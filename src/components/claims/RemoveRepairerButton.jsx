import React, { useState } from 'react';
import { UserX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { base44 } from '@/api/base44Client';
import { logActivity } from '@/components/shared/useActivityLogger';

/**
 * Takes the allocated repairer off the claim, with a reason. The reason is
 * logged in the claim's updates and history; the claim goes back to Waiting
 * Repairer Allocation (the status rules do that when the repairer is removed).
 * onRemove(patch) saves the patch onto the claim.
 */
export default function RemoveRepairerButton({ claim, currentUser, onRemove }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  if (!claim?.bodyshop_id) return null;

  const who = currentUser?.display_name || currentUser?.full_name || currentUser?.email || 'RCM';

  const remove = async () => {
    const why = reason.trim();
    if (!why) return;
    setSaving(true);
    try {
      await logActivity({
        parentId: claim.id,
        parentType: 'Claim',
        action: 'Repairer Unallocated',
        fieldName: 'bodyshop_id',
        oldValue: claim.bodyshop || 'Allocated repairer',
        newValue: 'Unassigned',
        description: `Repairer removed (${claim.bodyshop || 'repairer'}). Reason: ${why}`,
      });
      await base44.entities.ClaimUpdate.create({
        claim_id: claim.id,
        update_type: 'Bodyshop Communication',
        direction: 'Outgoing',
        description: `${claim.bodyshop || 'Repairer'} removed from the job by ${who}. Reason: ${why}`,
      }).catch(() => {});
      await onRemove({
        bodyshop: null,
        bodyshop_id: null,
        bodyshop_email: null,
        bs_instructed: null,
        repairer_accepted: false,
        repairer_accepted_date: null,
        repairer_accepted_source: null,
        repairer_accepted_by: null,
        instruction_pdf_url: null,
        latest_update: `Repairer removed by ${who}. Reason: ${why}`,
      });
      setOpen(false);
      setReason('');
    } finally {
      setSaving(false);
    }
  };

  if (!open) {
    return (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} className="gap-2 text-danger-fg">
        <UserX className="w-4 h-4" /> Remove repairer
      </Button>
    );
  }

  return (
    <div className="w-full mt-3 p-3 rounded-lg border border-danger/30 bg-danger-bg space-y-2">
      <p className="text-sm font-medium text-danger-fg">Remove {claim.bodyshop || 'this repairer'} from the job?</p>
      <textarea
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        rows={2}
        autoFocus
        placeholder="Reason (e.g. repairer declined, too far, customer's choice)…"
        className="w-full px-3 py-2 text-sm rounded-lg border border-input bg-card text-foreground"
      />
      <div className="flex items-center gap-2">
        <Button size="sm" variant="destructive" onClick={remove} disabled={!reason.trim() || saving}>
          {saving ? 'Removing…' : 'Remove repairer'}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => { setOpen(false); setReason(''); }}>Cancel</Button>
      </div>
    </div>
  );
}
