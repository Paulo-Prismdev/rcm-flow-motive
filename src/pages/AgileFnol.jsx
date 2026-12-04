import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, FileText, Pencil, Smartphone } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import PageHeader from '@/components/shared/PageHeader';
import { createPageUrl } from '@/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/use-toast';
import AgileMonthDialog from '@/components/agile/AgileMonthDialog';
import {
  FEE_CONFIG_KEY, agileIndex, chargedIndex, expectedByMonth, feeFor, fmtGBP, monthLabel, readAgileFee, recentMonths, reconcile,
} from '@/components/shared/agileFnol';

function Tile({ label, value, sub, tone }) {
  const tones = { warning: 'text-warning-fg', danger: 'text-danger-fg', success: 'text-success-fg' };
  return (
    <div className="rounded-xl bg-card shadow-card p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-2xl font-bold leading-tight ${tones[tone] || ''}`}>{value}</div>
      {sub && <div className="text-[11px] text-muted-foreground mt-0.5">{sub}</div>}
    </div>
  );
}

/**
 * Agile FNOL: what we owe Agile for FNOL reports that became claims. Clients ticked
 * "Uses our Agile FNOL system" on their client record are expected to be charged for
 * every claim (not cancelled). Each month Agile's report is dropped in and checked
 * against those claims, then their invoice is recorded and marked paid.
 */
