import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader, CheckCircle2, Download, ArrowRight } from 'lucide-react';
import PageHeader from '@/components/shared/PageHeader';
import { cleanupStatusChanges } from '@/components/shared/claimStatusRules';
import { buildStatusChangeRecord } from '@/components/shared/claimStatusUpdate';
import { notify, notifyError, askConfirm } from '@/lib/dialogs';

// The status clean-up: every claim run through the status rules once, so old
// values (journey stages typed into the internal status, outcomes typed into the
// extra status, retired names, an extra status that only repeats the internal
// one, journeys that never caught up with their dates) are put in their place.
// Nothing is written until an admin has looked down the list and pressed Apply.

const FIELD_LABEL = {
  outcome: 'Outcome',
  journey_status: 'Customer journey',
  secondary_status: 'Internal',
  tertiary_status: 'Extra',
  invoice_status: 'Invoice status',
};
const SHOWN_FIELDS = ['outcome', 'journey_status', 'secondary_status', 'tertiary_status'];

export default function StatusMigrationReview() {
  const { data: me, isLoading: meLoading } = useQuery({ queryKey: ['currentUser'], queryFn: () => base44.auth.me() });
  const isAdmin = me?.user_type === 'internal' && ['admin', 'super_admin'].includes(me?.role);
  if (meLoading) return null;
  if (!isAdmin) {
    return <div className="p-8 text-center text-sm text-muted-foreground">This tool is only available to admins.</div>;
  }
  return <StatusCleanup />;
}

