import React, { useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import PageHeader from '@/components/shared/PageHeader';
import { createPageUrl } from '@/utils';
import useInvoicingData from '@/components/invoicing/useInvoicingData';
import QueueTiles from '@/components/invoicing/QueueTiles';
import AgedInvoices from '@/components/invoicing/AgedInvoices';
import ProfitPanel from '@/components/invoicing/ProfitPanel';
import MoneyLedger from '@/components/invoicing/MoneyLedger';
import JobStages from '@/components/invoicing/JobStages';
import PaidInOut from '@/components/invoicing/PaidInOut';
import { buildJobProfits, buildJobStages, buildLedger, buildPayments, isReturned, readClaims } from '@/components/shared/financialsDashboard';
import {
  buildAgedInvoices,
  buildInvoicingQueues,
  isBeforeTracking,
} from '@/components/shared/invoicingQueue';

/**
 * Financials (the Invoicing page) — profit for RCM across finished jobs, then
 * everything outstanding across every claim in one place: the headline
 * figures, the day's actions as tiles, and the aged invoices we are owed and owe
 * below. Every line is read from the claim's own Financials, so it always matches
 * the claim it opens. Claims invoiced before the tracking start date set in
 * Settings are left out (unless pulled back in on the claim itself).
 */
export default function Invoicing() {
  const navigate = useNavigate();
  const { claims, thresholds, trackingStart, isLoading } = useInvoicingData();

  const tracked = useMemo(
    // Only jobs returned to the client (or salvage collected): before that nothing is due.
    () => claims.filter((claim) => isReturned(claim) && !isBeforeTracking(claim, trackingStart)),
    [claims, trackingStart],
  );
  const queues = useMemo(() => buildInvoicingQueues(tracked, thresholds), [tracked, thresholds]);
  const aged = useMemo(() => buildAgedInvoices(tracked), [tracked]);
  const actions = queues.reduce((sum, section) => sum + section.count, 0);
  // Each claim's invoices read once, the way its own Financials reads them.
  const read = useMemo(() => readClaims(tracked), [tracked]);
  const jobProfits = useMemo(() => buildJobProfits(read), [read]);
  const ledger = useMemo(() => buildLedger(read), [read]);
  const jobStages = useMemo(() => buildJobStages(read), [read]);
  const payments = useMemo(() => buildPayments(read), [read]);

  const openClaim = (claimId) =>
    navigate(`${createPageUrl('Claims')}?id=${claimId}&section=financials&from=Invoicing`);

  // Coming back from a claim, the page opens where it was left.
  const scrollRef = useRef(null);
  const restored = useRef(false);
  useEffect(() => {
    if (isLoading || restored.current || !scrollRef.current) return;
    restored.current = true;
    const y = Number(sessionStorage.getItem('financials-scroll') || 0);
    if (y) requestAnimationFrame(() => { if (scrollRef.current) scrollRef.current.scrollTop = y; });
  }, [isLoading]);
  const rememberScroll = (e) => {
    try { sessionStorage.setItem('financials-scroll', String(e.currentTarget.scrollTop)); } catch { /* private mode */ }
  };

  // The app's main area doesn't scroll itself: a long page scrolls inside its own box.
  return (
    <div ref={scrollRef} onScroll={rememberScroll} className="h-full min-h-0 overflow-y-auto overscroll-contain p-3 pb-8 lg:p-0 lg:pr-1 lg:pb-6 space-y-4" style={{ WebkitOverflowScrolling: 'touch' }}>
      <PageHeader
        title="Financials"
        subtitle={isLoading ? 'Reading the invoices…' : `${tracked.length} returned job${tracked.length === 1 ? '' : 's'} · ${actions} action${actions === 1 ? '' : 's'} waiting`}
      />

      {isLoading ? (
        <div className="space-y-4" aria-busy="true" aria-label="Reading the invoices">
          <div className="h-[72px] rounded-xl bg-muted animate-pulse" />
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
            {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-20 rounded-xl bg-muted animate-pulse" />)}
          </div>
          <div className="h-64 rounded-xl bg-muted animate-pulse" />
        </div>
      ) : (
        <>
          <section className="space-y-2">
            <h2 className="text-[15px] font-semibold text-foreground">Returned jobs by stage</h2>
            <p className="text-xs text-muted-foreground -mt-1">Every job returned to the client, at the step its Financials tab is on. Pick a stage to see its jobs.</p>
            <JobStages jobs={jobStages} onOpen={openClaim} />
          </section>

          <section className="space-y-2">
            <h2 className="text-[15px] font-semibold text-foreground">Money in &amp; out — who owes what</h2>
            <MoneyLedger rows={ledger} onOpen={openClaim} />
          </section>

          <section className="space-y-2">
            <h2 className="text-[15px] font-semibold text-foreground">Today's actions</h2>
            <QueueTiles sections={queues} onOpen={openClaim} />
          </section>

          <section className="space-y-2">
            <h2 className="text-[15px] font-semibold text-foreground">Invoiced and unpaid, by age</h2>
            <p className="text-xs text-muted-foreground -mt-1">For chasing: invoices already sent or received and not yet paid, by how old they are.</p>
            <AgedInvoices owedToUs={aged.owedToUs} weOwe={aged.weOwe} onOpen={openClaim} />
          </section>

          <section className="space-y-2">
            <h2 className="text-[15px] font-semibold text-foreground">Paid in &amp; out</h2>
            <PaidInOut payments={payments} onOpen={openClaim} />
          </section>

          <section className="space-y-2">
            <h2 className="text-[15px] font-semibold text-foreground">Profit for RCM</h2>
            <ProfitPanel jobs={jobProfits} onOpen={openClaim} />
          </section>
        </>
      )}
    </div>
  );
}