export default function AgileFnol() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [openMonth, setOpenMonth] = useState(null);
  const [editingFee, setEditingFee] = useState(false);
  const [feeDraft, setFeeDraft] = useState('');

  const { data: currentUser } = useQuery({ queryKey: ['currentUser'], queryFn: () => base44.auth.me() });
  const canManage = currentUser?.user_type === 'internal'
    && (['admin', 'super_admin', 'company_admin'].includes(currentUser?.role) || currentUser?.can_manage_permissions);

  const { data: claims = [], isLoading: l1 } = useQuery({ queryKey: ['agile-claims'], queryFn: () => base44.entities.Claim.list('-created_date', 3000) });
  const { data: clients = [], isLoading: l2 } = useQuery({ queryKey: ['agile-clients'], queryFn: () => base44.entities.Client.list('-created_date', 3000) });
  const { data: companies = [] } = useQuery({ queryKey: ['agile-referrers'], queryFn: () => base44.entities.Company.list('-created_date', 1000) });
  const { data: statements = [], isLoading: l3 } = useQuery({ queryKey: ['agile-statements'], queryFn: () => base44.entities.AgileStatement.list('-month', 200) });
  const { data: configs = [] } = useQuery({ queryKey: ['AppConfig'], queryFn: () => base44.entities.AppConfig.list() });
  const isLoading = l1 || l2 || l3;

  const fee = readAgileFee(configs);
  const referrers = useMemo(() => companies.filter((c) => (c.company_type || 'referrer') === 'referrer'), [companies]);
  const index = useMemo(() => agileIndex({ clients, referrers, fee }), [clients, referrers, fee]);
  const onAgile = [...index.referrers.map((r) => ({ ...r, kind: 'Referrer' })), ...index.clients.map((c) => ({ ...c, kind: 'Client' }))];
  const expected = useMemo(() => expectedByMonth(claims, index), [claims, index]);
  const byMonth = useMemo(() => Object.fromEntries(statements.map((s) => [s.month, s])), [statements]);

  const thisMonth = recentMonths(1)[0];
  const months = useMemo(() => {
    const set = new Set([...recentMonths(12), ...statements.map((s) => s.month)]);
    return [...set].filter(Boolean).sort().reverse();
  }, [statements]);

  const rowsFor = (m) => {
    const st = byMonth[m];
    const exp = expected[m] || [];
    const check = st?.rows?.length ? reconcile({ rows: st.rows, claims, index, month: m, chargedElsewhere: chargedIndex(statements, m) }) : null;
    // What we pay: the invoice total (inc VAT) once it's in, else its net, else the report's charges.
    const charged = st?.invoice_total ?? st?.invoice_amount ?? st?.report_total ?? null;
    const expTotal = exp.reduce((sum, c) => sum + (feeFor(c, index) || 0), 0);
    return { m, st, exp, check, charged, expTotal };
  };
  const table = months.map(rowsFor);

  const totals = useMemo(() => {
    let unpaid = 0; let unpaidMonths = 0; let awaiting = 0; let issues = 0;
    for (const r of table) {
      if (r.st && !r.st.paid && r.charged) { unpaid += Number(r.charged) || 0; unpaidMonths += 1; }
      if (r.m < thisMonth && r.exp.length && !r.st?.rows?.length) awaiting += 1;
      if (r.check) issues += r.check.issues;
    }
    return { unpaid, unpaidMonths, awaiting, issues };
  }, [table, thisMonth]);

  const saveFee = async () => {
    const v = Number(feeDraft);
    if (!(v > 0)) { toast({ title: 'Enter the fee as a number, e.g. 12.50', variant: 'destructive' }); return; }
    const existing = configs.find((c) => c.config_key === FEE_CONFIG_KEY);
    if (existing) await base44.entities.AppConfig.update(existing.id, { config_value: String(v) });
    else await base44.entities.AppConfig.create({ config_key: FEE_CONFIG_KEY, config_value: String(v) });
    await queryClient.invalidateQueries({ queryKey: ['AppConfig'] });
    setEditingFee(false);
    toast({ title: 'Agile fee saved' });
  };

  const openClaim = (id) => navigate(`${createPageUrl('Claims')}?id=${id}`);
  const userName = currentUser?.full_name || currentUser?.email || '';
  const thisMonthCount = (expected[thisMonth] || []).length;
  const thisMonthTotal = (expected[thisMonth] || []).reduce((sum, c) => sum + (feeFor(c, index) || 0), 0);

  return (
    <div className="h-full min-h-0 overflow-y-auto overscroll-contain p-3 pb-8 lg:p-0 lg:pr-1 lg:pb-6 space-y-4" style={{ WebkitOverflowScrolling: 'touch' }}>
      <PageHeader
        title="Agile FNOL"
        icon={Smartphone}
        subtitle={isLoading ? 'Loading…' : `${onAgile.length} client${onAgile.length === 1 ? '' : 's'} and referrer${onAgile.length === 1 ? '' : 's'} on Agile FNOL · ${fee ? `${fmtGBP(fee)} per claim (ex VAT)` : 'fee not set'}`}
      />

      {/* Fee and clients */}
      <section className="rounded-2xl bg-card shadow-card p-4 grid gap-4 md:grid-cols-2">
        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <h2 className="text-sm font-semibold">Agile’s fee per claim</h2>
            {canManage && !editingFee && <Button variant="ghost" size="sm" className="h-8 gap-1.5" onClick={() => { setFeeDraft(fee ? String(fee) : ''); setEditingFee(true); }}><Pencil className="w-3.5 h-3.5" /> Edit</Button>}
          </div>
          {editingFee ? (
            <div className="flex items-center gap-2">
              <span className="text-sm">£</span>
              <Input type="number" step="0.01" value={feeDraft} onChange={(e) => setFeeDraft(e.target.value)} className="w-32" aria-label="Fee per claim, ex VAT" />
              <span className="text-xs text-muted-foreground">ex VAT</span>
              <Button size="sm" onClick={saveFee}>Save</Button>
              <Button size="sm" variant="ghost" onClick={() => setEditingFee(false)}>Cancel</Button>
            </div>
          ) : (
            <p className="text-2xl font-bold">{fee ? fmtGBP(fee) : <span className="text-base font-medium text-warning-fg">Not set yet{canManage ? ': click Edit' : ''}</span>}</p>
          )}
          <p className="text-xs text-muted-foreground mt-1">The standard fee. A client or referrer with its own rate (e.g. Movo at £10) has it set on its record.</p>
        </div>
        <div>
          <h2 className="text-sm font-semibold mb-1.5">On Agile FNOL</h2>
          {onAgile.length ? (
            <div className="flex flex-wrap gap-1.5">
              {onAgile.map((c) => (
                <span key={c.id} className="px-2 py-0.5 rounded-full bg-muted text-xs font-medium" title={c.kind}>
                  {c.name}<span className="text-muted-foreground"> · {c.kind}{Number(c.agile_fnol_fee) > 0 ? ` · ${fmtGBP(c.agile_fnol_fee)}` : ''}</span>
                </span>
              ))}
            </div>
          ) : (
            <p className="text-sm text-warning-fg">None ticked yet. Tick “Uses our Agile FNOL system” on a client (Directory → Clients) or a referrer (Directory → Referrers).</p>
          )}
        </div>
      </section>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <Tile label="Unpaid to Agile" value={fmtGBP(totals.unpaid)} tone={totals.unpaid ? 'warning' : ''} sub={`${totals.unpaidMonths} month${totals.unpaidMonths === 1 ? '' : 's'} not paid`} />
        <Tile label="This month so far" value={thisMonthCount} sub={`≈ ${fmtGBP(thisMonthTotal)} expected (ex VAT)`} />
        <Tile label="Awaiting Agile’s report" value={totals.awaiting} tone={totals.awaiting ? 'warning' : ''} sub="Past months with no report in" />
        <Tile label="Lines to check" value={totals.issues} tone={totals.issues ? 'danger' : 'success'} sub="Across uploaded reports" />
      </div>

      <section className="rounded-2xl bg-card shadow-card overflow-hidden">
        <div className="hidden md:grid grid-cols-[1.4fr_1fr_1.2fr_1fr_1.2fr] gap-3 px-4 py-2 text-xs font-semibold text-muted-foreground border-b border-border">
          <span>Month</span><span>Expected</span><span>Agile’s report</span><span>Check</span><span>Invoice</span>
        </div>
        {isLoading ? (
          <div className="p-4 space-y-2">{Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-10 rounded-lg bg-muted animate-pulse" />)}</div>
        ) : (
          <ul className="divide-y divide-border">
            {table.map(({ m, st, exp, check, charged, expTotal }) => (
              <li key={m}>
                <button type="button" onClick={() => setOpenMonth(m)} className="w-full text-left px-4 py-3 hover:bg-muted/50 grid gap-1 md:grid-cols-[1.4fr_1fr_1.2fr_1fr_1.2fr] md:gap-3 md:items-center text-sm">
                  <span className="font-semibold">{monthLabel(m)}{m === thisMonth && <span className="ml-1.5 text-xs font-normal text-muted-foreground">(so far)</span>}</span>
                  <span>{exp.length} claim{exp.length === 1 ? '' : 's'}<span className="text-muted-foreground"> · {fmtGBP(expTotal)}</span></span>
                  <span className="flex items-center gap-1.5">
                    {st?.rows?.length
                      ? <><FileText className="w-3.5 h-3.5 text-muted-foreground" />{check?.charged.length ?? 0} charged · {fmtGBP(check?.reportTotal ?? st.report_total)}</>
                      : <span className={m < thisMonth && exp.length ? 'text-warning-fg' : 'text-muted-foreground'}>{m < thisMonth && exp.length ? 'Not uploaded' : '—'}</span>}
                  </span>
                  <span>
                    {check ? (check.issues
                      ? <span className="inline-flex items-center gap-1 text-danger-fg font-medium"><AlertTriangle className="w-3.5 h-3.5" /> {check.issues} to check</span>
                      : <span className="inline-flex items-center gap-1 text-success-fg font-medium"><CheckCircle2 className="w-3.5 h-3.5" /> All matched</span>) : <span className="text-muted-foreground">—</span>}
                  </span>
                  <span>
                    {st?.paid
                      ? <span className="text-success-fg font-medium">Paid{charged ? ` · ${fmtGBP(charged)}` : ''}</span>
                      : st?.invoice_received_date || st?.invoice_amount
                        ? <span className="text-warning-fg font-medium">To pay · {fmtGBP(charged)}</span>
                        : <span className="text-muted-foreground">Not received</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {openMonth && (
        <AgileMonthDialog
          month={openMonth}
          statement={byMonth[openMonth]}
          claims={claims}
          index={index}
          chargedElsewhere={chargedIndex(statements, openMonth)}
          userName={userName}
          onClose={() => setOpenMonth(null)}
          onOpenClaim={openClaim}
        />
      )}
    </div>
  );
}
