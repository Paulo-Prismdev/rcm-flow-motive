import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ExternalLink, Search, Star } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import PageHeader from '@/components/shared/PageHeader';
import { createPageUrl } from '@/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { logActivity } from '@/components/shared/useActivityLogger';
import {
  PLATFORMS, STAGES, describeReviewChange, fmtDate, isReviewable, overdueInfo, received, returnedDate,
  reviewStage, reviewTotals,
} from '@/components/shared/reviewTracking';
import useReviewConfig from '@/components/reviews/useReviewConfig';
import ReviewLinksCard from '@/components/reviews/ReviewLinksCard';
import ReviewTracker from '@/components/reviews/ReviewTracker';
import FeedbackDashboard from '@/components/reviews/FeedbackDashboard';
import { PlatformBadge, StageBadge } from '@/components/reviews/ReviewBits';

const FILTERS = [
  { id: 'open', label: 'Needs action' },
  { id: 'overdue', label: 'Overdue' },
  ...STAGES.map((s) => ({ id: s.id, label: s.label })),
  { id: 'all', label: 'All' },
];
const OPEN = new Set(['to_call', 'to_send', 'awaiting']);

function Tile({ label, value, sub, tone, onClick, active }) {
  const tones = { warning: 'text-warning-fg', danger: 'text-danger-fg', success: 'text-success-fg' };
  return (
    <button
      type="button" onClick={onClick} aria-pressed={active}
      className={`text-left rounded-xl bg-card shadow-card p-3 hover:ring-1 hover:ring-border transition ${active ? 'ring-2 ring-primary' : ''}`}
    >
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-2xl font-bold leading-tight ${tones[tone] || ''}`}>{value}</div>
      {sub && <div className="text-[11px] text-muted-foreground mt-0.5">{sub}</div>}
    </button>
  );
}

/**
 * Reviews: every repaired vehicle that has gone back to the client, and where it
 * is in asking for a Trustpilot or Google review — call to check they're happy,
 * send the links, record the review. Nothing is sent from here; it is a tracker.
 */
export default function Reviews() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { config, configs } = useReviewConfig();
  const [filter, setFilter] = useState('open');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState(null);

  const { data: currentUser } = useQuery({ queryKey: ['currentUser'], queryFn: () => base44.auth.me() });
  const canManage = currentUser?.user_type === 'internal'
    && (['admin', 'super_admin', 'company_admin'].includes(currentUser?.role) || currentUser?.can_manage_permissions);
  const userName = currentUser?.full_name || currentUser?.email || '';

  const { data: claims = [], isLoading } = useQuery({
    queryKey: ['review-claims'],
    queryFn: () => base44.entities.Claim.list('-updated_date', 2000),
  });

  const returned = useMemo(
    () => claims.filter(isReviewable).sort((a, b) => (returnedDate(b) > returnedDate(a) ? 1 : -1)),
    [claims],
  );
  const totals = useMemo(() => reviewTotals(returned), [returned]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return returned.filter((c) => {
      const stage = reviewStage(c);
      if (filter === 'open' && !OPEN.has(stage)) return false;
      if (filter === 'overdue' && !overdueInfo(c).overdue) return false;
      if (!['open', 'overdue', 'all'].includes(filter) && stage !== filter) return false;
      if (!q) return true;
      return [c.job_number, c.client_name, c.reg, c.claim_ref, c.bodyshop]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [returned, filter, search]);

  const openClaim = returned.find((c) => c.id === openId) || null;

  const update = async (claim, patch) => {
    const saved = await base44.entities.Claim.update(claim.id, patch);
    queryClient.setQueryData(['review-claims'], (list = []) => list.map((c) => (c.id === claim.id ? { ...c, ...patch, ...(saved || {}) } : c)));
    const line = describeReviewChange(patch);
    if (line) {
      logActivity({ parentId: claim.id, parentType: 'Claim', action: 'update', fieldName: 'Reviews', description: `${line}${userName ? ` (${userName})` : ''}` });
    }
  };

  const goToClaim = (id) => navigate(`${createPageUrl('Claims')}?id=${id}&section=reviews`);
  const tile = (id) => ({ onClick: () => setFilter(id), active: filter === id });

  return (
    <div className="h-full min-h-0 overflow-y-auto overscroll-contain p-3 pb-8 lg:p-0 lg:pr-1 lg:pb-6 space-y-4" style={{ WebkitOverflowScrolling: 'touch' }}>
      <PageHeader
        title="Reviews"
        icon={Star}
        subtitle={isLoading ? 'Loading returned jobs…' : `${totals.returned} returned job${totals.returned === 1 ? '' : 's'} · ${totals.to_call + totals.to_send} to action`}
        filters={<div className="flex items-center gap-1.5">{PLATFORMS.map((p) => <PlatformBadge key={p.id} platform={config[p.id]} size="sm" />)}</div>}
      />

      {!isLoading && <FeedbackDashboard claims={returned} config={config} />}

      <ReviewLinksCard config={config} configs={configs} canManage={canManage} />

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        <Tile label="To call" value={totals.to_call} sub="Good or bad feedback?" {...tile('to_call')} />
        <Tile label="Ready to send" value={totals.to_send} sub="Good, links not sent yet" {...tile('to_send')} />
        <Tile label="Awaiting review" value={totals.awaiting} sub="Links sent" {...tile('awaiting')} />
        <Tile label="Overdue" value={totals.overdue} tone={totals.overdue ? 'warning' : ''} sub="Call or review late" {...tile('overdue')} />
        <Tile label="Reviews received" value={totals.withReview} tone="success" sub={`Trustpilot ${totals.trustpilot} · Google ${totals.google}`} {...tile('reviewed')} />
        <Tile label="Conversion" value={totals.conversion === null ? '—' : `${totals.conversion}%`} sub={totals.sent ? `${totals.sentReviewed} of ${totals.sent} sent links reviewed` : 'No links sent yet'} onClick={() => setFilter('all')} active={false} />
      </div>
      {totals.not_happy > 0 && (
        <button type="button" onClick={() => setFilter('not_happy')} className="w-full text-left rounded-xl bg-danger-bg text-danger-fg px-3 py-2 text-sm font-medium flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" aria-hidden="true" />
          {totals.not_happy} job{totals.not_happy === 1 ? '' : 's'} with bad feedback
        </button>
      )}

      <section className="rounded-2xl bg-card shadow-card">
        <div className="flex flex-wrap items-center gap-2 p-3 border-b border-border">
          <div className="flex flex-wrap gap-1">
            {FILTERS.map((f) => (
              <button
                key={f.id} type="button" onClick={() => setFilter(f.id)} aria-pressed={filter === f.id}
                className={`px-2.5 py-1 rounded-full text-xs font-medium ${filter === f.id ? 'bg-primary text-primary-foreground' : 'hover:bg-muted text-muted-foreground'}`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="relative ml-auto w-full sm:w-64">
            <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search claim, client, reg" className="pl-8 h-9" aria-label="Search" />
          </div>
        </div>

        {isLoading ? (
          <div className="p-4 space-y-2">{Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-12 rounded-lg bg-muted animate-pulse" />)}</div>
        ) : shown.length === 0 ? (
          <p className="p-6 text-sm text-muted-foreground text-center">Nothing here.</p>
        ) : (
          <ul className="divide-y divide-border">
            {shown.map((c) => {
              const stage = reviewStage(c);
              const od = overdueInfo(c);
              return (
                <li key={c.id}>
                  <button type="button" onClick={() => setOpenId(c.id)} className="w-full text-left px-3 py-2.5 hover:bg-muted/50 flex flex-wrap items-center gap-x-4 gap-y-1">
                    <div className="min-w-0 flex-1 basis-56">
                      <div className="text-sm font-semibold truncate">{c.job_number || 'Claim'} · {c.client_name || 'No client name'}</div>
                      <div className="text-xs text-muted-foreground truncate">
                        {[c.reg, c.bodyshop, stage === 'not_happy' && c.review_unhappy_reason ? `Reason: ${c.review_unhappy_reason}` : '', stage === 'declined' && c.review_no_link_reason ? `No links: ${c.review_no_link_reason}` : ''].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    <div className="text-xs text-muted-foreground w-28">Returned {fmtDate(returnedDate(c))}</div>
                    <div className="flex items-center gap-1.5 w-40">
                      <StageBadge stage={stage} />
                      {od.overdue && <AlertTriangle className="w-4 h-4 text-warning-fg" aria-label={od.label} />}
                    </div>
                    <div className="flex items-center gap-1 w-44">
                      {PLATFORMS.filter((p) => received(c, p.id)).map((p) => <PlatformBadge key={p.id} platform={config[p.id]} size="sm" />)}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Dialog open={!!openClaim} onOpenChange={(o) => !o && setOpenId(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          {openClaim && (
            <>
              <DialogHeader>
                <DialogTitle>{openClaim.job_number || 'Claim'} · {openClaim.client_name || 'Client'}</DialogTitle>
                <DialogDescription>
                  {[openClaim.reg, openClaim.client_phone, openClaim.client_email].filter(Boolean).join(' · ')}
                </DialogDescription>
              </DialogHeader>
              <ReviewTracker claim={openClaim} config={config} userName={userName} onUpdate={(patch) => update(openClaim, patch)} />
              <div className="flex justify-end">
                <Button variant="outline" size="sm" className="gap-1.5" onClick={() => goToClaim(openClaim.id)}>
                  <ExternalLink className="w-3.5 h-3.5" /> Open claim
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
