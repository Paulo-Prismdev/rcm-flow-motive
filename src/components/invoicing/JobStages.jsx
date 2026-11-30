import React, { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { fmtGBP } from '@/components/shared/creditRepairRates';
import { formatInvoiceDay } from '@/components/shared/invoiceChecklist';
import { waitingLabel } from '@/components/shared/invoicingQueue';
import { JOB_STAGES } from '@/components/shared/financialsDashboard';
import ArchivedTag from './ArchivedTag';

const TONE = {
  closeout: 'border-warning/40',
  figures: 'border-warning/40',
  raise: 'border-info/40',
  collect: 'border-info/40',
  payments: 'border-primary/40',
  complete: 'border-success/40',
};

/**
 * Every job returned to the client, at the stage its own Financials tab shows it on:
 * close-out documents to collect, figures to check, our invoices to raise, invoices
 * in to collect, payments, complete. Pick a stage to see its jobs, oldest first, with
 * what each is waiting on and the money still outstanding each way.
 */
export default function JobStages({ jobs = [], onOpen }) {
  const counts = useMemo(() => Object.fromEntries(JOB_STAGES.map((s) => [s.key, jobs.filter((j) => j.stage === s.key)])), [jobs]);
  const firstWithJobs = JOB_STAGES.find((s) => s.key !== 'complete' && counts[s.key].length)?.key || 'closeout';
  const [stage, setStage] = useState(firstWithJobs);
  const active = JOB_STAGES.find((s) => s.key === stage);
  const list = [...(counts[stage] || [])].sort((a, b) => b.days - a.days);

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        {JOB_STAGES.map((s, i) => {
          const rows = counts[s.key];
          const on = s.key === stage;
          const money = s.key === 'complete' ? null : rows.reduce((t, j) => t + j.owedToUs + j.weOwe, 0);
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => setStage(s.key)}
              aria-pressed={on}
              className={`text-left rounded-xl border-2 bg-card shadow-card px-3 py-2.5 transition-colors ${on ? 'border-primary ring-2 ring-ring/30' : `${TONE[s.key]} hover:bg-muted/40`}`}
            >
              <p className="text-[11px] font-semibold text-muted-foreground">{i < 5 ? `${i + 1}. ` : ''}{s.short}</p>
              <p className="text-xl font-bold tabular-nums leading-tight">{rows.length}</p>
              <p className="text-[11px] text-muted-foreground truncate">{s.key === 'complete' ? 'jobs finished' : money ? `${fmtGBP(money)} outstanding` : 'jobs'}</p>
            </button>
          );
        })}
      </div>

      <div className="bg-card border border-border rounded-xl shadow-card overflow-hidden">
        <div className="px-3 py-2.5 border-b border-border">
          <p className="text-sm font-semibold">{active.label} <span className="text-muted-foreground font-normal">· {list.length} job{list.length === 1 ? '' : 's'}</span></p>
          <p className="text-xs text-muted-foreground">{active.hint}</p>
        </div>
        {list.length === 0 ? (
          <p className="px-3 py-4 text-xs text-muted-foreground">No jobs at this stage.</p>
        ) : list.map((j) => (
          <button
            key={j.claimId}
            type="button"
            onClick={() => onOpen(j.claimId)}
            className="w-full text-left flex items-start gap-2 px-3 py-2.5 border-t border-border first:border-t-0 hover:bg-muted/40 transition-colors"
          >
            <span className="flex-1 min-w-0">
              <span className="flex items-center gap-2">
                <span className="text-xs font-semibold truncate">{[j.reg, j.jobNumber].filter(Boolean).join(' · ')}</span>
                {j.archived && <ArchivedTag />}
              </span>
              <span className="block text-xs text-muted-foreground truncate mt-0.5">{[j.client, j.claimType].filter(Boolean).join(' · ')}</span>
              <span className="block text-xs text-muted-foreground mt-0.5">Returned {formatInvoiceDay(j.returned)} · {waitingLabel(j.days)}</span>
              {j.waitingOn.length > 0 && <span className="block text-xs text-warning-fg mt-0.5">Waiting on: {j.waitingOn.join(', ')}</span>}
              {j.heldOver.length > 0 && stage !== 'complete' && <span className="block text-xs text-muted-foreground mt-0.5">Still to attach from an earlier step: {j.heldOver.join(', ')}</span>}
            </span>
            {stage !== 'complete' && (
              <span className="text-right shrink-0">
                {j.owedToUs > 0 && <span className="block text-xs font-semibold tabular-nums text-success-fg">{fmtGBP(j.owedToUs)} to us</span>}
                {j.weOwe > 0 && <span className="block text-xs font-semibold tabular-nums">{fmtGBP(j.weOwe)} we owe</span>}
              </span>
            )}
            <ChevronRight className="w-3.5 h-3.5 shrink-0 text-muted-foreground mt-0.5" />
          </button>
        ))}
      </div>
    </div>
  );
}
