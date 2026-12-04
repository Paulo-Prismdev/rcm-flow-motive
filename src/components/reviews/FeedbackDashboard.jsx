import React, { useMemo, useState } from 'react';
import { ThumbsUp, ThumbsDown, Phone, Star, MessageSquare } from 'lucide-react';
import { PLATFORMS, feedbackStats, monthlyFeedback } from '@/components/shared/reviewTracking';
import { PlatformBadge } from './ReviewBits';

const PERIODS = [
  { id: 'month', label: 'This month' },
  { id: '3m', label: 'Last 3 months' },
  { id: '12m', label: 'Last 12 months' },
  { id: 'all', label: 'All time' },
];

const iso = (d) => d.toISOString().slice(0, 10);
function periodRange(id) {
  const now = new Date();
  if (id === 'month') return { from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), to: '' };
  if (id === '3m') return { from: iso(new Date(now.getFullYear(), now.getMonth() - 2, 1)), to: '' };
  if (id === '12m') return { from: iso(new Date(now.getFullYear(), now.getMonth() - 11, 1)), to: '' };
  return { from: '', to: '' };
}

function Stat({ icon: Icon, label, value, sub, tone }) {
  const tones = { success: 'text-success-fg', danger: 'text-danger-fg' };
  return (
    <div className="rounded-xl border border-border p-3 min-w-0">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {Icon && <Icon className="w-3.5 h-3.5" aria-hidden="true" />}{label}
      </div>
      <div className={`text-2xl font-bold leading-tight mt-0.5 ${tones[tone] || ''}`}>{value}</div>
      {sub && <div className="text-[11px] text-muted-foreground mt-0.5">{sub}</div>}
    </div>
  );
}

function Panel({ title, children }) {
  return (
    <div className="rounded-xl border border-border p-3 min-w-0">
      <h3 className="text-xs font-semibold text-muted-foreground mb-2.5">{title}</h3>
      {children}
    </div>
  );
}

/**
 * Feedback at a glance: how the satisfaction calls went (good against bad; good
 * includes calls where we chose not to send the links),
 * the reviews left and their stars, why clients weren't happy, and the last six
 * months. Counts calls by the day they were made and reviews by the day they were seen.
 */
