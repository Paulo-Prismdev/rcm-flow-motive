import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Inbox, Paperclip, CheckCircle2, X, Loader2, ExternalLink, Search, Check, Clock, MinusCircle, ArrowUpRight, ArrowDownLeft } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import PageHeader from '@/components/shared/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createPageUrl } from '@/utils';
import { notify, notifyError } from '@/lib/dialogs';

const fmt = (iso) => (iso ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : '');
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const claimLink = (id) => `${createPageUrl('Claims')}?id=${encodeURIComponent(id)}`;
const todayISO = () => new Date().toISOString().slice(0, 10);
const tomorrowISO = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10);
function age(iso) {
  if (!iso) return '';
  const h = Math.floor((Date.now() - new Date(iso).getTime()) / 3600000);
  if (h < 1) return 'just now';
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

const call = async (payload) => {
  const res = await base44.functions.invoke('emailInbox', payload);
  if (res?.data?.error) throw new Error(res.data.error);
  return res.data;
};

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
          {candidates.map((c) => <Button key={c.id} size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={() => onPick(c)}>{label(c)}</Button>)}
        </div>
      )}
      <div className="relative max-w-sm">
        <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="File to a claim: reg, CLM number, client or ref…" className="h-8 pl-8 text-sm" />
      </div>
      {results.length > 0 && (
        <div className="rounded-md border border-border bg-card divide-y max-w-sm">
          {results.map((c) => <button key={c.id} type="button" disabled={busy} onClick={() => onPick(c)} className="w-full text-left px-2.5 py-1.5 text-sm hover:bg-muted">{label(c)}</button>)}
        </div>
      )}
    </div>
  );
}

function Sender({ e }) {
  return (
    <span>{e.from_name && e.from_name !== e.from_address ? `${e.from_name} <${e.from_address}>` : e.from_address}</span>
  );
}

/**
 * Email queue. To deal with: every email filed onto a claim waits here until someone
 * deals with it (a reply in the thread from Outlook closes it by itself). Unfiled: emails
 * no claim could be found for. Filed: what was logged recently, in and out.
 */
