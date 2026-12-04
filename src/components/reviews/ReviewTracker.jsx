import React, { useEffect, useState } from 'react';
import { Check, Copy, Phone, Send, Smile, Frown, MinusCircle, RotateCcw, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/use-toast';
import {
  PLATFORMS, SEND_METHODS, UNHAPPY_REASONS, fmtDate, linksSent, overdueInfo, received, returnedDate,
  reviewMessage, reviewStage, sentPlatforms, today,
} from '@/components/shared/reviewTracking';
import { PlatformBadge, StageBadge, StarRating, copyText } from './ReviewBits';

const CLEAR_ALL = {
  review_check_status: '', review_check_date: null, review_check_by: '', review_check_note: '', review_unhappy_reason: '',
  review_links_sent_date: null, review_links_sent_by: '', review_links_sent_via: '', review_links_platforms: [],
  review_trustpilot_received: false, review_trustpilot_date: null, review_trustpilot_rating: null,
  review_google_received: false, review_google_date: null, review_google_rating: null,
};

function Step({ n, title, done, children }) {
  return (
    <div className="rounded-xl border border-border p-3 md:p-4">
      <div className="flex items-center gap-2 mb-2.5">
        <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${done ? 'bg-success-bg text-success-fg' : 'bg-muted text-muted-foreground'}`}>
          {done ? <Check className="w-3.5 h-3.5" aria-label="Done" /> : n}
        </span>
        <h4 className="text-sm font-semibold">{title}</h4>
      </div>
      {children}
    </div>
  );
}

/**
 * The review steps for one returned job: the satisfaction call, the links sent,
 * and the reviews seen. Used on the claim (Reviews section) and on the Reviews page.
 * onUpdate(patch) saves to the claim.
 */
export default function ReviewTracker({ claim, onUpdate, config, userName = '', canEdit = true }) {
  const { toast } = useToast();
  const [note, setNote] = useState(claim.review_check_note || '');
  const [method, setMethod] = useState(claim.review_links_sent_via || '');
  const configured = PLATFORMS.filter((p) => config[p.id]?.link).map((p) => p.id);
  const [chosen, setChosen] = useState(linksSent(claim) ? sentPlatforms(claim) : (configured.length ? configured : PLATFORMS.map((p) => p.id)));
  const [busy, setBusy] = useState(false);
  // Not happy asks for a reason before it saves.
  const [unhappyOpen, setUnhappyOpen] = useState(false);
  const [reason, setReason] = useState(claim.review_unhappy_reason || '');

  useEffect(() => {
    setNote(claim.review_check_note || ''); setMethod(claim.review_links_sent_via || '');
    setReason(claim.review_unhappy_reason || ''); setUnhappyOpen(false);
  }, [claim.id]);

  const returned = returnedDate(claim);
  const stage = reviewStage(claim);
  const overdue = overdueInfo(claim);
  const check = claim.review_check_status || '';
  const sent = linksSent(claim);

  const save = async (patch, message) => {
    setBusy(true);
    try { await onUpdate(patch); if (message) toast({ title: message }); }
    catch { toast({ title: 'That did not save. Please try again.', variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  if (!returned) {
    return (
      <p className="text-sm text-muted-foreground">
        Review tracking starts once the vehicle has a returned-to-client date.
      </p>
    );
  }

  const setCheck = (status) => save({
    review_check_status: status,
    review_check_date: claim.review_check_date || today(),
    review_check_by: userName || claim.review_check_by || '',
    review_check_note: note,
    review_unhappy_reason: status === 'not_happy' ? reason : '',
  }, status === 'happy' ? 'Client happy: ready to send the links' : status === 'not_happy' ? 'Marked not happy' : 'Marked as no review wanted');

  const toggle = (id) => setChosen((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  const message = reviewMessage(claim, config, chosen);
  const missingLinks = chosen.filter((id) => !config[id]?.link);

  const markSent = () => {
    if (!chosen.length) { toast({ title: 'Choose at least one review site', variant: 'destructive' }); return; }
    if (!method) { toast({ title: 'Choose how the links were sent', variant: 'destructive' }); return; }
    save({
      review_links_sent_date: today(), review_links_sent_by: userName, review_links_sent_via: method,
      review_links_platforms: chosen,
    }, 'Review links marked as sent');
  };

  const setReceived = (id, on) => save({
    [`review_${id}_received`]: on,
    [`review_${id}_date`]: on ? today() : null,
    ...(on ? {} : { [`review_${id}_rating`]: null }),
  }, on ? `${config[id]?.name || id} review recorded` : undefined);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StageBadge stage={stage} />
        <span className="text-muted-foreground">Returned to client {fmtDate(returned)}</span>
        {overdue.overdue && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-warning-bg text-warning-fg text-xs font-semibold">
            <AlertTriangle className="w-3 h-3" aria-hidden="true" /> {overdue.label}
          </span>
        )}
      </div>

      {/* 1. Satisfaction call */}
      <Step n={1} title="Check the client is happy with the repair" done={!!check}>
        {check ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <p>
              <span className="font-semibold">
                {check === 'happy' ? 'Happy with the repair' : check === 'not_happy' ? 'Not happy with the repair' : 'Happy, but did not want to leave a review'}
              </span>
              <span className="text-muted-foreground"> · {fmtDate(claim.review_check_date)}{claim.review_check_by ? ` · ${claim.review_check_by}` : ''}</span>
              {check === 'not_happy' && claim.review_unhappy_reason && <span className="block text-danger-fg font-medium mt-1">Reason: {claim.review_unhappy_reason}</span>}
              {claim.review_check_note && <span className="block text-muted-foreground mt-1">“{claim.review_check_note}”</span>}
            </p>
            {canEdit && !sent && (
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => save({ review_check_status: '', review_check_date: null, review_check_by: '', review_unhappy_reason: '' })} className="gap-1.5 h-8">
                <RotateCcw className="w-3.5 h-3.5" /> Change
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            <p className="text-xs text-muted-foreground flex items-center gap-1.5">
              <Phone className="w-3.5 h-3.5" aria-hidden="true" />
              Call {claim.client_name || 'the client'}{claim.client_phone ? ` on ${claim.client_phone}` : ''} to make sure they’re happy before asking for a review.
            </p>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={unhappyOpen ? 'What did the client say? (optional)' : 'Note from the call (optional)'} rows={2} disabled={!canEdit} />
            {unhappyOpen ? (
              <div className="rounded-lg border border-danger-fg/30 bg-danger-bg/40 p-3 space-y-2.5">
                <p className="text-xs font-semibold text-danger-fg">Why isn’t the client happy?</p>
                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Reason">
                  {UNHAPPY_REASONS.map((r) => (
                    <button
                      key={r} type="button" role="radio" aria-checked={reason === r} onClick={() => setReason(r)}
                      className={`px-2.5 py-1 rounded-full text-xs font-medium border ${reason === r ? 'bg-danger-fg text-white border-danger-fg' : 'bg-card border-border hover:bg-muted'}`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
                {reason === 'Other' && !note.trim() && <p className="text-xs text-muted-foreground">Add a note above to say what the issue is.</p>}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="destructive" disabled={busy || !reason || (reason === 'Other' && !note.trim())} onClick={() => setCheck('not_happy')} className="gap-1.5"><Frown className="w-4 h-4" /> Save as not happy</Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setUnhappyOpen(false); setReason(''); }}>Cancel</Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy || !canEdit} onClick={() => setCheck('happy')} className="gap-1.5"><Smile className="w-4 h-4" /> Happy</Button>
                <Button size="sm" variant="outline" disabled={busy || !canEdit} onClick={() => setUnhappyOpen(true)} className="gap-1.5 text-danger-fg"><Frown className="w-4 h-4" /> Not happy</Button>
                <Button size="sm" variant="outline" disabled={busy || !canEdit} onClick={() => setCheck('declined')} className="gap-1.5"><MinusCircle className="w-4 h-4" /> Happy, no review wanted</Button>
              </div>
            )}
          </div>
        )}
        {check === 'not_happy' && (
          <p className="mt-2 text-xs text-danger-fg">No review links should be sent. Resolve the client’s concern on the claim first.</p>
        )}
      </Step>

      {/* 2. Send the links */}
      {check === 'happy' && (
        <Step n={2} title="Send the review links" done={sent}>
          {sent ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <p className="flex flex-wrap items-center gap-1.5">
                {sentPlatforms(claim).map((id) => <PlatformBadge key={id} platform={config[id]} size="sm" />)}
                <span className="text-muted-foreground">sent by {claim.review_links_sent_via || '—'} · {fmtDate(claim.review_links_sent_date)}{claim.review_links_sent_by ? ` · ${claim.review_links_sent_by}` : ''}</span>
              </p>
              {canEdit && (
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => save({ review_links_sent_date: null, review_links_sent_by: '', review_links_sent_via: '', review_links_platforms: [] })} className="gap-1.5 h-8">
                  <RotateCcw className="w-3.5 h-3.5" /> Undo
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {PLATFORMS.map((p) => {
                  const on = chosen.includes(p.id);
                  const link = config[p.id]?.link;
                  return (
                    <div key={p.id} className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 ${on ? 'border-primary bg-primary/5' : 'border-border'}`}>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="checkbox" checked={on} onChange={() => toggle(p.id)} className="w-4 h-4" />
                        <PlatformBadge platform={config[p.id]} size="sm" />
                      </label>
                      <Button
                        type="button" variant="ghost" size="sm" className="h-7 px-2 gap-1"
                        disabled={!link}
                        onClick={() => copyText(link, toast, `${p.name} link`)}
                        title={link || 'Add this link on the Reviews page'}
                      >
                        <Copy className="w-3.5 h-3.5" /> Link
                      </Button>
                    </div>
                  );
                })}
              </div>
              {missingLinks.length > 0 && (
                <p className="text-xs text-warning-fg">
                  No link saved yet for {missingLinks.map((id) => config[id]?.name).join(' and ')}. Add it on the Reviews page.
                </p>
              )}
              <div className="rounded-lg bg-muted/60 p-3">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-xs font-semibold text-muted-foreground">Message to send</span>
                  <Button type="button" variant="outline" size="sm" className="h-7 gap-1" disabled={!chosen.length} onClick={() => copyText(message, toast, 'Message')}>
                    <Copy className="w-3.5 h-3.5" /> Copy message
                  </Button>
                </div>
                <pre className="whitespace-pre-wrap text-xs font-sans text-foreground">{message}</pre>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-muted-foreground">Sent by</span>
                {SEND_METHODS.map((m) => (
                  <button
                    key={m} type="button" onClick={() => setMethod(m)} aria-pressed={method === m}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium border ${method === m ? 'bg-primary text-primary-foreground border-primary' : 'border-border hover:bg-muted'}`}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" disabled={busy || !canEdit || !method || !chosen.length} onClick={markSent} className="gap-1.5"><Send className="w-4 h-4" /> Mark links as sent</Button>
                {(!method || !chosen.length) && (
                  <span className="text-xs text-warning-fg">
                    {!chosen.length ? 'Tick at least one review site above' : 'Choose how you sent them (Text, WhatsApp, Email…) first'}
                  </span>
                )}
              </div>
            </div>
          )}
        </Step>
      )}

      {/* 3. Reviews seen */}
      {check === 'happy' && sent && (
        <Step n={3} title="Record the reviews left" done={stage === 'reviewed'}>
          <div className="space-y-2">
            {sentPlatforms(claim).map((id) => {
              const on = received(claim, id);
              return (
                <div key={id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input type="checkbox" checked={on} disabled={busy || !canEdit} onChange={(e) => setReceived(id, e.target.checked)} className="w-4 h-4" />
                    <PlatformBadge platform={config[id]} size="sm" />
                    <span className="text-sm">{on ? `Review left · ${fmtDate(claim[`review_${id}_date`])}` : 'No review yet'}</span>
                  </label>
                  {on && (
                    <StarRating
                      label={`${config[id]?.name} rating`}
                      value={claim[`review_${id}_rating`] || null}
                      onChange={(v) => canEdit && save({ [`review_${id}_rating`]: v })}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </Step>
      )}

      {canEdit && (check || sent) && (
        <div className="flex justify-end">
          <Button
            variant="ghost" size="sm" className="h-7 text-xs text-muted-foreground gap-1"
            disabled={busy}
            onClick={() => { if (window.confirm('Clear all review tracking for this job?')) save(CLEAR_ALL, 'Review tracking cleared'); }}
          >
            <RotateCcw className="w-3 h-3" /> Start again
          </Button>
        </div>
      )}
    </div>
  );
}
