import React, { useState, useMemo } from 'react';
import { base44 } from '@/api/base44Client';
import { useQuery } from '@tanstack/react-query';
import { Input } from '@/components/ui/input';
import PageHeader from '@/components/shared/PageHeader';
import useThemeColors from '@/hooks/useThemeColors';
import { Button } from '@/components/ui/button';
import { Calendar, Download, Filter, TrendingUp, BarChart3, PieChart as PieChartIcon, X } from 'lucide-react';
import { BarChart, Bar, LineChart, Line, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, Legend, LabelList, ResponsiveContainer } from 'recharts';
import { format, differenceInDays, parseISO } from 'date-fns';
import { getGroupKey, GROUP_STATUSES } from '@/components/shared/claimGrouping';
import { INTERNAL_PHASES, EXTRA_STATUSES } from '@/components/shared/claimStatusV2';
import { getClaimOutcome, isFileComplete } from '@/components/shared/claimOutcome';
import { deriveInvoiceStatus, repairNet } from '@/components/shared/invoiceChecklist';
import { getClaimValue } from '@/components/dashboard/opsDashboardHelpers';

// The same status a claim sits under on the Repairs list: journey stage, with the
// internal status where that drives the group, "On Site" while the vehicle is with
// the repairer and "Cancelled" once the job is cancelled. Reports used to read the
// old job_status field, so its statuses never matched the list.
const reportStatus = (claim) => getGroupKey(claim);

// Statuses in the order the Repairs list shows them; anything else follows.
const statusOrder = (name) => {
  const i = GROUP_STATUSES.indexOf(name);
  return i === -1 ? GROUP_STATUSES.length : i;
};
// Which date the From / To filter and the monthly chart go by.
const DATE_FIELDS = [
  { value: 'received', label: 'Date received' },
  { value: 'released', label: 'Handed back / salvage collected' },
  { value: 'complete', label: 'File complete' },
];
const dateOf = (claim, field) => {
  const day = (v) => (v ? String(v).slice(0, 10) : '');
  if (field === 'released') {
    return day(getClaimOutcome(claim) === 'Total Loss' ? claim.salvage_collected_date : claim.hand_over_date);
  }
  if (field === 'complete') return isFileComplete(claim) ? day(claim.claim_complete_date) : '';
  return day(claim.date_received || claim.created_date);
};

const byStatusOrder = (a, b) => statusOrder(a[0]) - statusOrder(b[0]) || a[0].localeCompare(b[0]);


