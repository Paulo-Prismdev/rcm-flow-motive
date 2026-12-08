import React from 'react';
import { CLAIM_DATE_GROUPS } from '@/components/shared/claimDateFields';

/**
 * The Repairs list's date filter: pick which date on the claim to look at
 * (created, returned to customer, claim complete, …) and the range to look in.
 */
export default function ClaimDateFilter({ field, onFieldChange, from, onFromChange, to, onToChange }) {
  const hasRange = !!(from || to);
  return (
    <div className="sm:col-span-2 lg:col-span-2">
      <div className="flex items-center justify-between mb-0.5">
        <label className="block text-xs font-medium text-muted-foreground">Date filter</label>
        {hasRange && (
          <button
            type="button"
            onClick={() => { onFromChange(''); onToChange(''); }}
            className="text-xs text-link hover:underline"
          >
            Clear dates
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <select
          value={field}
          onChange={(e) => onFieldChange(e.target.value)}
          aria-label="Date on the claim to filter by"
          className="w-full sm:w-44 px-2 py-1 text-xs bg-card border border-border rounded text-foreground focus:outline-none"
        >
          {CLAIM_DATE_GROUPS.map((g) => (
            <optgroup key={g.group} label={g.group}>
              {g.fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
            </optgroup>
          ))}
        </select>
        <input
          type="date"
          value={from}
          onChange={(e) => onFromChange(e.target.value)}
          aria-label="Date from"
          className="flex-1 min-w-[120px] px-2 py-1 text-xs bg-card border border-border rounded text-foreground focus:outline-none"
        />
        <span className="text-xs text-muted-foreground">to</span>
        <input
          type="date"
          value={to}
          onChange={(e) => onToChange(e.target.value)}
          aria-label="Date to"
          className="flex-1 min-w-[120px] px-2 py-1 text-xs bg-card border border-border rounded text-foreground focus:outline-none"
        />
      </div>
    </div>
  );
}