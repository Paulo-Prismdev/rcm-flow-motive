import React from 'react';
import { Star } from 'lucide-react';
import { stageInfo } from '@/components/shared/reviewTracking';

// Brand colours of the two review sites, for the name badges. When an official
// logo is saved in Settings (review_logo_trustpilot / review_logo_google) it is
// shown instead of the name badge.
const BRAND = {
  trustpilot: { bg: '#00B67A', fg: '#FFFFFF' },
  google: { bg: '#FFFFFF', fg: '#1F1F1F', border: '#DADCE0' },
};

export function PlatformBadge({ platform, size = 'md' }) {
  if (!platform) return null;
  const h = size === 'sm' ? 18 : 24;
  if (platform.logo) {
    // Trustpilot's logo carries its name; Google's is the G alone, so the name sits beside it.
    const markOnly = platform.id === 'google';
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap align-middle">
        <img src={platform.logo} alt={markOnly ? '' : platform.name} style={{ height: markOnly ? h - 4 : h, width: 'auto' }} className="inline-block" />
        {markOnly && <span className={`font-semibold text-foreground ${size === 'sm' ? 'text-xs' : 'text-sm'}`}>{platform.name}</span>}
      </span>
    );
  }
  const b = BRAND[platform.id] || BRAND.google;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md font-semibold whitespace-nowrap ${size === 'sm' ? 'px-1.5 text-[11px]' : 'px-2 text-xs'}`}
      style={{ height: h, background: b.bg, color: b.fg, border: b.border ? `1px solid ${b.border}` : 'none' }}
    >
      <Star className={size === 'sm' ? 'w-3 h-3' : 'w-3.5 h-3.5'} fill="currentColor" aria-hidden="true" />
      {platform.name}
    </span>
  );
}

const TONES = {
  info: 'bg-info-bg text-info-fg',
  warning: 'bg-warning-bg text-warning-fg',
  success: 'bg-success-bg text-success-fg',
  danger: 'bg-danger-bg text-danger-fg',
  muted: 'bg-muted text-muted-foreground',
};

export function StageBadge({ stage }) {
  const s = stageInfo(stage);
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${TONES[s.tone] || TONES.muted}`}>
      {s.label}
    </span>
  );
}

export function StarRating({ value, onChange, label }) {
  return (
    <div className="inline-flex items-center gap-0.5" role="radiogroup" aria-label={label}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} star${n === 1 ? '' : 's'}`}
          onClick={() => onChange(value === n ? null : n)}
          className="p-0.5 rounded hover:bg-muted"
        >
          <Star className={`w-4 h-4 ${value >= n ? 'text-amber-500' : 'text-muted-foreground/40'}`} fill={value >= n ? 'currentColor' : 'none'} />
        </button>
      ))}
    </div>
  );
}

/**
 * Copy text, falling back to the old way, and saying so if both fail: a silent
 * failure leaves whatever was copied before on the clipboard.
 */
export async function copyText(text, toast, label) {
  const done = () => toast({ title: `${label} copied` });
  try { await navigator.clipboard.writeText(text); done(); return true; } catch { /* try the old way */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  document.body.removeChild(ta);
  if (ok) done();
  else toast({ title: "Couldn't copy automatically", description: 'Select the text and press Ctrl+C (or ⌘C).', variant: 'destructive' });
  return ok;
}
