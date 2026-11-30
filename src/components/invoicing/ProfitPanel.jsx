import React, { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { fmtGBP } from '@/components/shared/creditRepairRates';
import { monthLabel, profitByMonth, profitTotals, recentMonths } from '@/components/shared/financialsDashboard';

const signed = (n) => (n < 0 ? `−${fmtGBP(Math.abs(n))}` : fmtGBP(n));
const tone = (n) => (n < 0 ? 'text-danger-fg' : 'text-success-fg');

const Figure = ({ label, value, sub, valueClass = '' }) => (
  <div className="min-w-0">
    <p className="text-xs font-semibold text-muted-foreground truncate">{label}</p>
    <p className={`text-base lg:text-xl font-bold tabular-nums leading-tight mt-0.5 ${valueClass}`}>{value}</p>
    {sub && <p className="text-[11px] text-muted-foreground mt-0.5">{sub}</p>}
  </div>
);

/**
 * Profit for RCM across finished jobs — each job's "Profit left in the job" ex VAT,
 * exactly as its own Financials works it out — for this month, last month or this
 * year, with the last twelve months as bars and the jobs behind the figure (losses
 * first) underneath.
 */
export default function ProfitPanel({ jobs = [], onOpen }) {
  const months = useMemo(() => recentMonths(12), []);
  const thisMonth = months[months.length - 1];
  const lastMonth = months[months.length - 2];
  const year = thisMonth.slice(0, 4);
  const PERIODS = [
    { key: 'this', label: 'This month', test: (j) => j.month === thisMonth },
    { key: 'last', label: 'Last month', test: (j) => j.month === lastMonth },
    { key: 'year', label: `This year (${year})`, test: (j) => j.month.startsWith(year) },
  ];
  const [period, setPeriod] = useState('this');
  const [selectedMonth, setSelectedMonth] = useState(null);
  const [showAll, setShowAll] = useState(false);

  const active = PERIODS.find((p) => p.key === period);
  const inPeriod = useMemo(
    () => jobs.filter(selectedMonth ? (j) => j.month === selectedMonth : active.test),
    [jobs, active, selectedMonth],
  );
  const totals = profitTotals(inPeriod);
  const byMonth = useMemo(() => profitByMonth(jobs, months), [jobs, months]);
  const peak = Math.max(1, ...byMonth.map((m) => Math.abs(m.profit)));
  const list = [...inPeriod].sort((a, b) => a.profit - b.profit);
  const shown = showAll ? list : list.slice(0, 8);
  const heading = selectedMonth ? monthLabel(selectedMonth) : active.label;

  return (
    <div className="bg-card border border-border rounded-xl shadow-card p-4 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-border bg-muted p-0.5">
          {PERIODS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => { setPeriod(p.key); setSelectedMonth(null); setShowAll(false); }}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${!selectedMonth && period === p.key ? 'bg-card shadow-card text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
            >
              {p.label}
            </button>
          ))}
        </div>
        {selectedMonth && (
          <span className="text-xs text-muted-foreground">
            Showing {monthLabel(selectedMonth)} · <button type="button" className="text-info-fg hover:underline" onClick={() => setSelectedMonth(null)}>back to {active.label.toLowerCase()}</button>
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3">
        <Figure label={`Profit — ${heading}`} value={signed(totals.profit)} valueClass={tone(totals.profit)} sub="Ex VAT, what RCM keeps" />
        <Figure label="Jobs" value={String(totals.jobs)} sub={totals.provisional ? `${totals.provisional} still provisional` : 'All figures in'} />
        <Figure label="Average per job" value={signed(totals.average)} valueClass={tone(totals.average)} />
        <Figure label="Jobs at a loss" value={String(totals.losses)} valueClass={totals.losses ? 'text-danger-fg' : ''} />
      </div>

      {/* Last twelve months — tap a month to see its jobs */}
      <div>
        <p className="text-xs font-semibold text-muted-foreground mb-1.5">Last 12 months</p>
        <div className="flex items-end gap-1 h-24" role="list" aria-label="Profit by month">
          {byMonth.map((m) => {
            const h = Math.max(2, Math.round((Math.abs(m.profit) / peak) * 88));
            const on = selectedMonth === m.month;
            return (
              <button
                key={m.month}
                type="button"
                role="listitem"
                onClick={() => { setSelectedMonth(on ? null : m.month); setShowAll(false); }}
                title={`${monthLabel(m.month)}: ${signed(m.profit)} from ${m.jobs} job${m.jobs === 1 ? '' : 's'}`}
                aria-label={`${monthLabel(m.month)}: ${signed(m.profit)} from ${m.jobs} jobs`}
                className="flex-1 flex flex-col items-center justify-end h-full group"
              >
                <span
                  className={`w-full rounded-t ${m.profit < 0 ? 'bg-danger' : 'bg-success'} ${on ? 'opacity-100 ring-2 ring-ring' : 'opacity-70 group-hover:opacity-100'}`}
                  style={{ height: `${m.jobs ? h : 2}px` }}
                />
              </button>
            );
          })}
        </div>
        <div className="flex gap-1 mt-1">
          {byMonth.map((m) => (
            <span key={m.month} className="flex-1 text-center text-[10px] text-muted-foreground">{monthLabel(m.month, true).split(' ')[0]}</span>
          ))}
        </div>
      </div>

      {/* The jobs behind the figure, losses first */}
      <div className="border border-border rounded-lg overflow-hidden">
        {list.length === 0 ? (
          <p className="px-3 py-4 text-xs text-muted-foreground">No finished jobs invoiced in {heading.toLowerCase()} yet.</p>
        ) : (
          <>
            {shown.map((j) => (
              <button
                key={j.claimId}
                type="button"
                onClick={() => onOpen(j.claimId)}
                className="w-full text-left flex items-center gap-2 px-3 py-2.5 border-t border-border first:border-t-0 hover:bg-muted/40 transition-colors"
              >
                <span className="flex-1 min-w-0">
                  <span className="block text-xs font-semibold truncate">{[j.reg, j.jobNumber].filter(Boolean).join(' · ')}</span>
                  <span className="block text-xs text-muted-foreground truncate">{j.client}{j.provisional ? ` · provisional — waiting on ${j.pending.join(', ')}` : ''}</span>
                </span>
                <span className={`text-sm font-semibold tabular-nums shrink-0 ${tone(j.profit)}`}>{signed(j.profit)}</span>
                <ChevronRight className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
              </button>
            ))}
            {list.length > 8 && (
              <button type="button" onClick={() => setShowAll((v) => !v)} className="w-full px-3 py-2 border-t border-border text-xs font-semibold text-info-fg hover:bg-muted/40">
                {showAll ? 'Show fewer' : `Show all ${list.length} jobs`}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
