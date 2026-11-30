import React, { useMemo } from 'react';
import { fmtGBP } from '@/components/shared/creditRepairRates';
import { groupAgedRows } from '@/components/shared/invoicingQueue';
import AgedPartyRow from './AgedPartyRow';

/**
 * Invoices we are due to receive on finished jobs and haven't yet — by who they are
 * from, oldest wait first inside each, the same way the aged invoices are shown.
 */
export default function StillToComeIn({ rows = [], onOpen }) {
  const groups = useMemo(() => groupAgedRows(rows), [rows]);
  const total = rows.reduce((s, r) => s + (r.amount || 0), 0);
  const unknown = rows.filter((r) => r.unknownAmount).length;
  const requested = rows.filter((r) => r.requested).length;

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-x-4 bg-card border border-border rounded-xl shadow-card px-4 py-3">
        <div><p className="text-xs font-semibold text-muted-foreground">Expected</p><p className="text-base lg:text-xl font-bold tabular-nums">{fmtGBP(total)}</p></div>
        <div><p className="text-xs font-semibold text-muted-foreground">Invoices</p><p className="text-base lg:text-xl font-bold tabular-nums">{rows.length}</p></div>
        <div><p className="text-xs font-semibold text-muted-foreground">Requested</p><p className="text-base lg:text-xl font-bold tabular-nums">{requested}</p></div>
      </div>
      {unknown > 0 && (
        <p className="text-xs text-muted-foreground">{unknown} of these can't be priced yet (their job figures aren't all in), so they show as £0 until they can.</p>
      )}
      <div className="bg-card border border-border rounded-lg overflow-hidden">
        {groups.length === 0
          ? <p className="px-3 py-4 text-xs text-muted-foreground">Nothing still to come in on finished jobs.</p>
          : groups.map((group) => <AgedPartyRow key={group.party} group={group} onOpen={onOpen} />)}
      </div>
    </div>
  );
}
