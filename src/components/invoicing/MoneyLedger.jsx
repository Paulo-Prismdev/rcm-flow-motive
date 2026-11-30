import React, { useMemo, useState } from 'react';
import { ChevronRight, Download, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { fmtGBP } from '@/components/shared/creditRepairRates';
import { formatInvoiceDay, today } from '@/components/shared/invoiceChecklist';
import { downloadCsv, waitingLabel } from '@/components/shared/invoicingQueue';
import { buildLedgerCsv, groupLedger, ledgerTotals } from '@/components/shared/financialsDashboard';
import ArchivedTag from './ArchivedTag';

const STAGE_CHIP = {
  not_raised: 'bg-muted text-foreground',
  requested: 'bg-info-bg text-info-fg',
  invoiced: 'bg-warning-bg text-warning-fg',
  paid: 'bg-success-bg text-success-fg',
};

const money = (row) => (row.unknownAmount ? 'Not worked out yet' : fmtGBP(row.amount));

function Side({ title, totals, tone, outWord }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-card">
      <p className="text-xs font-semibold text-muted-foreground">{title}</p>
      <p className={`text-2xl font-bold tabular-nums leading-tight mt-0.5 ${tone}`}>{fmtGBP(totals.total)}</p>
      <p className="text-xs text-muted-foreground mt-0.5">{totals.count} invoice{totals.count === 1 ? '' : 's'} outstanding</p>
      {!outWord && (
        <div className="mt-2.5 rounded-lg bg-success-bg px-2.5 py-2">
          <p className="text-[11px] font-semibold text-success-fg">Payable now</p>
          <p className="text-lg font-bold tabular-nums text-success-fg leading-tight">{fmtGBP(totals.payableNow)}</p>
          <p className="text-[11px] text-success-fg/80">{totals.payableCount} invoice{totals.payableCount === 1 ? '' : 's'} received with the money already in</p>
        </div>
      )}
      <dl className="mt-2.5 space-y-1 text-xs">
        <div className="flex justify-between gap-2"><dt className="text-muted-foreground">{outWord ? 'Not invoiced yet' : 'Not received yet'}</dt><dd className="font-semibold tabular-nums">{fmtGBP(totals.notRaised)}</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Requested</dt><dd className="font-semibold tabular-nums">{fmtGBP(totals.requested)}</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-muted-foreground">{outWord ? 'Invoiced, awaiting payment' : 'Received, still to pay'}</dt><dd className="font-semibold tabular-nums">{fmtGBP(totals.invoiced)}</dd></div>
        {!outWord && (
          <>
            <div className="flex justify-between gap-2 pt-1 border-t border-border"><dt className="text-muted-foreground">Not payable yet — waiting for payment in</dt><dd className="font-semibold tabular-nums">{fmtGBP(totals.waitingFunds)}</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Money in, waiting for their invoice</dt><dd className="font-semibold tabular-nums">{fmtGBP(totals.awaitingInvoice)}</dd></div>
          </>
        )}
      </dl>
      {totals.unpriced > 0 && <p className="text-[11px] text-muted-foreground mt-2">+ {totals.unpriced} not worked out yet (job figures still missing)</p>}
    </div>
  );
}

