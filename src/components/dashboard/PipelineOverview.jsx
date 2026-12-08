import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { createPageUrl } from '@/utils';
import { getGroupKey, getStatusDot, OPEN_GROUP_STATUSES } from '@/components/shared/claimGrouping';
import { getClaimValue, formatCompactGBP, safeInvoiceStatus } from './opsDashboardHelpers';

// The open claims in the same groups as the Repairs list, so the two always agree.
// Values are ex VAT. Tapping a group opens it on the Repairs list.
const INVOICE_ORDER = ['Not Ready for Invoicing', 'Ready to Invoice', 'Invoice Required - Pending', 'Invoiced', 'Invoice Overdue', 'Not Applicable'];

export default function PipelineOverview({ claims }) {
  const navigate = useNavigate();

  const groups = useMemo(() => {
    const byGroup = {};
    claims.forEach((c) => {
      const g = getGroupKey(c);
      (byGroup[g] ||= []).push(c);
    });
    const order = [...OPEN_GROUP_STATUSES, ...Object.keys(byGroup).filter((g) => !OPEN_GROUP_STATUSES.includes(g))];
    return order
      .filter((g) => byGroup[g]?.length)
      .map((g) => ({
        key: g,
        count: byGroup[g].length,
        value: byGroup[g].reduce((s, c) => s + (getClaimValue(c) || 0), 0),
      }));
  }, [claims]);

  const maxCount = Math.max(...groups.map((g) => g.count), 1);

  const invoiceBreakdown = useMemo(() => {
    const map = {};
    claims.forEach((c) => {
      const s = safeInvoiceStatus(c);
      map[s] = (map[s] || 0) + 1;
    });
    return [...INVOICE_ORDER, ...Object.keys(map).filter((s) => !INVOICE_ORDER.includes(s))]
      .filter((s) => map[s])
      .map((s) => ({ label: s, count: map[s] }));
  }, [claims]);

  const openGroup = (g) => navigate(`${createPageUrl('Claims')}?group=${encodeURIComponent(g)}`);

  return (
    <div className="bg-card border border-border rounded-xl shadow-card flex flex-col h-full overflow-hidden">
      <div className="px-4 py-3 border-b border-border flex items-center justify-between">
        <h2 className="text-[15px] font-semibold text-foreground">Pipeline</h2>
        <span className="text-xs text-muted-foreground">count · value ex VAT</span>
      </div>
      <div className="flex-1 overflow-y-auto" style={{ maxHeight: '520px' }}>
        {groups.length === 0 ? (
          <p className="px-4 py-10 text-center text-[13px] text-muted-foreground">No open claims</p>
        ) : (
          <div className="divide-y divide-border">
            {groups.map((g) => (
              <button key={g.key} onClick={() => openGroup(g.key)} className="w-full px-4 py-2.5 hover:bg-muted transition-colors text-left">
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: getStatusDot(g.key) }} />
                    <span className="text-[13px] font-medium text-foreground truncate">{g.key}</span>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <span className="text-[13px] font-semibold text-foreground">{g.count}</span>
                    <span className="font-mono text-xs text-muted-foreground w-14 text-right">{formatCompactGBP(g.value)}</span>
                  </div>
                </div>
                <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                  <div className="h-full rounded-full transition-all" style={{ width: `${(g.count / maxCount) * 100}%`, backgroundColor: getStatusDot(g.key) }} />
                </div>
              </button>
            ))}
          </div>
        )}

        <div className="border-t border-border px-4 py-3">
          <p className="text-xs font-semibold text-muted-foreground mb-2">Invoice status (from Financials)</p>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1">
            {invoiceBreakdown.map((inv) => (
              <div key={inv.label} className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground truncate">{inv.label}</span>
                <span className="text-[12px] font-semibold text-foreground">{inv.count}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
