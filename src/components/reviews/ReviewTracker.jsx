import React, { useEffect, useState } from 'react';
import { Check, Copy, Phone, Send, ThumbsUp, ThumbsDown, Ban, RotateCcw, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/use-toast';
import {
  NO_LINK_REASONS, PLATFORMS, SEND_METHODS, UNHAPPY_REASONS, fmtDate, linksSent, overdueInfo, received, returnedDate,
  reviewMessage, reviewStage, sentPlatforms, today,
} from '@/components/shared/reviewTracking';
import { PlatformBadge, StageBadge, StarRating, copyText } from './ReviewBits';

const CLEAR_ALL = {
  review_check_status: '', review_check_date: null, review_check_by: '', review_check_note: '', review_unhappy_reason: '', review_no_link_reason: '',
  review_links_sent_date: null, review_links_sent_by: '', review_links_sent_via: '', review_links_platforms: [],
  review_trustpilot_received: false, review_trustpilot_date: null, review_trustpilot_rating: null,
  review_google_received: false, review_google_date: null, review_google_rating: null,
};

function ReasonPicker({ label, reasons, value, onChange, tone }) {
  const on = tone === 'danger' ? 'bg-danger-fg text-white border-danger-fg' : 'bg-primary text-primary-foreground border-primary';
  return (
    <div className="space-y-1.5">
      <p className={`text-xs font-semibold ${tone === 'danger' ? 'text-danger-fg' : 'text-muted-foreground'}`}>{label}</p>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={label}>
        {reasons.map((r) => (
          <button
            key={r} type="button" role="radio" aria-checked={value === r} onClick={() => onChange(r)}
            className={`px-2.5 py-1 rounded-full text-xs font-medium border ${value === r ? on : 'bg-card border-border hover:bg-muted'}`}
          >
            {r}
          </button>
        ))}
      </div>
    </div>
  );
}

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
  // The call is Good or Bad. Good then asks: send the links, or not (with a reason).
  // Bad asks for a reason. Nothing saves until those are answered.
  const [mode, setMode] = useState(''); // '' | 'good' | 'good_no_links' | 'bad'
  const [reason, setReason] = useState(claim.review_unhappy_reason || '');
  const [noLinkReason, setNoLinkReason] = useState(claim.review_no_link_reason || '');

  useEffect(() => {
    setNote(claim.review_check_note || ''); setMethod(claim.review_links_sent_via || '');
    setReason(claim.review_unhappy_reason || ''); setNoLinkReason(claim.review_no_link_reason || ''); setMode('');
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
    review_no_link_reason: status === 'declined' ? noLinkReason : '',
  }, status === 'happy' ? 'Good feedback: ready to send the links' : status === 'not_happy' ? 'Bad feedback recorded' : 'Good feedback recorded, no links sent');
  const needsNote = (r) => r === 'Other' && !note.trim();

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
      <Step n={1} title="Call the client: good or bad feedback?" done={!!check}>
        {check ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <p>
              <span className={`font-semibold ${check === 'not_happy' ? 'text-danger-fg' : 'text-success-fg'}`}>
                {check === 'happy' ? 'Good feedback – sending review links' : check === 'not_happy' ? 'Bad feedback' : 'Good feedback – review links not sent'}
              </span>
              <span className="text-muted-foreground"> · {fmtDate(claim.review_check_date)}{claim.review_check_by ? ` · ${claim.review_check_by}` : ''}</span>
              {check === 'not_happy' && claim.review_unhappy_reason && <span className="block text-danger-fg font-medium mt-1">Reason: {claim.review_unhappy_reason}</span>}
              {check === 'declined' && claim.review_no_link_reason && <span className="block text-muted-foreground font-medium mt-1">Why no links: {claim.review_no_link_reason}</span>}
              {claim.review_check_note && <span className="block text-muted-foreground mt-1">“{claim.review_check_note}”</span>}
            </p>
            {canEdit && !sent && (
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => save({ review_check_status: '', review_check_date: null, review_check_by: '', review_unhappy_reason: '', review_no_link_reason: '' })} className="gap-1.5 h-8">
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
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={mode === 'bad' ? 'What did the client say? (optional)' : 'Note from the call (optional)'} rows={2} disabled={!canEdit} />

            {mode === '' && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-muted-foreground mr-1">How did the call go?</span>
                <Button size="sm" disabled={busy || !canEdit} onClick={() => setMode('good')} className="gap-1.5 bg-success-fg hover:bg-success-fg/90 text-white"><ThumbsUp className="w-4 h-4" /> Good</Button>
                <Button size="sm" variant="outline" disabled={busy || !canEdit} onClick={() => setMode('bad')} className="gap-1.5 text-danger-fg"><ThumbsDown className="w-4 h-4" /> Bad</Button>
              </div>
            )}

            {mode === 'good' && (
              <div className="rounded-lg border border-border bg-success-bg/40 p-3 space-y-2.5">
                <p className="text-xs font-semibold text-success-fg">Good feedback. Send the review links?</p>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={busy} onClick={() => setCheck('happy')} className="gap-1.5"><Send className="w-4 h-4" /> Yes, send review links</Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setMode('good_no_links')} className="gap-1.5"><Ban className="w-4 h-4" /> No, don’t send links</Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => setMode('')}>Back</Button>
                </div>
              </div>
            )}

            {mode === 'good_no_links' && (
              <div className="rounded-lg border border-border bg-success-bg/40 p-3 space-y-2.5">
                <ReasonPicker label="Good feedback, but why aren’t we sending the links?" reasons={NO_LINK_REASONS} value={noLinkReason} onChange={setNoLinkReason} />
                <p className="text-[11px] text-muted-foreground">This still counts as good feedback in the reports.</p>
                {needsNote(noLinkReason) && <p className="text-xs text-muted-foreground">Add a note above to explain.</p>}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={busy || !noLinkReason || needsNote(noLinkReason)} onClick={() => setCheck('declined')} className="gap-1.5"><ThumbsUp className="w-4 h-4" /> Save as good, no links</Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setMode('good'); setNoLinkReason(''); }}>Back</Button>
                </div>
              </div>
            )}

            {mode === 'bad' && (
              <div className="rounded-lg border border-danger-fg/30 bg-danger-bg/40 p-3 space-y-2.5">
                <ReasonPicker label="Why was the feedback bad?" reasons={UNHAPPY_REASONS} value={reason} onChange={setReason} tone="danger" />
                {needsNote(reason) && <p className="text-xs text-muted-foreground">Add a note above to say what the issue is.</p>}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="destructive" disabled={busy || !reason || needsNote(reason)} onClick={() => setCheck('not_happy')} className="gap-1.5"><ThumbsDown className="w-4 h-4" /> Save as bad feedback</Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setMode(''); setReason(''); }}>Cancel</Button>
                </div>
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
