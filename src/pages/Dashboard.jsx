import React, { useState, useMemo } from 'react';
import { base44 } from '@/api/base44Client';
import { useQuery } from '@tanstack/react-query';
import PageHeader from '@/components/shared/PageHeader';
import { useIsMobile } from '@/hooks/use-mobile';
import AtAGlanceStrip from '@/components/dashboard/AtAGlanceStrip';
import NeedsActionPanel from '@/components/dashboard/NeedsActionPanel';
import PipelineOverview from '@/components/dashboard/PipelineOverview';
import TeamActivityFeed from '@/components/dashboard/TeamActivityFeed';
import { getGroupKey } from '@/components/shared/claimGrouping';
import { getClaimOutcome } from '@/components/shared/claimOutcome';
import {
  isOpenClaim, isOverdueClaim, getClaimValue, claimInvoiceMoney,
} from '@/components/dashboard/opsDashboardHelpers';
import { buildConfirmedJobProfits, confirmedProfitAverage, readClaims } from '@/components/shared/financialsDashboard';

const MOBILE_TABS = [
  { key: 'action', label: 'Needs action' },
  { key: 'pipeline', label: 'Pipeline' },
  { key: 'activity', label: 'Activity' },
];

// One dashboard for the whole team. Every figure is worked out from the claims
// themselves, the same way the Repairs list and Financials work them out, and every
// money figure is ex VAT:
//   Open claims       not cancelled and not yet fully paid (see isOpenClaim)
//   Value             final repair cost ex VAT, else authority, else estimate
//   Still to invoice  our invoices not sent yet, from Financials
//   Owed to us        our invoices sent and not yet paid, from Financials
//   Avg profit / job  profit left in the job plus any fee to Prism as second referrer,
//                     over jobs whose Financials is complete (close-out documents in,
//                     figures checked, no invoice waiting on figures)
export default function Dashboard() {
  const [mobileTab, setMobileTab] = useState('action');
  const isMobile = useIsMobile();

  const { data: claims = [], isLoading: claimsLoading } = useQuery({
    queryKey: ['claims'],
    queryFn: () => base44.entities.Claim.list('-created_date', 5000),
    staleTime: 30000,
    refetchInterval: 30000,
  });

  const { data: recentUpdates = [] } = useQuery({
    queryKey: ['dashRecentUpdates'],
    queryFn: () => base44.entities.ClaimUpdate.list('-created_date', 30),
    staleTime: 30000,
    refetchInterval: 30000,
  });

  // Every starred (flagged) update still open, however old, not just the latest few.
  const { data: starredUpdates = [] } = useQuery({
    queryKey: ['dashStarredUpdates'],
    queryFn: () => base44.entities.ClaimUpdate.filter({ starred: true }, '-created_date', 1000),
    staleTime: 60000,
  });

  const { data: users = [] } = useQuery({
    queryKey: ['users'],
    queryFn: () => base44.entities.User.list(),
    staleTime: 120000,
  });

  const openClaims = useMemo(() => claims.filter(isOpenClaim), [claims]);

  // Each open claim's invoices, read from Financials once.
  const moneyById = useMemo(() => {
    const map = new Map();
    openClaims.forEach((c) => map.set(c.id, claimInvoiceMoney(c)));
    return map;
  }, [openClaims]);

  // Average profit per job, over every job whose Financials is complete.
  const profit = useMemo(() => {
    try { return confirmedProfitAverage(buildConfirmedJobProfits(readClaims(claims))); }
    catch { return confirmedProfitAverage([]); }
  }, [claims]);

  const stats = useMemo(() => {
    const sum = (key) => openClaims.reduce((s, c) => s + (moneyById.get(c.id)?.[key] || 0), 0);
    const countWith = (key) => openClaims.filter((c) => (moneyById.get(c.id)?.[key] || 0) > 0).length;
    return {
      open: openClaims.length,
      openValue: openClaims.reduce((s, c) => s + (getClaimValue(c) || 0), 0),
      overdue: openClaims.filter(isOverdueClaim).length,
      authority: openClaims.filter((c) => ['Awaiting Authority', 'Awaiting Sup Authority'].includes(c.secondary_status)).length,
      // With the repairer now: on site and not handed back (write-offs waiting to be
      // collected are not being repaired, so they are left out).
      inRepair: openClaims.filter((c) => getClaimOutcome(c) !== 'Total Loss'
        && (c.secondary_status === 'In Repair' || getGroupKey(c) === 'On Site')).length,
      // Repairs with no repairer on yet, and repairers who have not accepted.
      awaitingAllocation: openClaims.filter((c) => getClaimOutcome(c) !== 'Total Loss'
        && !c.bodyshop_id && !c.hand_over_date).length,
      awaitingAcceptance: openClaims.filter((c) => getClaimOutcome(c) !== 'Total Loss'
        && c.bodyshop_id && !c.repairer_accepted && !c.hand_over_date).length,
      toInvoice: sum('toInvoice'),
      toInvoiceClaims: countWith('toInvoice'),
      owed: sum('owed'),
      owedClaims: countWith('owed'),
      avgProfit: profit.average,
      profitJobs: profit.jobs,
    };
  }, [openClaims, moneyById, profit]);

  const starredClaimIds = useMemo(
    () => new Set(starredUpdates.filter((u) => !u.parent_update_id).map((u) => u.claim_id)),
    [starredUpdates],
  );

  const claimsById = useMemo(() => {
    const map = new Map();
    claims.forEach((c) => map.set(c.id, c));
    return map;
  }, [claims]);

  const usersById = useMemo(() => {
    const map = new Map();
    users.forEach((u) => map.set(u.id, u));
    return map;
  }, [users]);

  if (claimsLoading) {
    // Shapes of the page while it loads, so nothing jumps when the numbers arrive.
    return (
      <div className="space-y-3 lg:space-y-4" aria-busy="true" aria-label="Loading the dashboard">
        <div className="h-12 w-56 rounded-lg bg-muted animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
          {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-[104px] rounded-xl bg-muted animate-pulse" />)}
        </div>
        <div className="grid grid-cols-12 gap-4">
          <div className="col-span-12 lg:col-span-8 h-80 rounded-xl bg-muted animate-pulse" />
          <div className="hidden lg:block lg:col-span-4 h-80 rounded-xl bg-muted animate-pulse" />
        </div>
      </div>
    );
  }

  const subtitle = `${stats.open} open claim${stats.open === 1 ? '' : 's'} across the team · money shown ex VAT`;
  const needsAction = (
    <NeedsActionPanel claims={openClaims} starredClaimIds={starredClaimIds} emptyNote="Nothing overdue or flagged — all on track" />
  );
  const pipeline = <PipelineOverview claims={openClaims} />;
  const activity = <TeamActivityFeed updates={recentUpdates} claimsById={claimsById} usersById={usersById} />;

  return (
    <div className="space-y-3 lg:space-y-4">
      <PageHeader title="Dashboard" subtitle={subtitle} />

      <AtAGlanceStrip stats={stats} />

      {isMobile && (
        <div className="flex items-center gap-0.5 bg-muted rounded-lg p-0.5" role="tablist" aria-label="Dashboard sections">
          {MOBILE_TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => setMobileTab(t.key)}
              role="tab"
              aria-selected={mobileTab === t.key}
              className={`flex-1 h-9 text-[13px] font-medium rounded-md transition-colors ${
                mobileTab === t.key ? 'bg-card text-foreground shadow-card' : 'text-muted-foreground'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {!isMobile ? (
        <>
          <div className="grid grid-cols-12 gap-4">
            <div className="col-span-8">{needsAction}</div>
            <div className="col-span-4">{pipeline}</div>
          </div>
          {activity}
        </>
      ) : (
        <div className="space-y-3">
          {mobileTab === 'action' && needsAction}
          {mobileTab === 'pipeline' && pipeline}
          {mobileTab === 'activity' && activity}
        </div>
      )}
    </div>
  );
}