function PartyRow({ group, onOpen }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-t border-border">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full text-left flex items-center gap-2 pl-6 pr-3 py-2.5 hover:bg-muted/40 transition-colors">
        <ChevronRight className={`w-4 h-4 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-90' : ''}`} />
        <span className="text-sm font-semibold flex-1 min-w-0 truncate">{group.party}</span>
        <span className="text-xs text-muted-foreground shrink-0 hidden sm:inline">{group.count} invoice{group.count === 1 ? '' : 's'}</span>
        <span className="w-24 text-right text-sm font-semibold tabular-nums shrink-0 text-success-fg">{group.owedToUs ? fmtGBP(group.owedToUs) : '—'}</span>
        <span className="w-24 text-right text-sm font-semibold tabular-nums shrink-0">{group.weOwe ? fmtGBP(group.weOwe) : '—'}</span>
      </button>
      {open && group.rows.map((row) => (
        <button key={row.id} type="button" onClick={() => onOpen(row.claimId)} className="w-full text-left flex items-start gap-2 pl-12 pr-3 py-2.5 border-t border-border bg-muted/20 hover:bg-muted/50 transition-colors">
          <span className="flex-1 min-w-0">
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold">{row.invoice}{row.invoiceNumber ? ` · ${row.invoiceNumber}` : ''}</span>
              <span className={`text-[11px] font-medium px-1.5 rounded ${STAGE_CHIP[row.stage]}`}>{row.stageLabel}</span>
              {row.payState === 'payable' && <span className="text-[11px] font-semibold px-1.5 rounded bg-success text-on-solid">Payable now</span>}
              {row.payState === 'waiting_funds' && <span className="text-[11px] font-medium px-1.5 rounded bg-danger-bg text-danger-fg">Not payable yet</span>}
              {row.payState === 'awaiting_invoice' && <span className="text-[11px] font-medium px-1.5 rounded bg-info-bg text-info-fg">Money in — need their invoice</span>}
              {row.archived && <ArchivedTag />}
            </span>
            <span className="block text-xs text-muted-foreground truncate mt-0.5">{[row.reg, row.jobNumber, row.client].filter(Boolean).join(' · ')}</span>
            {row.waitingOn && <span className={`block text-xs mt-0.5 ${row.payState === 'waiting_funds' ? 'text-danger-fg' : 'text-info-fg'}`}>{row.waitingOn}</span>}
            {row.since && (
              <span className="block text-xs text-muted-foreground mt-0.5">
                {row.stage === 'paid' ? 'Paid' : row.stage === 'invoiced' ? (row.direction === 'out' ? 'Invoiced' : 'Received') : row.stage === 'requested' ? 'Requested' : 'Due since'} {formatInvoiceDay(row.since)}{row.stage !== 'paid' && row.days !== null ? ` · ${waitingLabel(row.days)}` : ''}
              </span>
            )}
          </span>
          <span className={`w-24 text-right text-xs font-semibold tabular-nums shrink-0 ${row.direction === 'out' ? 'text-success-fg' : ''}`}>{row.direction === 'out' ? money(row) : ''}</span>
          <span className="w-24 text-right text-xs font-semibold tabular-nums shrink-0">{row.direction === 'in' ? money(row) : ''}</span>
        </button>
      ))}
    </div>
  );
}

function TypeGroup({ type, onOpen, startOpen }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div className="border-t border-border first:border-t-0">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full text-left flex items-center gap-2 px-3 py-3 bg-muted/30 hover:bg-muted/50 transition-colors">
        <ChevronRight className={`w-4 h-4 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-90' : ''}`} />
        <span className="text-sm font-bold flex-1 min-w-0 truncate">{type.label}</span>
        <span className="text-xs text-muted-foreground shrink-0 hidden sm:inline">{type.parties.length} part{type.parties.length === 1 ? 'y' : 'ies'}</span>
        <span className="w-24 text-right text-sm font-bold tabular-nums shrink-0 text-success-fg">{type.owedToUs ? fmtGBP(type.owedToUs) : '—'}</span>
        <span className="w-24 text-right text-sm font-bold tabular-nums shrink-0">{type.weOwe ? fmtGBP(type.weOwe) : '—'}</span>
      </button>
      {open && type.parties.map((g) => <PartyRow key={g.party} group={g} onOpen={onOpen} />)}
    </div>
  );
}

const STAGE_FILTERS = [
  { key: 'open', label: 'All outstanding' },
  { key: 'payable', label: 'Payable now' },
  { key: 'waiting_funds', label: 'Not payable yet' },
  { key: 'not_raised', label: 'Not invoiced / received yet' },
  { key: 'requested', label: 'Requested' },
  { key: 'invoiced', label: 'Invoiced, unpaid' },
  { key: 'paid', label: 'Paid' },
];

