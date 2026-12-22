import React from 'react';
import { useNavigate } from 'react-router-dom';
import { createPageUrl } from '@/utils';
import { formatCompactGBP } from './opsDashboardHelpers';

// The headline figures. Money is always ex VAT.
const TILES = [
  {
    key: 'open', label: 'Open claims', to: 'Claims',
    big: (s) => s.open, sub: (s) => `${formatCompactGBP(s.openValue)} repair value`,
  },
  {
    key: 'overdue', label: 'Overdue updates', danger: true, to: 'Claims',
    big: (s) => s.overdue, sub: () => 'case or client 48hrs',
  },
  {
    key: 'awaitingAllocation', label: 'Awaiting allocation', to: 'Claims', query: 'allocation=awaiting',
    big: (s) => s.awaitingAllocation, sub: () => 'no repairer yet',
  },
  {
    key: 'awaitingAcceptance', label: 'Awaiting acceptance', to: 'Claims', query: 'acceptance=awaiting',
    big: (s) => s.awaitingAcceptance, sub: () => 'repairer not confirmed',
  },
  {
    key: 'authority', label: 'Awaiting authority', to: 'Claims',
    big: (s) => s.authority, sub: () => 'incl. supplementary',
  },
  {
    key: 'inRepair', label: 'In repair', to: 'Claims', group: 'On Site',
    big: (s) => s.inRepair, sub: () => 'with the repairer now',
  },
  {
    key: 'toInvoice', label: 'Still to invoice', to: 'Invoicing',
    big: (s) => formatCompactGBP(s.toInvoice), sub: (s) => `${s.toInvoiceClaims} claim${s.toInvoiceClaims === 1 ? '' : 's'} · not sent yet`,
  },
  {
    key: 'owed', label: 'Owed to us', to: 'Invoicing',
    big: (s) => formatCompactGBP(s.owed), sub: (s) => `${s.owedClaims} claim${s.owedClaims === 1 ? '' : 's'} · sent, unpaid`,
  },
  {
    // Profit left in the job plus any fee to Prism as second referrer, averaged over
    // jobs whose Financials is complete. Can be negative, so it is signed here.
    key: 'avgProfit', label: 'Avg profit per job', to: 'Invoicing',
    big: (s) => (s.avgProfit < 0 ? `−${formatCompactGBP(Math.abs(s.avgProfit))}` : formatCompactGBP(s.avgProfit)),
    sub: (s) => `${s.profitJobs} completed job${s.profitJobs === 1 ? '' : 's'} · ex VAT`,
  },
];

export default function AtAGlanceStrip({ stats }) {
  const navigate = useNavigate();

  return (
    <div className="grid grid-cols-2 m-keep-2 md:grid-cols-3 xl:grid-cols-9 gap-3">
      {TILES.map((tile) => {
        const alert = tile.danger && stats[tile.key] > 0;
        return (
          <button
            key={tile.key}
            onClick={() => navigate(createPageUrl(tile.to) + (tile.group ? `?group=${encodeURIComponent(tile.group)}` : tile.query ? `?${tile.query}` : ''))}
            className="bg-card border border-border rounded-xl px-4 py-3.5 text-left hover:bg-muted transition-colors group min-h-[104px] flex flex-col justify-between shadow-card"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-muted-foreground">{tile.label}</span>
              {alert && <span className="w-1.5 h-1.5 rounded-full bg-danger" />}
            </div>
            <div className="mt-2">
              <span className={`text-[26px] font-bold leading-none tracking-tight ${alert ? 'text-danger-fg' : 'text-foreground'}`}>
                {tile.big(stats)}
              </span>
            </div>
            <div className="flex items-center justify-between mt-1.5 gap-2">
              <span className="text-xs text-muted-foreground truncate">{tile.sub(stats)}</span>
              <span className="text-xs font-medium text-link opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0">
                View →
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
}
