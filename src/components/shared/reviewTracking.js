import { isTotalLossClaim } from './totalLoss';
import { isCancelledClaim } from './claimOutcome';

/**
 * Review tracking: once a repaired vehicle is back with the client, the handler
 * calls to check they are happy, and if they are, sends our Trustpilot and Google
 * links by whatever route suits them. Nothing is sent from the system: this only
 * records each step, so we can see who is still to be called, who has the links
 * and who has left a review.
 */

export const PLATFORMS = [
  { id: 'trustpilot', name: 'Trustpilot', configKey: 'review_link_trustpilot', logoKey: 'review_logo_trustpilot' },
  { id: 'google', name: 'Google', configKey: 'review_link_google', logoKey: 'review_logo_google' },
];

export const SEND_METHODS = ['Text', 'WhatsApp', 'Email', 'Phone call', 'Other'];

// Good feedback, but we chose not to send the links: why. Still counts as good.
export const NO_LINK_REASONS = [
  'Client not keen on leaving reviews',
  'Good, but not confident enough to ask',
  'Business client – reviews handled centrally',
  'Other',
];

// Why the feedback was bad: one is picked when the call is marked Bad.
export const UNHAPPY_REASONS = [
  'Quality of repair',
  'Paint / colour match',
  'Damage not fully repaired',
  'Took too long',
  'Communication',
  'Vehicle returned dirty',
  'Courtesy car',
  'Other',
];

// Days before a step shows as overdue.
export const CALL_DUE_DAYS = 3;
export const REVIEW_DUE_DAYS = 7;

const DAY = 24 * 60 * 60 * 1000;
const dayOnly = (d) => (d ? String(d).slice(0, 10) : '');
export const today = () => new Date().toISOString().slice(0, 10);
export const daysSince = (date) => {
  const d = dayOnly(date);
  if (!d) return null;
  return Math.floor((Date.parse(today()) - Date.parse(d)) / DAY);
};
const laterOf = (a, b) => {
  const x = dayOnly(a); const y = dayOnly(b);
  if (!x) return y; if (!y) return x;
  return x > y ? x : y;
};

/** The date the repaired vehicle went back to the client, or '' if it hasn't yet. */
export function returnedDate(claim) {
  if (!claim || isTotalLossClaim(claim) || isCancelledClaim(claim)) return '';
  const stage = claim.journey_status || claim.job_status;
  // Back in for rectification: wait for the rectification hand-over.
  if (stage === 'Rectification' && !claim.rectification_hand_over_date) return '';
  return laterOf(claim.hand_over_date, claim.rectification_hand_over_date);
}

export const isReviewable = (claim) => !!returnedDate(claim);

export const linksSent = (claim) => !!claim?.review_links_sent_date;
export const sentPlatforms = (claim) => {
  const list = Array.isArray(claim?.review_links_platforms) ? claim.review_links_platforms : [];
  return list.length ? list : (linksSent(claim) ? PLATFORMS.map((p) => p.id) : []);
};
export const received = (claim, id) => !!claim?.[`review_${id}_received`];
export const receivedCount = (claim) => PLATFORMS.filter((p) => received(claim, p.id)).length;

export const STAGES = [
  { id: 'to_call', label: 'To call', tone: 'info', hint: 'Check the client is happy with the repair' },
  { id: 'to_send', label: 'Ready to send', tone: 'info', hint: 'Client is happy: send the review links' },
  { id: 'awaiting', label: 'Awaiting review', tone: 'warning', hint: 'Links sent, no review seen yet' },
  { id: 'reviewed', label: 'Reviewed', tone: 'success', hint: 'Review left' },
  { id: 'not_happy', label: 'Bad feedback', tone: 'danger', hint: 'Client not happy with the repair' },
  { id: 'declined', label: 'Good – no links', tone: 'muted', hint: 'Good feedback, review links not sent' },
];
export const stageInfo = (id) => STAGES.find((s) => s.id === id) || STAGES[0];

/** Where a returned job is in the review process. */
export function reviewStage(claim) {
  const check = claim?.review_check_status || '';
  if (check === 'not_happy') return 'not_happy';
  if (check === 'declined') return 'declined';
  if (receivedCount(claim) > 0) {
    // Every link we sent has a review against it: done. One of two still open: awaiting.
    const open = sentPlatforms(claim).some((id) => !received(claim, id));
    return open ? 'awaiting' : 'reviewed';
  }
  if (linksSent(claim)) return 'awaiting';
  if (check === 'happy') return 'to_send';
  return 'to_call';
}

