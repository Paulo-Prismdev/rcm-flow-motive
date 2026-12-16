import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Inbox, Paperclip, CheckCircle2, X, Loader2, ExternalLink, Search } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import PageHeader from '@/components/shared/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createPageUrl } from '@/utils';
import { notify, notifyError } from '@/lib/dialogs';

const fmt = (iso) => (iso ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : '');
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const claimLink = (id) => `${createPageUrl('Claims')}?id=${encodeURIComponent(id)}`;

function ClaimPicker({ claims, candidates, onPick, busy }) {
  const [q, setQ] = useState('');
  const results = useMemo(() => {
    const n = norm(q);
    if (n.length < 2) return [];
    return claims.filter((c) => [c.job_number, c.reg, c.tp_reg, c.client_name, c.claim_ref, c.tp_claim_ref, c.referrer_ref]
      .some((v) => norm(v).includes(n))).slice(0, 6);
  }, [q, claims]);
  const label = (c) => [c.job_number, (c.reg || '').toUpperCase(), c.client_name].filter(Boolean).join(' · ');
  return (
    <div className="space-y-1.5">
      {candidates.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          <span className="text-xs text-muted-foreground self-center">Could be:</span>
          {candidates.map((c) => (
            <Button key={c.id} size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={() => onPick(c)}>{label(c)}</Button>
          ))}
        </div>
      )}
      <div className="relative max-w-sm">
        <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="File to a claim: reg, CLM number, client or ref…" className="h-8 pl-8 text-sm" />
      </div>
      {results.length > 0 && (
        <div className="rounded-md border border-border bg-card divide-y max-w-sm">
          {results.map((c) => (
            <button key={c.id} type="button" disabled={busy} onClick={() => onPick(c)} className="w-full text-left px-2.5 py-1.5 text-sm hover:bg-muted">{label(c)}</button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Unfiled emails: emails from the connected Microsoft 365 mailboxes that no claim
 * could be found for. File each one to its claim (it's then logged on the claim and
 * moved to Filed in Outlook) or dismiss it. Below, what was filed recently.
 */
export default function UnfiledEmails() {
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = useState(null);

  const { data: emails = [], isLoading } = useQuery({
    queryKey: ['emailMessages'],
    queryFn: () => base44.entities.EmailMessage.list('-received_at', 300),
    refetchInterval: 60000,
  });
  const { data: claims = [] } = useQuery({
    queryKey: ['claimsForEmailPicker'],
    queryFn: () => base44.entities.Claim.list('-created_date', 2000),
    staleTime: 5 * 60 * 1000,
  });
  const claimById = useMemo(() => Object.fromEntries(claims.map((c) => [c.id, c])), [claims]);

  const unmatched = emails.filter((e) => e.status === 'unmatched');
  const filed = emails.filter((e) => e.status === 'filed').slice(0, 30);

  const run = async (payload, okText) => {
    setBusyId(payload.email_id);
    try {
      const res = await base44.functions.invoke('emailInbox', payload);
      if (res?.data?.error) throw new Error(res.data.error);
      notify(okText(res?.data));
      queryClient.invalidateQueries({ queryKey: ['emailMessages'] });
    } catch (e) {
      notifyError('That didn’t work', e);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto overscroll-contain p-3 pb-8 lg:p-0 lg:pr-1 lg:pb-6 space-y-4" style={{ WebkitOverflowScrolling: 'touch' }}>
      <PageHeader
        title="Unfiled emails"
        icon={Inbox}
        subtitle={isLoading ? 'Loading…' : `${unmatched.length} email${unmatched.length === 1 ? '' : 's'} waiting for a claim · filed ones are logged on the claim and moved to "Filed" in Outlook`}
      />

      <section className="space-y-2">
        {!isLoading && unmatched.length === 0 && (
          <div className="rounded-2xl bg-card shadow-card p-6 text-sm text-muted-foreground flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-success-fg" /> Nothing waiting. Every email has been filed or dismissed.
          </div>
        )}
        {unmatched.map((e) => {
          const busy = busyId === e.id;
          const candidates = (e.candidate_claim_ids || []).map((id) => claimById[id]).filter(Boolean);
          return (
            <article key={e.id} className="rounded-2xl bg-card shadow-card p-4 space-y-2">
              <div className="flex items-start gap-3">
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-sm truncate">{e.subject || '(no subject)'}</div>
                  <div className="text-xs text-muted-foreground">
                    {e.from_name && e.from_name !== e.from_address ? `${e.from_name} <${e.from_address}>` : e.from_address} · to {e.mailbox} · {fmt(e.received_at)}
                    {e.has_attachments && <span className="inline-flex items-center gap-0.5 ml-1.5"><Paperclip className="w-3 h-3" />attachments</span>}
                  </div>
                </div>
                <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs text-muted-foreground" disabled={busy}
                  onClick={() => run({ action: 'dismiss', email_id: e.id }, () => 'Dismissed. The email stays in Outlook as it is.')}>
                  <X className="w-3.5 h-3.5" /> Not a claim email
                </Button>
              </div>
              {e.body_preview && <p className="text-sm text-foreground/80 line-clamp-3">{e.body_preview}</p>}
              <p className="text-xs text-warning-fg">{e.match_reason}</p>
              <div className="flex items-center gap-2">
                {busy && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
                <div className="flex-1">
                  <ClaimPicker claims={claims} candidates={candidates} busy={busy}
                    onPick={(c) => run({ action: 'assign', email_id: e.id, claim_id: c.id }, (d) => `Filed to ${d?.job_number || c.job_number}`)} />
                </div>
              </div>
            </article>
          );
        })}
      </section>

      {filed.length > 0 && (
        <section className="rounded-2xl bg-card shadow-card p-4">
          <h2 className="text-sm font-semibold mb-2">Recently filed</h2>
          <div className="divide-y">
            {filed.map((e) => (
              <div key={e.id} className="py-2 flex items-center gap-3 text-sm">
                <div className="flex-1 min-w-0">
                  <div className="truncate">{e.subject || '(no subject)'}</div>
                  <div className="text-xs text-muted-foreground truncate">
                    {e.from_address} · {fmt(e.received_at)} · {e.update_type} · {e.filed_by === 'auto' ? `auto: ${e.match_reason}` : `by ${e.filed_by}`}
                  </div>
                </div>
                <a href={claimLink(e.claim_id)} className="text-xs font-medium text-link inline-flex items-center gap-1 shrink-0">
                  {e.job_number} <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
