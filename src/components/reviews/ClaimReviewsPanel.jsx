import React from 'react';
import { PLATFORMS, describeReviewChange } from '@/components/shared/reviewTracking';
import { logActivity } from '@/components/shared/useActivityLogger';
import useReviewConfig from './useReviewConfig';
import ReviewTracker from './ReviewTracker';
import { PlatformBadge } from './ReviewBits';

/** The claim's Reviews section: the same tracker the Reviews page uses. */
export default function ClaimReviewsPanel({ claim, currentUser, onUpdate, canEdit }) {
  const { config } = useReviewConfig();
  const userName = currentUser?.full_name || currentUser?.email || '';
  // Saved on the claim; the history gets one plain line per step instead of raw field changes.
  // The claim screen's save takes the whole claim (it replaces what's on screen with
  // what it is given), so the review fields are laid over the claim, never sent alone.
  const save = async (patch) => {
    const ok = await onUpdate({ ...claim, ...patch }, { skipFieldLog: true });
    if (ok === false) throw new Error('not saved');
    const line = describeReviewChange(patch);
    if (line) logActivity({ parentId: claim.id, parentType: 'Claim', action: 'update', fieldName: 'Reviews', description: `${line}${userName ? ` (${userName})` : ''}` });
  };
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1.5">
        {PLATFORMS.map((p) => <PlatformBadge key={p.id} platform={config[p.id]} size="sm" />)}
      </div>
      <ReviewTracker
        claim={claim}
        config={config}
        userName={userName}
        onUpdate={save}
        canEdit={canEdit}
      />
    </div>
  );
}
