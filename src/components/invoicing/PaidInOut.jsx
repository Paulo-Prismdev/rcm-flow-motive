import React, { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { fmtGBP } from '@/components/shared/creditRepairRates';
import { formatInvoiceDay } from '@/components/shared/invoiceChecklist';
import { groupByParty, monthLabel, paymentTotals, recentMonths } from '@/components/shared/financialsDashboard';

function PartyGroup({ group, onOpen }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-t border-border first:border-t-0">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full text-left flex items-center gap-2 px-3 py-3 hover:bg-muted/40 transition-colors">
        <ChevronRight className={`w-4 h-4 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-90' : ''}`} />
        <span className="text-sm font-semibold flex-1 min-w-0 truncate">{group.party}</span>
        <span className="text-xs text-muted-foreground shrink-0">{group.count} payment{group.count === 1 ? '' : 's'}</span>
        <span className="text-sm font-semibold tabular-nums shrink-0">{fmtGBP(group.total)}</span>
      </button>
      {open && group.rows.map((row) => (
        <button key={row.id} type="button" onClick={() => onOpen(row.claimId)} className="w-full text-left flex items-start gap-2 pl-7 pr-3 py-2.5 border-t border-border hover:bg-muted/40 transition-colors">
          <span className="flex-1 min-w-0">
            <span className="flex items-center gap-2">
              <span className="text-xs font-semibold flex-1 min-w-0 truncate">{row.invoice}</span>
              <span className="text-xs font-semibold tabular-nums shrink-0">{fmtGBP(row.amount)}</span>
            </span>
            <span className="block text-xs text-muted-foreground truncate mt-0.5">{[row.reg, row.jobNumber, row.client].filter(Boolean).join(' · ')}</span>
            <span className="block text-xs text-muted-foreground mt-0.5">Paid {formatInvoiceDay(row.paidDate)}</span>
          </span>
          <ChevronRight className="w-3.5 h-3.5 shrink-0 text-muted-foreground mt-0.5" />
        </button>
      ))}
    </div>
  );
}

/**
 * Money that moved in a month: every invoice marked paid — received (on the invoices
 * we raised) and paid out (on those we received) — by who it was from or to.
 */
export default function PaidInOut({ payments = [], onOpen }) {
  const months = useMemo(() => recentMonths(12).reverse(), []);
  const [month, setMonth] = useState(months[0]);
  const [tab, setTab] = useState('in');

  const inMonth = useMemo(() => payments.filter((p) => p.month === month), [payments, month]);
  const totals = paymentTotals(inMonth);
  const isTab = (key) => (p) => (key === 'in' ? p.direction === 'out' : p.direction === 'in');
  const rows = inMonth.filter(isTab(tab));
  const groups = useMemo(() => groupByParty(rows), [rows]);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="paid-month" className="text-xs font-semibold text-muted-foreground">Month</label>
        <select
          id="paid-month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="h-8 px-2 rounded-lg border border-border bg-card text-sm"
        >
          {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
      </div>

      <div className="grid grid-cols-3 gap-x-4 bg-card border border-border rounded-xl shadow-card px-4 py-3">
        <div><p className="text-xs font-semibold text-muted-foreground">Paid in</p><p className="text-base lg:text-xl font-bold tabular-nums text-success-fg">{fmtGBP(totals.paidIn)}</p></div>
        <div><p className="text-xs font-semibold text-muted-foreground">Paid out</p><p className="text-base lg:text-xl font-bold tabular-nums">{fmtGBP(totals.paidOut)}</p></div>
        <div><p className="text-xs font-semibold text-muted-foreground">Difference</p><p className={`text-base lg:text-xl font-bold tabular-nums ${totals.net < 0 ? 'text-danger-fg' : ''}`}>{totals.net < 0 ? `−${fmtGBP(Math.abs(totals.net))}` : fmtGBP(totals.net)}</p></div>
      </div>
      <p className="text-[11px] text-muted-foreground">Inc VAT, as each invoice was paid. Includes money that passes straight through, such as the client's VAT & excess.</p>

      <div className="grid grid-cols-2 gap-1 rounded-lg border border-border bg-muted p-1">
        {[['in', 'Paid in'], ['out', 'Paid out']].map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${tab === key ? 'bg-card text-foreground shadow-card' : 'text-muted-foreground hover:text-foreground'}`}
          >
            {label}
            <span className="rounded-full bg-muted px-1.5 text-xs font-semibold tabular-nums text-muted-foreground">{inMonth.filter(isTab(key)).length}</span>
          </button>
        ))}
      </div>

      <div className="bg-card border border-border rounded-lg overflow-hidden">
        {groups.length === 0
          ? <p className="px-3 py-4 text-xs text-muted-foreground">Nothing {tab === 'in' ? 'received' : 'paid out'} in {monthLabel(month)}.</p>
          : groups.map((g) => <PartyGroup key={g.party} group={g} onOpen={onOpen} />)}
      </div>
    </div>
  );
}