export default function EmailQueue() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState('todo');
  const [busyId, setBusyId] = useState(null);
  const [laterFor, setLaterFor] = useState(null);
  const [laterDate, setLaterDate] = useState(tomorrowISO());

  const { data: emails = [], isLoading } = useQuery({
    queryKey: ['emailMessages'],
    queryFn: () => base44.entities.EmailMessage.list('-received_at', 500),
    refetchInterval: 60000,
  });
  const { data: claims = [] } = useQuery({
    queryKey: ['claimsForEmailPicker'],
    queryFn: () => base44.entities.Claim.list('-created_date', 2000),
    staleTime: 5 * 60 * 1000,
  });
  const claimById = useMemo(() => Object.fromEntries(claims.map((c) => [c.id, c])), [claims]);

  const today = todayISO();
  const todo = emails
    .filter((e) => e.status === 'filed' && e.direction !== 'outgoing' && (e.action_status === 'open' || (e.action_status === 'later' && (e.action_due || '') <= today)))
    .sort((a, b) => String(a.received_at).localeCompare(String(b.received_at)));
  const snoozed = emails.filter((e) => e.action_status === 'later' && (e.action_due || '') > today).length;
  const unmatched = emails.filter((e) => e.status === 'unmatched');
  const filed = emails.filter((e) => e.status === 'filed').slice(0, 50);

  const act = async (payload, okText) => {
    setBusyId(payload.email_id);
    try {
      const d = await call(payload);
      if (okText) notify(okText(d));
      queryClient.invalidateQueries({ queryKey: ['emailMessages'] });
    } catch (e) { notifyError('That didn’t work', e); } finally { setBusyId(null); setLaterFor(null); }
  };

  const tabs = [
    { id: 'todo', label: 'To deal with', n: todo.length },
    { id: 'unfiled', label: 'Unfiled', n: unmatched.length },
    { id: 'filed', label: 'Filed', n: null },
  ];

  return (
    <div className="h-full min-h-0 overflow-y-auto overscroll-contain p-3 pb-8 lg:p-0 lg:pr-1 lg:pb-6 space-y-4" style={{ WebkitOverflowScrolling: 'touch' }}>
      <PageHeader
        title="Email queue"
        icon={Inbox}
        subtitle={isLoading ? 'Loading…' : `${todo.length} to deal with${todo[0] ? ` · oldest ${age(todo[0].received_at)}` : ''}${snoozed ? ` · ${snoozed} snoozed` : ''} · ${unmatched.length} unfiled`}
      />

      <div role="tablist" className="inline-flex rounded-lg bg-muted p-0.5">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} type="button" onClick={() => setTab(t.id)}
            className={`h-8 px-3 rounded-md text-[13px] font-medium ${tab === t.id ? 'bg-card shadow-card' : 'text-muted-foreground'}`}>
            {t.label}{t.n != null && <span className="ml-1.5 tabular-nums">{t.n}</span>}
          </button>
        ))}
      </div>

      {tab === 'todo' && (
        <section className="space-y-2">
          {!isLoading && todo.length === 0 && (
            <div className="rounded-2xl bg-card shadow-card p-6 text-sm text-muted-foreground flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-success-fg" /> All dealt with. Replying in Outlook clears an email from here by itself.
            </div>
          )}
          {todo.map((e) => {
            const busy = busyId === e.id;
            const claim = claimById[e.claim_id];
            return (
              <article key={e.id} className="rounded-2xl bg-card shadow-card p-4 space-y-2">
                <div className="flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <a href={claimLink(e.claim_id)} className="text-xs font-bold rounded bg-primary text-primary-foreground px-1.5 py-0.5 inline-flex items-center gap-1">
                        {e.job_number}{claim?.reg ? ` · ${String(claim.reg).toUpperCase()}` : ''} <ExternalLink className="w-3 h-3" />
                      </a>
                      <span className="text-xs text-muted-foreground">{e.update_type}</span>
                      {e.action_status === 'later' && <span className="text-xs text-info-fg">snoozed until {e.action_due}</span>}
                    </div>
                    <div className="font-semibold text-sm mt-1 truncate">{e.subject || '(no subject)'}</div>
                    <div className="text-xs text-muted-foreground">
                      <Sender e={e} /> · {fmt(e.received_at)} ({age(e.received_at)})
                      {e.has_attachments && <span className="inline-flex items-center gap-0.5 ml-1.5"><Paperclip className="w-3 h-3" />attachments</span>}
                    </div>
                  </div>
                </div>
                {e.body_preview && <p className="text-sm text-foreground/80 line-clamp-3">{e.body_preview}</p>}
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button size="sm" className="h-8 gap-1.5" disabled={busy} onClick={() => act({ action: 'setAction', email_id: e.id, action_status: 'done' })}>
                    <Check className="w-3.5 h-3.5" /> Dealt with
                  </Button>
                  <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={busy} onClick={() => act({ action: 'setAction', email_id: e.id, action_status: 'no_action' })}>
                    <MinusCircle className="w-3.5 h-3.5" /> Nothing needed
                  </Button>
                  {laterFor === e.id ? (
                    <span className="inline-flex items-center gap-1.5">
                      <Input type="date" value={laterDate} min={tomorrowISO()} onChange={(ev) => setLaterDate(ev.target.value)} className="h-8 w-40 text-sm" />
                      <Button size="sm" variant="outline" className="h-8" disabled={busy || !laterDate}
                        onClick={() => act({ action: 'setAction', email_id: e.id, action_status: 'later', action_due: laterDate }, () => `Snoozed until ${laterDate}`)}>Snooze</Button>
                      <Button size="sm" variant="ghost" className="h-8" onClick={() => setLaterFor(null)}>Cancel</Button>
                    </span>
                  ) : (
                    <Button size="sm" variant="ghost" className="h-8 gap-1.5" disabled={busy} onClick={() => { setLaterFor(e.id); setLaterDate(tomorrowISO()); }}>
                      <Clock className="w-3.5 h-3.5" /> Later
                    </Button>
                  )}
                  {busy && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
                </div>
              </article>
            );
          })}
        </section>
      )}

      {tab === 'unfiled' && (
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
                      <Sender e={e} /> · to {e.mailbox} · {fmt(e.received_at)}
                      {e.has_attachments && <span className="inline-flex items-center gap-0.5 ml-1.5"><Paperclip className="w-3 h-3" />attachments</span>}
                    </div>
                  </div>
                  <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs text-muted-foreground" disabled={busy}
                    onClick={() => act({ action: 'dismiss', email_id: e.id }, () => 'Dismissed. The email stays in Outlook as it is.')}>
                    <X className="w-3.5 h-3.5" /> Not a claim email
                  </Button>
                </div>
                {e.body_preview && <p className="text-sm text-foreground/80 line-clamp-3">{e.body_preview}</p>}
                <p className="text-xs text-warning-fg">{e.match_reason}</p>
                <div className="flex items-center gap-2">
                  {busy && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
                  <div className="flex-1">
                    <ClaimPicker claims={claims} candidates={candidates} busy={busy}
                      onPick={(c) => act({ action: 'assign', email_id: e.id, claim_id: c.id }, (d) => `Filed to ${d?.job_number || c.job_number}`)} />
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {tab === 'filed' && (
        <section className="rounded-2xl bg-card shadow-card p-4">
          {filed.length === 0 && <div className="text-sm text-muted-foreground">Nothing filed yet.</div>}
          <div className="divide-y">
            {filed.map((e) => (
              <div key={e.id} className="py-2 flex items-center gap-3 text-sm">
                {e.direction === 'outgoing'
                  ? <ArrowUpRight className="w-4 h-4 text-info-fg shrink-0" aria-label="Sent" />
                  : <ArrowDownLeft className="w-4 h-4 text-success-fg shrink-0" aria-label="Received" />}
                <div className="flex-1 min-w-0">
                  <div className="truncate">{e.subject || '(no subject)'}</div>
                  <div className="text-xs text-muted-foreground truncate">
                    {e.direction === 'outgoing' ? `sent from ${e.mailbox} to ${e.to_addresses}` : e.from_address} · {fmt(e.received_at)} · {e.update_type}
                    {e.direction !== 'outgoing' && e.action_status && e.action_status !== 'open' && e.action_status !== 'none' && (
                      <> · {e.action_status === 'done' ? `dealt with${e.resolved_by ? ` (${e.resolved_by})` : ''}` : e.action_status === 'no_action' ? 'nothing needed' : `snoozed to ${e.action_due}`}</>
                    )}
                  </div>
                </div>
                <a href={claimLink(e.claim_id)} className="text-xs font-medium text-link inline-flex items-center gap-1 shrink-0">{e.job_number} <ExternalLink className="w-3 h-3" /></a>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