export default function FeedbackDashboard({ claims, config }) {
  const [period, setPeriod] = useState('3m');
  const stats = useMemo(() => feedbackStats(claims, periodRange(period)), [claims, period]);
  const months = useMemo(() => monthlyFeedback(claims, 6), [claims]);
  const maxMonth = Math.max(1, ...months.map((m) => m.happy + m.notHappy));
  const reasons = Object.entries(stats.reasons).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const maxReason = Math.max(1, ...reasons.map(([, n]) => n));
  const noLinks = Object.entries(stats.noLinkReasons || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const pct = (v) => (v === null ? '—' : `${v}%`);

  return (
    <section className="rounded-2xl bg-card shadow-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Feedback</h2>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Period">
          {PERIODS.map((p) => (
            <button
              key={p.id} type="button" onClick={() => setPeriod(p.id)} aria-pressed={period === p.id}
              className={`px-2.5 py-1 rounded-full text-xs font-medium ${period === p.id ? 'bg-primary text-primary-foreground' : 'hover:bg-muted text-muted-foreground'}`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
        <Stat icon={Phone} label="Clients called" value={stats.calls} sub="Satisfaction calls made" />
        <Stat icon={ThumbsUp} label="Good feedback" value={stats.positive} tone="success" sub={`${pct(stats.positivePct)} of calls · ${stats.happy} sent links, ${stats.declined} not`} />
        <Stat icon={ThumbsDown} label="Bad feedback" value={stats.notHappy} tone={stats.notHappy ? 'danger' : ''} sub={`${pct(stats.notHappyPct)} of calls`} />
        <Stat icon={MessageSquare} label="Reviews left" value={stats.reviews} sub={`${pct(stats.conversion)} of clients sent links`} />
        {PLATFORMS.map((p) => {
          const s = stats.platforms[p.id];
          return (
            <div key={p.id} className="rounded-xl border border-border p-3 min-w-0">
              <PlatformBadge platform={config[p.id]} size="sm" />
              <div className="text-2xl font-bold leading-tight mt-1 flex items-center gap-1">
                {s.average === null ? '—' : s.average}
                {s.average !== null && <Star className="w-4 h-4 text-amber-500" fill="currentColor" aria-label="stars average" />}
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5">{s.count} review{s.count === 1 ? '' : 's'}{s.rated && s.rated < s.count ? ` · ${s.rated} rated` : ''}</div>
            </div>
          );
        })}
      </div>

      <div className="grid gap-2 lg:grid-cols-3">
        <Panel title="Last 6 months">
          <div className="flex items-end gap-2 h-36" role="img" aria-label="Good and bad feedback for each of the last six months">
            {months.map((m) => (
              <div key={m.key} className="flex-1 flex flex-col items-center gap-1 min-w-0 h-full justify-end">
                <span className="text-[10px] text-muted-foreground">{m.happy + m.notHappy || ''}</span>
                <div className="w-full max-w-[28px] flex flex-col justify-end rounded overflow-hidden" style={{ height: `${((m.happy + m.notHappy) / maxMonth) * 100}%`, minHeight: m.happy + m.notHappy ? 4 : 0 }}>
                  {m.notHappy > 0 && <div className="bg-danger-fg" style={{ height: `${(m.notHappy / (m.happy + m.notHappy)) * 100}%` }} title={`${m.notHappy} bad`} />}
                  {m.happy > 0 && <div className="bg-success-fg" style={{ flex: 1 }} title={`${m.happy} good`} />}
                </div>
                <span className="text-[11px] text-muted-foreground">{m.label}</span>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-3 mt-2 text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-success-fg" /> Good</span>
            <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-danger-fg" /> Bad</span>
            <span>Reviews: {months.map((m) => m.reviews).join(' · ')}</span>
          </div>
        </Panel>

        <Panel title="Why feedback was bad">
          {reasons.length === 0 ? (
            <p className="text-sm text-muted-foreground">No bad feedback in this period.</p>
          ) : (
            <ul className="space-y-1.5">
              {reasons.map(([r, n]) => (
                <li key={r} className="text-xs">
                  <div className="flex justify-between gap-2 mb-0.5"><span>{r}</span><span className="font-semibold">{n}</span></div>
                  <div className="h-1.5 rounded-full bg-muted overflow-hidden"><div className="h-full bg-danger-fg" style={{ width: `${(n / maxReason) * 100}%` }} /></div>
                </li>
              ))}
            </ul>
          )}
          {noLinks.length > 0 && (
            <div className="mt-3 pt-3 border-t border-border">
              <h4 className="text-xs font-semibold text-muted-foreground mb-1.5">Good, but links not sent ({stats.declined})</h4>
              <ul className="space-y-1">
                {noLinks.map(([r, n]) => (
                  <li key={r} className="flex justify-between gap-2 text-xs"><span>{r}</span><span className="font-semibold">{n}</span></li>
                ))}
              </ul>
            </div>
          )}
        </Panel>

        <Panel title="Star ratings">
          <div className="grid grid-cols-2 gap-3">
            {PLATFORMS.map((p) => {
              const s = stats.platforms[p.id];
              const max = Math.max(1, ...s.stars);
              return (
                <div key={p.id} className="min-w-0">
                  <div className="mb-1.5"><PlatformBadge platform={config[p.id]} size="sm" /></div>
                  {s.rated === 0 ? <p className="text-xs text-muted-foreground">No ratings yet</p> : (
                    <ul className="space-y-1">
                      {[5, 4, 3, 2, 1].map((n) => (
                        <li key={n} className="flex items-center gap-1.5 text-[11px]">
                          <span className="w-5 text-muted-foreground">{n}★</span>
                          <div className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden"><div className="h-full bg-amber-500" style={{ width: `${(s.stars[n - 1] / max) * 100}%` }} /></div>
                          <span className="w-4 text-right">{s.stars[n - 1]}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </Panel>
      </div>
    </section>
  );
}