/**
 * Every penny in one place: what each party owes RCM and what RCM owes each party,
 * at every stage — not invoiced yet, requested, invoiced and unpaid — by type of
 * party (insurers, referrers, repairers, clients, credit repair, hire partners),
 * then by party, then each invoice on its job.
 */
export default function MoneyLedger({ rows = [], onOpen }) {
  const { toast } = useToast();
  const [side, setSide] = useState('all'); // all | out | in
  const [stage, setStage] = useState('open');
  const [search, setSearch] = useState('');

  const owedToUs = useMemo(() => ledgerTotals(rows.filter((r) => r.direction === 'out')), [rows]);
  const weOwe = useMemo(() => ledgerTotals(rows.filter((r) => r.direction === 'in')), [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => (side === 'all' || r.direction === side)
      && (stage === 'open' ? r.stage !== 'paid'
        : stage === 'payable' || stage === 'waiting_funds' ? r.payState === stage
          : r.stage === stage)
      && (!q || [r.party, r.reg, r.jobNumber, r.client, r.invoiceNumber].some((v) => String(v || '').toLowerCase().includes(q))));
  }, [rows, side, stage, search]);
  const groups = useMemo(() => groupLedger(filtered), [filtered]);

  const exportCsv = () => {
    if (!filtered.length) { toast({ title: 'Nothing to export' }); return; }
    downloadCsv(`rcm-money-ledger-${formatInvoiceDay(today()).replace(/\s+/g, '-')}.csv`, buildLedgerCsv(filtered));
    toast({ title: 'Spreadsheet exported', description: `${filtered.length} invoices` });
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
        <Side title="Owed to RCM" totals={owedToUs} tone="text-success-fg" outWord />
        <Side title="RCM owes" totals={weOwe} tone="" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-muted-foreground">Show</span>
        <div className="inline-flex rounded-lg border border-border bg-muted p-0.5" role="group" aria-label="Which money to show">
          {[['all', 'Both'], ['out', 'Owed to RCM'], ['in', 'RCM owes']].map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSide(key)}
              aria-pressed={side === key}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${side === key ? 'bg-card shadow-card text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Stage">
          {STAGE_FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setStage(f.key)}
              aria-pressed={stage === f.key}
              className={`h-8 px-3 rounded-full border text-xs font-medium transition-colors ${stage === f.key ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border hover:bg-muted'}`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="relative ml-auto">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Party, reg, job, invoice no." aria-label="Search the ledger" className="h-8 w-56 pl-8 pr-2 rounded-lg border border-border bg-card text-sm" />
        </div>
        <Button variant="outline" size="sm" onClick={exportCsv} className="h-8">
          <Download className="w-3.5 h-3.5 mr-1.5" /> Export CSV
        </Button>
      </div>

      <div className="bg-card border border-border rounded-xl shadow-card overflow-hidden">
        <div className="flex items-center gap-2 px-3 py-2 border-b border-border text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
          <span className="flex-1 pl-6">Who</span>
          <span className="w-24 text-right">Owed to RCM</span>
          <span className="w-24 text-right">RCM owes</span>
        </div>
        {groups.length === 0
          ? <p className="px-3 py-4 text-xs text-muted-foreground">Nothing here for these filters.</p>
          : groups.map((t) => <TypeGroup key={t.key} type={t} onOpen={onOpen} startOpen={groups.length <= 3} />)}
      </div>
      <p className="text-[11px] text-muted-foreground">
        A referrer's invoice is payable only once RCM has been paid on that job (our referral invoice to the repairer, the repair commission, or the client's invoice); anything else we owe is payable once its invoice is in. Amounts inc VAT, as they are paid. "Not invoiced yet" is worked out from the job's figures. Only jobs returned to the client (or salvage collected) are counted. Tap any invoice to open its claim.
      </p>
    </div>
  );
}
