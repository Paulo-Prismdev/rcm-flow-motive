import React from 'react';
import { PLATFORMS } from '@/components/shared/reviewTracking';
import useReviewConfig from './useReviewConfig';
import ReviewTracker from './ReviewTracker';
import { PlatformBadge } from './ReviewBits';

/** The claim's Reviews section: the same tracker the Reviews page uses. */
export default function ClaimReviewsPanel({ claim, currentUser, onUpdate, canEdit }) {
  const { config } = useReviewConfig();
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1.5">
        {PLATFORMS.map((p) => <PlatformBadge key={p.id} platform={config[p.id]} size="sm" />)}
      </div>
      <ReviewTracker
        claim={claim}
        config={config}
        userName={currentUser?.full_name || currentUser?.email || ''}
        onUpdate={onUpdate}
        canEdit={canEdit}
      />
    </div>
  );
}