/** Overdue: no call 3 days after return, or no review 7 days after the links went. */
export function overdueInfo(claim) {
  const stage = reviewStage(claim);
  if (stage === 'to_call') {
    const d = daysSince(returnedDate(claim));
    if (d !== null && d > CALL_DUE_DAYS) return { overdue: true, label: `Returned ${d} days ago, not called` };
  }
  if (stage === 'awaiting' && receivedCount(claim) === 0) {
    const d = daysSince(claim.review_links_sent_date);
    if (d !== null && d > REVIEW_DUE_DAYS) return { overdue: true, label: `Links sent ${d} days ago, no review yet` };
  }
  return { overdue: false, label: '' };
}

/** Totals for the tiles at the top of the Reviews page. */
export function reviewTotals(claims) {
  const t = { returned: 0, to_call: 0, to_send: 0, awaiting: 0, reviewed: 0, not_happy: 0, declined: 0, overdue: 0, sent: 0, sentReviewed: 0, withReview: 0, trustpilot: 0, google: 0 };
  for (const c of claims) {
    t.returned += 1;
    t[reviewStage(c)] += 1;
    if (overdueInfo(c).overdue) t.overdue += 1;
    if (linksSent(c)) {
      t.sent += 1;
      // Conversion only counts reviews from jobs we actually sent links to; a review
      // recorded without links (e.g. a recurring client's single review) is left out.
      if (receivedCount(c) > 0) t.sentReviewed += 1;
    }
    if (receivedCount(c) > 0) t.withReview += 1;
    if (received(c, 'trustpilot')) t.trustpilot += 1;
    if (received(c, 'google')) t.google += 1;
  }
  t.conversion = t.sent ? Math.round((t.sentReviewed / t.sent) * 100) : null;
  return t;
}

/** The review links and logos held in Settings (AppConfig). */
export function readReviewConfig(configs = []) {
  const get = (key) => configs.find((c) => c.config_key === key)?.config_value || '';
  return Object.fromEntries(PLATFORMS.map((p) => [p.id, { ...p, link: get(p.configKey), logo: get(p.logoKey) }]));
}

const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';

/** A ready-to-paste message with the chosen links, in the client's name. */
export function reviewMessage(claim, config, platformIds) {
  const name = firstName(claim?.client_name);
  const lines = platformIds
    .map((id) => config[id])
    .filter((p) => p?.link)
    .map((p) => `${p.name}: ${p.link}`);
  return [
    `Hi${name ? ` ${name}` : ''},`,
    '',
    'Thank you for choosing RCM Automotive. We’re really pleased you’re happy with the repair to your vehicle.',
    'If you have a minute, we’d be very grateful if you could leave us a short review. It makes a big difference to us.',
    '',
    ...lines,
    '',
    'Many thanks,',
    'The RCM Automotive team',
  ].join('\n');
}

/**
 * One plain line for the claim's history describing a review step, e.g.
 * "Review: links sent by WhatsApp (Trustpilot, Google)". '' when nothing to say.
 */
export function describeReviewChange(patch = {}) {
  const names = (ids = []) => ids.map((id) => PLATFORMS.find((p) => p.id === id)?.name || id).join(', ');
  const parts = [];
  if (patch.review_check_status === '' && 'review_links_sent_date' in patch && !patch.review_links_sent_date) return 'Review: tracking cleared and started again';
  if ('review_check_status' in patch) {
    const s = patch.review_check_status;
    parts.push(
      s === 'happy' ? 'good feedback, sending review links'
        : s === 'not_happy' ? 'BAD feedback'
          : s === 'declined' ? 'good feedback, review links not sent'
            : 'satisfaction call cleared',
    );
    if (s === 'not_happy' && patch.review_unhappy_reason) parts.push(`reason: ${patch.review_unhappy_reason}`);
    if (s === 'declined' && patch.review_no_link_reason) parts.push(`reason: ${patch.review_no_link_reason}`);
    if (s && patch.review_check_note) parts.push(`note: "${patch.review_check_note}"`);
  }
  if ('review_links_sent_date' in patch) {
    parts.push(patch.review_links_sent_date
      ? `links sent by ${patch.review_links_sent_via || 'unknown method'} (${names(patch.review_links_platforms)})`
      : 'links sent cleared');
  }
  for (const p of PLATFORMS) {
    if (`review_${p.id}_received` in patch) {
      parts.push(patch[`review_${p.id}_received`] ? `${p.name} review left` : `${p.name} review unticked`);
    } else if (`review_${p.id}_rating` in patch) {
      const r = patch[`review_${p.id}_rating`];
      parts.push(r ? `${p.name} rated ${r} star${r === 1 ? '' : 's'}` : `${p.name} rating cleared`);
    }
  }
  return parts.length ? `Review: ${parts.join(' · ')}` : '';
}