function StatusCleanup() {
  const queryClient = useQueryClient();
  const { data: claims = [], isLoading } = useQuery({
    queryKey: ['claims', 'status-cleanup'],
    queryFn: () => base44.entities.Claim.list('-created_date', 10000),
  });

  // One row per claim the rules would change (status fields shown; the invoice
  // status and the legacy journey copy are tidied quietly alongside).
  const rows = useMemo(() => claims
    .filter((c) => !c.draft)
    .map((c) => {
      const { patch, changes, flag } = cleanupStatusChanges(c);
      const shown = changes.filter((ch) => SHOWN_FIELDS.includes(ch.field));
      return { claim: c, patch, changes, shown, flag, writes: Object.keys(patch).length > 0 };
    })
    .filter((r) => r.writes || r.flag), [claims]);

  const [excluded, setExcluded] = useState(() => new Set());
  const [search, setSearch] = useState('');
  const [fieldFilter, setFieldFilter] = useState('');

  const visible = rows.filter((r) => {
    if (fieldFilter === '__flag__' ? !r.flag
      : fieldFilter === '__quiet__' ? (r.shown.length > 0 || !r.writes)
        : fieldFilter && !r.shown.some((ch) => ch.field === fieldFilter)) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    const c = r.claim;
    return [c.job_number, c.reg, c.client_name].some((v) => v && String(v).toLowerCase().includes(q));
  });

  const counts = useMemo(() => {
    const out = { outcome: 0, journey_status: 0, secondary_status: 0, tertiary_status: 0, quiet: 0, flag: 0 };
    rows.forEach((r) => {
      SHOWN_FIELDS.forEach((f) => { if (r.shown.some((ch) => ch.field === f)) out[f] += 1; });
      if (r.writes && !r.shown.length) out.quiet += 1;
      if (r.flag) out.flag += 1;
    });
    return out;
  }, [rows]);

  const selected = rows.filter((r) => r.writes && !excluded.has(r.claim.id));
  const toggle = (id) => setExcluded((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const apply = useMutation({
    mutationFn: async (list) => {
      for (let i = 0; i < list.length; i += 200) {
        const chunk = list.slice(i, i + 200);
        await base44.entities.Claim.bulkUpdate(chunk.map((r) => ({ id: r.claim.id, ...r.patch })));
        // A history entry on each claim whose visible status changed.
        const records = chunk
          .map((r) => {
            const record = buildStatusChangeRecord(r.claim, { ...r.claim, ...r.patch }, 'auto');
            if (!record) return null;
            return {
              claim_id: r.claim.id,
              update_type: 'Status Change',
              status_change: record,
              description: `Status clean-up: ${r.shown.map((ch) => `${FIELD_LABEL[ch.field]} "${ch.from || 'None'}" → "${ch.to || 'None'}" (${ch.reason})`).join(' · ')}`,
              next_steps: '',
              due_date_for_next_action: '',
            };
          })
          .filter(Boolean);
        if (records.length) await base44.entities.ClaimUpdate.bulkCreate(records);
      }
      return list.length;
    },
    onSuccess: (n) => {
      queryClient.invalidateQueries({ queryKey: ['claims'] });
      notify(`${n} claim${n === 1 ? '' : 's'} updated`);
    },
    onError: (e) => notifyError('The clean-up stopped part way — run it again to finish', e),
  });

  const handleApply = async () => {
    if (!selected.length) return;
    const ok = await askConfirm({
      title: `Apply the clean-up to ${selected.length} claim${selected.length === 1 ? '' : 's'}?`,
      message: 'Each change is recorded in the claim\'s updates as a status clean-up.',
      confirmLabel: 'Apply',
    });
    if (ok) apply.mutate(selected);
  };

  const handleDownload = () => {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [['Job', 'Reg', 'Client', 'Field', 'From', 'To', 'Why'].map(esc).join(',')];
    rows.forEach((r) => {
      r.changes.forEach((ch) => {
        lines.push([r.claim.job_number, r.claim.reg, r.claim.client_name, FIELD_LABEL[ch.field] || ch.field, ch.from, ch.to, ch.reason].map(esc).join(','));
      });
      if (r.flag) lines.push([r.claim.job_number, r.claim.reg, r.claim.client_name, 'To check', '', '', r.flag].map(esc).join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `status-clean-up-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    URL.revokeObjectURL(url);
    a.remove();
  };

  if (isLoading) {
    return <div className="p-8 flex items-center gap-2 text-sm text-muted-foreground"><Loader className="w-4 h-4 animate-spin" /> Checking every claim…</div>;
  }

  return (
    <div className="h-full flex flex-col gap-4 p-3 md:p-0">
      <PageHeader
        title="Status clean-up"
        subtitle="Every claim checked against the status rules. Nothing changes until you press Apply."
        actions={
          <>
            <Button size="sm" variant="outline" onClick={handleDownload} disabled={!rows.length} className="gap-1.5">
              <Download className="w-4 h-4" /> Download list
            </Button>
            <Button size="sm" onClick={handleApply} disabled={!selected.length || apply.isPending} className="gap-1.5">
              {apply.isPending ? <Loader className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              Apply to {selected.length}
            </Button>
          </>
        }
      />

      {!rows.length ? (
        <div className="neomorph p-6 text-sm text-center text-muted-foreground">Every claim's statuses are already in their place.</div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
            {[
              ['outcome', 'Outcome suggested'],
              ['journey_status', 'Journey corrected'],
              ['secondary_status', 'Internal status corrected'],
              ['tertiary_status', 'Extra status corrected'],
              ['__quiet__', 'Invoice status / legacy copy only'],
              ['__flag__', 'To check by hand'],
            ].map(([key, label]) => {
              const n = key === '__quiet__' ? counts.quiet : key === '__flag__' ? counts.flag : counts[key];
              const on = fieldFilter === key;
              return (
                <button key={key} type="button" onClick={() => setFieldFilter(on ? '' : key)}
                  className={`neomorph p-3 text-left ${on ? 'ring-2 ring-primary' : ''}`}>
                  <div className="text-xl font-semibold">{n}</div>
                  <div className="text-xs text-muted-foreground">{label}</div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input placeholder="Search job, reg or client…" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs h-9 text-sm" />
            <span className="text-xs text-muted-foreground">{visible.length} of {rows.length} claims shown · untick any you want left as they are</span>
            <Button size="sm" variant="ghost" onClick={() => setExcluded(new Set())}>Tick all</Button>
            <Button size="sm" variant="ghost" onClick={() => setExcluded(new Set(rows.filter((r) => r.writes).map((r) => r.claim.id)))}>Untick all</Button>
          </div>

          <div className="flex-1 overflow-auto neomorph">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-card">
                <tr className="text-left text-muted-foreground border-b border-border">
                  <th className="p-2 w-8" />
                  <th className="p-2">Claim</th>
                  <th className="p-2">Change</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr key={r.claim.id} className={`border-b border-border align-top ${excluded.has(r.claim.id) ? 'opacity-50' : ''}`}>
                    <td className="p-2">
                      {r.writes && <input type="checkbox" checked={!excluded.has(r.claim.id)} onChange={() => toggle(r.claim.id)} aria-label={`Include ${r.claim.job_number || r.claim.reg}`} />}
                    </td>
                    <td className="p-2 whitespace-nowrap">
                      <div className="font-medium">{r.claim.job_number || '—'} · {r.claim.reg || '—'}</div>
                      <div className="text-muted-foreground">{r.claim.client_name || ''}{r.claim.archived ? ' · archived' : ''}</div>
                    </td>
                    <td className="p-2 space-y-0.5">
                      {(r.shown.length ? r.shown : r.changes).map((ch) => (
                        <div key={ch.field} className="flex flex-wrap items-center gap-1">
                          <span className="font-medium w-24">{FIELD_LABEL[ch.field] || ch.field}</span>
                          <span className="line-through text-muted-foreground">{ch.from || 'None'}</span>
                          <ArrowRight className="w-3 h-3" />
                          <span className="font-medium">{ch.to || 'None'}</span>
                          <span className="text-muted-foreground">— {ch.reason}</span>
                        </div>
                      ))}
                      {r.flag && <div className="text-warning-fg">⚠ {r.flag} — not changed; add the date on the claim.</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