export default function Reports() {
  const theme = useThemeColors();
  const COLORS = theme.series;
  const tooltipStyle = { background: theme.surface, border: `1px solid ${theme.grid}`, borderRadius: 8, color: theme.text, fontSize: 12 };
  const [dateField, setDateField] = useState('received');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [filterClaimType, setFilterClaimType] = useState('all');
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterInternal, setFilterInternal] = useState('all');
  const [filterExtra, setFilterExtra] = useState('all');
  const [filterReferrer, setFilterReferrer] = useState('all');
  const [filterInsurer, setFilterInsurer] = useState('all');

  const { data: claims = [], isLoading } = useQuery({
    queryKey: ['claims'],
    queryFn: () => base44.entities.Claim.list('-created_date', 10000),
  });

  const { data: referrerCompanies = [] } = useQuery({
    queryKey: ['companies', 'referrer'],
    queryFn: () => base44.entities.Company.filter({ company_type: 'referrer' }),
  });

  // A claim's referrer is held two ways: the directory record it is linked to
  // (referrer_id) and the name captured on the claim. Grouping by the link means one
  // company never shows twice because an older claim carries a shortened name.
  const refNameById = useMemo(
    () => Object.fromEntries(referrerCompanies.map((c) => [c.id, c.name])),
    [referrerCompanies]
  );
  const refKey = (claim) => claim.referrer_id || `name:${claim.referrer}`;
  const refLabel = (claim) =>
    refNameById[claim.referrer_id] || claim.referrer || 'Direct';

  const { data: insurers = [] } = useQuery({
    queryKey: ['insurers'],
    queryFn: () => base44.entities.Insurer.list(),
  });

  const filteredClaims = useMemo(() => {
    return claims.filter(claim => {
      if (claim.archived) return false;
      
      // By the chosen date (received, handed back / salvage collected, or file
      // complete), both ends included, compared as plain dates. A claim without
      // that date is left out while a range is set.
      const when = dateOf(claim, dateField);
      if (dateFrom && (!when || when < dateFrom)) return false;
      if (dateTo && (!when || when > dateTo)) return false;
      if (filterClaimType !== 'all' && claim.claim_type !== filterClaimType) return false;
      if (filterStatus !== 'all' && reportStatus(claim) !== filterStatus) return false;
      if (filterInternal !== 'all' && (claim.secondary_status || '') !== filterInternal) return false;
      if (filterExtra !== 'all' && (filterExtra === '__any__' ? !claim.tertiary_status : claim.tertiary_status !== filterExtra)) return false;
      if (filterReferrer !== 'all' && refKey(claim) !== filterReferrer) return false;
      if (filterInsurer !== 'all' && claim.insurer !== filterInsurer) return false;
      
      return true;
    });
  }, [claims, dateField, dateFrom, dateTo, filterClaimType, filterStatus, filterInternal, filterExtra, filterReferrer, filterInsurer, referrerCompanies]);

  const metrics = useMemo(() => {
    const total = filteredClaims.length;
    
    const byStatus = filteredClaims.reduce((acc, claim) => {
      const status = reportStatus(claim);
      acc[status] = (acc[status] || 0) + 1;
      return acc;
    }, {});

    const byType = filteredClaims.reduce((acc, claim) => {
      const type = claim.claim_type || 'Unknown';
      acc[type] = (acc[type] || 0) + 1;
      return acc;
    }, {});

    const byReferrer = filteredClaims.reduce((acc, claim) => {
      const ref = refLabel(claim);
      acc[ref] = (acc[ref] || 0) + 1;
      return acc;
    }, {});

    const byInsurer = filteredClaims.reduce((acc, claim) => {
      const ins = claim.insurer || 'Unknown';
      acc[ins] = (acc[ins] || 0) + 1;
      return acc;
    }, {});

    // Completed = File Complete. Time to close = received to the File complete date.
    const completedClaims = filteredClaims.filter(isFileComplete);
    const timed = completedClaims.filter((c) => c.claim_complete_date && (c.date_received || c.created_date));
    const avgResolutionTime = timed.length > 0
      ? timed.reduce((sum, claim) => sum + Math.max(0, differenceInDays(
          new Date(claim.claim_complete_date),
          new Date(claim.date_received || claim.created_date),
        )), 0) / timed.length
      : 0;

    // Repair value: the Final repair cost on Financials (Step 2 · Job figures),
    // ex VAT. Only repairs that have one count: anything else (cancelled, write-offs,
    // repairs not yet costed) is left out rather than counted as £0.
    const valued = filteredClaims
      .filter((c) => getClaimOutcome(c) === 'Repair')
      .map((c) => repairNet(c))
      .filter((v) => v > 0);
    const totalValue = valued.reduce((sum, v) => sum + v, 0);
    const valuedCount = valued.length;
    const avgValue = valuedCount > 0 ? totalValue / valuedCount : 0;

    const invoiceBreakdown = filteredClaims.reduce((acc, claim) => {
      const status = deriveInvoiceStatus(claim) || claim.invoice_status || 'Not Ready for Invoicing';
      acc[status] = (acc[status] || 0) + 1;
      return acc;
    }, {});

    const claimsByMonth = filteredClaims.reduce((acc, claim) => {
      const when = dateOf(claim, dateField);
      if (when) {
        const month = format(new Date(when), 'MMM yyyy');
        acc[month] = (acc[month] || 0) + 1;
      }
      return acc;
    }, {});

    return {
      total,
      byStatus,
      byType,
      byReferrer,
      byInsurer,
      avgResolutionTime,
      totalValue,
      avgValue,
      valuedCount,
      invoiceBreakdown,
      claimsByMonth,
      completedClaims: completedClaims.length,
      timedCount: timed.length,
    };
  }, [filteredClaims, refNameById, dateField]);

  const statusChartData = Object.entries(metrics.byStatus)
    .sort(byStatusOrder)
    .map(([name, value]) => ({ name, value }));
  const typeChartData = Object.entries(metrics.byType).map(([name, value]) => ({ name, value }));
  const referrerChartData = Object.entries(metrics.byReferrer)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([name, value]) => ({ name, value }));
  const invoiceChartData = Object.entries(metrics.invoiceBreakdown).map(([name, value]) => ({ name, value }));
  const monthlyChartData = Object.entries(metrics.claimsByMonth)
    .sort((a, b) => new Date(a[0]) - new Date(b[0]))
    .map(([name, value]) => ({ name, value }));

  const handleExport = () => {
    const headers = ['Job Number', 'Client', 'Reg', 'Status', 'Outcome', 'Customer journey status', 'Internal status', 'Extra status', 'Type', 'Referrer', 'Insurer', 'Value (ex VAT)', 'Date received', 'Repair completed', 'Handed back / salvage collected', 'File complete'];
    const rows = filteredClaims.map(c => [
      c.job_number || '',
      c.client_name || '',
      c.reg || '',
      reportStatus(c),
      getClaimOutcome(c) || '',
      c.journey_status || c.job_status || '',
      c.secondary_status || '',
      c.tertiary_status || '',
      c.claim_type || '',
      c.referrer || '',
      c.insurer || '',
      getClaimValue(c) || '',
      dateOf(c, 'received') ? format(new Date(dateOf(c, 'received')), 'dd/MM/yyyy') : '',
      c.completion_date ? format(new Date(c.completion_date), 'dd/MM/yyyy') : '',
      dateOf(c, 'released') ? format(new Date(dateOf(c, 'released')), 'dd/MM/yyyy') : '',
      dateOf(c, 'complete') ? format(new Date(dateOf(c, 'complete')), 'dd/MM/yyyy') : '',
    ]);
    const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const table = `<table border="1"><thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"><!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet><x:Name>Claims Report</x:Name><x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions></x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]--></head><body>${table}</body></html>`;
    const blob = new Blob([html], { type: 'application/vnd.ms-excel' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `claims-report-${new Date().toISOString().split('T')[0]}.xls`;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    a.remove();
  };

  const uniqueStatuses = [...new Set(claims.map(reportStatus))]
    .sort((a, b) => statusOrder(a) - statusOrder(b) || a.localeCompare(b));
  const uniqueReferrers = Object.values(
    claims.reduce((acc, claim) => {
      if (!claim.referrer_id && !claim.referrer) return acc;
      acc[refKey(claim)] = { key: refKey(claim), label: refLabel(claim) };
      return acc;
    }, {})
  ).sort((a, b) => a.label.localeCompare(b.label));
  const uniqueInsurers = [...new Set(claims.map(c => c.insurer).filter(Boolean))];

  const hasActiveFilters = dateFrom || dateTo || filterClaimType !== 'all' || filterStatus !== 'all' || filterInternal !== 'all' || filterExtra !== 'all' || filterReferrer !== 'all' || filterInsurer !== 'all';

  const clearFilters = () => {
    setDateField('received');
    setDateFrom('');
    setDateTo('');
    setFilterClaimType('all');
    setFilterStatus('all');
    setFilterInternal('all');
    setFilterExtra('all');
    setFilterReferrer('all');
    setFilterInsurer('all');
  };

  return (
    <div className="h-full flex flex-col gap-4">
      {/* Header */}
      <div className="flex-shrink-0 space-y-3 px-3 pt-3 md:px-0 md:pt-0">
        <PageHeader
          title="Reports"
          subtitle="Claims and invoices across the filters below"
          actions={
            <>
              {hasActiveFilters && (
                <Button onClick={clearFilters} size="sm" variant="ghost" className="gap-1.5">
                  <X className="w-4 h-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Clear filters</span>
                </Button>
              )}
              <Button onClick={handleExport} size="sm" variant="outline" className="gap-1.5">
                <Download className="w-4 h-4" aria-hidden="true" />
                <span className="hidden sm:inline">Export to Excel</span>
              </Button>
            </>
          }
        />

        {/* Filters */}
        <div className="grid grid-cols-2 lg:grid-cols-5 xl:grid-cols-9 gap-2 lg:gap-3">
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">Date</label>
            <select
              value={dateField}
              onChange={(e) => setDateField(e.target.value)}
              className="w-full h-9 rounded-lg border border-input bg-card px-2.5 text-[13px] text-foreground"
            >
              {DATE_FIELDS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">From</label>
            <Input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">To</label>
            <Input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">Claim type</label>
            <select
              value={filterClaimType}
              onChange={(e) => setFilterClaimType(e.target.value)}
              className="w-full h-9 rounded-lg border border-input bg-card px-2.5 text-[13px] text-foreground"
            >
              <option value="all">All types</option>
              <option value="Own Damage">Own Damage</option>
              <option value="Third Party">Third Party</option>
              <option value="Fault Claim">Fault Claim</option>
              <option value="Non-Fault - Own Insurer">Non-Fault - Own Insurer</option>
              <option value="Non-Fault Claim">Non-Fault Claim</option>
              <option value="Total Loss">Total Loss</option>
              <option value="Glass Claim">Glass Claim</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-foreground-muted mb-1">Status</label>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="w-full h-9 rounded-lg border border-input bg-card px-2.5 text-[13px] text-foreground"
            >
              <option value="all">All statuses</option>
              {uniqueStatuses.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-foreground-muted mb-1">Internal status</label>
            <select value={filterInternal} onChange={(e) => setFilterInternal(e.target.value)}
              className="w-full h-9 rounded-lg border border-input bg-card px-2.5 text-[13px] text-foreground">
              <option value="all">All internal statuses</option>
              {INTERNAL_PHASES.map(p => (
                <optgroup key={p.id} label={p.label}>
                  {p.statuses.map(n => <option key={n} value={n}>{n}</option>)}
                </optgroup>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-foreground-muted mb-1">Extra status</label>
            <select value={filterExtra} onChange={(e) => setFilterExtra(e.target.value)}
              className="w-full h-9 rounded-lg border border-input bg-card px-2.5 text-[13px] text-foreground">
              <option value="all">All</option>
              <option value="__any__">Any extra status</option>
              {EXTRA_STATUSES.map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-foreground-muted mb-1">Referrer</label>
            <select
              value={filterReferrer}
              onChange={(e) => setFilterReferrer(e.target.value)}
              className="w-full h-9 rounded-lg border border-input bg-card px-2.5 text-[13px] text-foreground"
            >
              <option value="all">All referrers</option>
              {uniqueReferrers.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-foreground-muted mb-1">Insurer</label>
            <select
              value={filterInsurer}
              onChange={(e) => setFilterInsurer(e.target.value)}
              className="w-full h-9 rounded-lg border border-input bg-card px-2.5 text-[13px] text-foreground"
            >
              <option value="all">All insurers</option>
              {uniqueInsurers.map(i => <option key={i} value={i}>{i}</option>)}
            </select>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto min-h-0 px-3 pb-3 md:px-0 md:pb-0 md:pr-1">
        <div className="space-y-4">
          {/* KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-4 m-keep-2">
            <div className="rounded-xl border border-border bg-card shadow-card p-4 lg:p-5">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm text-muted-foreground">Total claims</h3>
                <TrendingUp className="w-5 h-5 text-muted-foreground" aria-hidden="true" />
              </div>
              <p className="text-2xl lg:text-3xl font-bold">{metrics.total}</p>
            </div>

            <div className="rounded-xl border border-border bg-card shadow-card p-4 lg:p-5">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs lg:text-sm text-muted-foreground">Average repair value</h3>
                <TrendingUp className="w-4 h-4 lg:w-5 lg:h-5 text-muted-foreground" aria-hidden="true" />
              </div>
              <p className="text-2xl lg:text-3xl font-bold">£{metrics.avgValue.toLocaleString(undefined, {maximumFractionDigits: 0})}</p>
              <p className="text-xs text-foreground-muted mt-1">Total: £{metrics.totalValue.toLocaleString(undefined, {maximumFractionDigits: 0})} across {metrics.valuedCount} repair{metrics.valuedCount === 1 ? '' : 's'} with a final repair cost · ex VAT</p>
            </div>

            <div className="rounded-xl border border-border bg-card shadow-card p-4 lg:p-5">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs lg:text-sm text-muted-foreground">Average time to close</h3>
                <TrendingUp className="w-4 h-4 lg:w-5 lg:h-5 text-muted-foreground" aria-hidden="true" />
              </div>
              <p className="text-2xl lg:text-3xl font-bold">{metrics.avgResolutionTime.toFixed(1)}</p>
              <p className="text-xs text-foreground-muted mt-1">days from received to File Complete{metrics.timedCount ? ` · ${metrics.timedCount} file${metrics.timedCount === 1 ? '' : 's'}` : ''}</p>
            </div>

            <div className="rounded-xl border border-border bg-card shadow-card p-4 lg:p-5">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs lg:text-sm text-muted-foreground">File Complete</h3>
                <TrendingUp className="w-4 h-4 lg:w-5 lg:h-5 text-muted-foreground" aria-hidden="true" />
              </div>
              <p className="text-2xl lg:text-3xl font-bold">{metrics.completedClaims}</p>
              <p className="text-xs text-foreground-muted mt-1">{((metrics.completedClaims / metrics.total) * 100 || 0).toFixed(1)}% of total</p>
            </div>
          </div>

          {/* Charts Row 1 */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-border bg-card shadow-card p-5">
              <h3 className="text-[15px] font-semibold mb-4 flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
                Claims by status
              </h3>
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={statusChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke={theme.grid} />
                  <XAxis dataKey="name" tick={{ fontSize: 12 }} stroke={theme.axis} />
                  <YAxis tick={{ fontSize: 12 }} stroke={theme.axis} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Bar dataKey="value" fill={COLORS[0]} radius={[4, 4, 0, 0]}>
                    {/* The count sits on each bar, so the numbers are readable at a glance. */}
                    <LabelList dataKey="value" position="top" fontSize={12} fill={theme.text} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="rounded-xl border border-border bg-card shadow-card p-5">
              <h3 className="text-[15px] font-semibold mb-4 flex items-center gap-2">
                <PieChartIcon className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
                Claims by type
              </h3>
              <ResponsiveContainer width="100%" height={300}>
                <PieChart>
                  <Pie
                    data={typeChartData}
                    cx="50%"
                    cy="50%"
                    labelLine={false}
                    label={({ name, percent }) => `${name} (${(percent * 100).toFixed(0)}%)`}
                    outerRadius={80}
                    fill={COLORS[0]}
                    dataKey="value"
                  >
                    {typeChartData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={tooltipStyle} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Charts Row 2 */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-border bg-card shadow-card p-5">
              <h3 className="text-[15px] font-semibold mb-4">Top 10 referrers by volume</h3>
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={referrerChartData} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke={theme.grid} />
                  <XAxis type="number" tick={{ fontSize: 12 }} stroke={theme.axis} />
                  <YAxis dataKey="name" type="category" width={120} tick={{ fontSize: 11 }} stroke={theme.axis} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Bar dataKey="value" fill={COLORS[1]} radius={[0, 4, 4, 0]}>
                    <LabelList dataKey="value" position="right" fontSize={12} fill={theme.text} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="rounded-xl border border-border bg-card shadow-card p-5">
              <h3 className="text-[15px] font-semibold mb-4">Invoice status</h3>
              <ResponsiveContainer width="100%" height={300}>
                <PieChart>
                  <Pie
                    data={invoiceChartData}
                    cx="50%"
                    cy="50%"
                    labelLine={false}
                    label={({ name, percent }) => `${(percent * 100).toFixed(0)}%`}
                    outerRadius={80}
                    fill={COLORS[0]}
                    dataKey="value"
                  >
                    {invoiceChartData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Monthly Trend */}
          <div className="rounded-xl border border-border bg-card shadow-card p-5">
            <h3 className="text-[15px] font-semibold mb-4">Claims each month <span className="text-xs font-normal text-muted-foreground">by {DATE_FIELDS.find((f) => f.value === dateField)?.label.toLowerCase()}</span></h3>
            <ResponsiveContainer width="100%" height={300}>
              <LineChart data={monthlyChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke={theme.grid} />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} stroke={theme.axis} />
                <YAxis tick={{ fontSize: 12 }} stroke={theme.axis} />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend />
                <Line type="monotone" dataKey="value" stroke={COLORS[0]} strokeWidth={2} name="Claims" />
              </LineChart>
            </ResponsiveContainer>
          </div>

          {/* Detailed Breakdown Tables */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-border bg-card shadow-card p-5">
              <h3 className="text-[15px] font-semibold mb-4">By status</h3>
              <div className="space-y-2">
                {Object.entries(metrics.byStatus)
                  .sort((a, b) => b[1] - a[1])
                  .map(([status, count]) => (
                    <div key={status} className="flex items-center justify-between px-3 py-2.5 bg-muted rounded-lg">
                      <span className="text-sm font-medium">{status}</span>
                      <div className="flex items-center gap-3">
                        <span className="text-sm text-foreground-muted">{count} claims</span>
                        <span className="text-sm font-bold text-primary">{((count / metrics.total) * 100).toFixed(1)}%</span>
                      </div>
                    </div>
                  ))}
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card shadow-card p-5">
              <h3 className="text-[15px] font-semibold mb-4">By insurer</h3>
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {Object.entries(metrics.byInsurer)
                  .sort((a, b) => b[1] - a[1])
                  .map(([insurer, count]) => (
                    <div key={insurer} className="flex items-center justify-between px-3 py-2.5 bg-muted rounded-lg">
                      <span className="text-sm font-medium">{insurer}</span>
                      <div className="flex items-center gap-3">
                        <span className="text-sm text-foreground-muted">{count} claims</span>
                        <span className="text-sm font-bold text-primary">{((count / metrics.total) * 100).toFixed(1)}%</span>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}