/**
 * Feedback figures for the dashboard, for jobs whose call (or review) falls in the
 * period. from/to are 'YYYY-MM-DD' or '' for open-ended.
 */
export function feedbackStats(claims, { from = '', to = '' } = {}) {
  const inRange = (d) => { const x = dayOnly(d); return !!x && (!from || x >= from) && (!to || x <= to); };
  const s = {
    calls: 0, happy: 0, notHappy: 0, declined: 0, linksSent: 0, reviews: 0, jobsReviewed: 0,
    reasons: Object.fromEntries(UNHAPPY_REASONS.map((r) => [r, 0])),
    noLinkReasons: Object.fromEntries(NO_LINK_REASONS.map((r) => [r, 0])),
    platforms: Object.fromEntries(PLATFORMS.map((p) => [p.id, { count: 0, rated: 0, total: 0, stars: [0, 0, 0, 0, 0] }])),
  };
  for (const c of claims) {
    if (c.review_check_status && inRange(c.review_check_date)) {
      s.calls += 1;
      if (c.review_check_status === 'happy') s.happy += 1;
      if (c.review_check_status === 'declined') {
        s.declined += 1;
        const r = NO_LINK_REASONS.includes(c.review_no_link_reason) ? c.review_no_link_reason : (c.review_no_link_reason ? 'Other' : 'Client not keen on leaving reviews');
        s.noLinkReasons[r] += 1;
      }
      if (c.review_check_status === 'not_happy') {
        s.notHappy += 1;
        const r = UNHAPPY_REASONS.includes(c.review_unhappy_reason) ? c.review_unhappy_reason : 'Other';
        s.reasons[r] += 1;
      }
    }
    if (c.review_links_sent_date && inRange(c.review_links_sent_date)) {
      s.linksSent += 1;
      if (PLATFORMS.some((p) => c[`review_${p.id}_received`])) s.jobsReviewed += 1;
    }
    for (const p of PLATFORMS) {
      if (!c[`review_${p.id}_received`] || !inRange(c[`review_${p.id}_date`])) continue;
      const st = s.platforms[p.id];
      st.count += 1; s.reviews += 1;
      const r = Number(c[`review_${p.id}_rating`]);
      if (r >= 1 && r <= 5) { st.rated += 1; st.total += r; st.stars[r - 1] += 1; }
    }
  }
  const pct = (n, d) => (d ? Math.round((n / d) * 100) : null);
  // Happy covers both happy outcomes: those who left a review and those who didn't want to.
  s.positive = s.happy + s.declined;
  s.positivePct = pct(s.positive, s.calls);
  s.notHappyPct = pct(s.notHappy, s.calls);
  // Of the jobs given links in the period, how many went on to leave a review.
  s.conversion = pct(s.jobsReviewed, s.linksSent);
  for (const p of Object.values(s.platforms)) p.average = p.rated ? Math.round((p.total / p.rated) * 10) / 10 : null;
  return s;
}

/** Happy / not happy / reviews per month for the last n months, oldest first. */
export function monthlyFeedback(claims, months = 6) {
  const now = new Date();
  const list = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    list.push({ key, label: d.toLocaleDateString('en-GB', { month: 'short' }), happy: 0, notHappy: 0, reviews: 0 });
  }
  const byKey = Object.fromEntries(list.map((m) => [m.key, m]));
  for (const c of claims) {
    const m = byKey[dayOnly(c.review_check_date).slice(0, 7)];
    if (m && (c.review_check_status === 'happy' || c.review_check_status === 'declined')) m.happy += 1;
    if (m && c.review_check_status === 'not_happy') m.notHappy += 1;
    for (const p of PLATFORMS) {
      const r = byKey[dayOnly(c[`review_${p.id}_date`]).slice(0, 7)];
      if (r && c[`review_${p.id}_received`]) r.reviews += 1;
    }
  }
  return list;
}

export const fmtDate = (d) => {
  const x = dayOnly(d);
  if (!x) return '';
  const [y, m, day] = x.split('-');
  return `${day}/${m}/${y}`;
};
