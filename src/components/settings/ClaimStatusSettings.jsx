import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Zap, Info, Check, X, Edit } from 'lucide-react';
import {
  REPAIR_JOURNEY_STATUSES,
  TOTAL_LOSS_JOURNEY_STATUSES,
  INTERNAL_PHASES,
  EXTRA_STATUSES,
  isAutoInternalStatus,
  getInternalStatusDescription,
  RETIRED_STATUS_VALUES,
} from '@/components/shared/claimStatusV2';
import { OUTCOMES } from '@/components/shared/claimOutcome';
import { notify, notifyError } from '@/lib/dialogs';
import { Link } from 'react-router-dom';

const COLOURS = {
  blue: '#3b82f6', green: '#10b981', orange: '#f97316', red: '#ef4444',
  purple: '#a855f7', yellow: '#eab308', gray: '#6b7280',
};

// Settings → Status Management → Claim.
// The claim status structure is fixed (Outcome → Journey → Internal → Extra) so
// that no name can sit on two levels; this screen explains each level, shows
// which statuses the system sets itself, and lets an admin switch an internal or
// extra status off, change its colour or give it a description of its own.
// Settings are stored in ClaimStatusConfig, one record per status name.
export default function ClaimStatusSettings() {
  const queryClient = useQueryClient();
  const { data: configs = [], isLoading } = useQuery({
    queryKey: ['ClaimStatusConfig'],
    queryFn: () => base44.entities.ClaimStatusConfig.list('sort_order'),
  });
  const byName = useMemo(() => Object.fromEntries(configs.map((c) => [c.status_name, c])), [configs]);
  const [editing, setEditing] = useState(null); // { name, description }

  const save = useMutation({
    mutationFn: async ({ name, data, sort }) => {
      const existing = byName[name];
      if (existing) return base44.entities.ClaimStatusConfig.update(existing.id, data);
      return base44.entities.ClaimStatusConfig.create({ status_name: name, sort_order: sort, color: 'blue', ...data });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ClaimStatusConfig'] });
      setEditing(null);
    },
    onError: (e) => notifyError('Could not save the status setting', e),
  });

  // Old status records that are not part of the structure any more.
  const known = new Set([...INTERNAL_PHASES.flatMap((p) => p.statuses), ...EXTRA_STATUSES]);
  const retired = configs.filter((c) => !known.has(c.status_name));
  const tidy = useMutation({
    mutationFn: async () => {
      for (const c of retired) await base44.entities.ClaimStatusConfig.delete(c.id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ClaimStatusConfig'] });
      notify('Old status settings removed');
    },
    onError: (e) => notifyError('Could not remove the old status settings', e),
  });

  let sortIndex = 0;
  const row = (name, { auto = false, toggle = true } = {}) => {
    const cfg = byName[name];
    const sort = sortIndex++;
    const active = cfg?.is_active !== false;
    const desc = cfg?.description || getInternalStatusDescription(name);
    const isEditing = editing?.name === name;
    return (
      <div key={name} className="flex items-start gap-3 py-2 border-b border-border last:border-0">
        <div className="flex gap-1 mt-1">
          {Object.entries(COLOURS).map(([c, hex]) => (
            <button
              key={c}
              type="button"
              aria-label={`Colour ${c}`}
              onClick={() => save.mutate({ name, data: { color: c }, sort })}
              className={`w-3.5 h-3.5 rounded-full ${(cfg?.color || 'blue') === c ? 'ring-2 ring-offset-1 ring-primary' : 'opacity-40 hover:opacity-100'}`}
              style={{ backgroundColor: hex }}
            />
          ))}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`text-sm font-medium ${active ? '' : 'line-through text-muted-foreground'}`}>{name}</span>
            {auto && (
              <span className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded bg-info-bg text-info-fg">
                <Zap className="w-3 h-3" /> Set automatically
              </span>
            )}
          </div>
          {isEditing ? (
            <div className="flex items-center gap-1 mt-1">
              <Input value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} className="h-8 text-xs" />
              <Button size="icon" variant="ghost" aria-label="Save" onClick={() => save.mutate({ name, data: { description: editing.description }, sort })}><Check className="w-4 h-4" /></Button>
              <Button size="icon" variant="ghost" aria-label="Cancel" onClick={() => setEditing(null)}><X className="w-4 h-4" /></Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              {desc || 'No description'}
              <button type="button" aria-label="Edit description" className="ml-1 align-middle text-info-fg" onClick={() => setEditing({ name, description: desc })}>
                <Edit className="w-3 h-3 inline" />
              </button>
            </p>
          )}
        </div>
        {toggle && (
          <div className="flex items-center gap-2 mt-1">
            <span className="text-xs text-muted-foreground">{active ? 'In use' : 'Off'}</span>
            <Switch
              checked={active}
              disabled={name === 'New'}
              onCheckedChange={(v) => save.mutate({ name, data: { is_active: v }, sort })}
            />
          </div>
        )}
      </div>
    );
  };

  const card = 'neomorph p-4 space-y-1';
  const fixedList = (items) => (
    <div className="flex flex-wrap gap-1.5 pt-1">
      {items.map((s) => <span key={s.name || s.value} className="neomorph-flat px-2.5 py-1 text-xs">{s.name || s.value}</span>)}
    </div>
  );

  if (isLoading) return <p>Loading statuses…</p>;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold">Claim statuses</h2>
        <Link to="/admin/status-migration" className="text-xs text-primary underline">Status clean-up →</Link>
      </div>

      <div className="neomorph-inset p-4 bg-info-bg flex gap-2 text-sm text-info-fg">
        <Info className="w-4 h-4 mt-0.5 flex-shrink-0" />
        <div className="space-y-1">
          <p>Each claim has four levels of status, and a name only ever belongs to one of them:</p>
          <p><strong>Outcome</strong> — what kind of claim it has turned out to be. <strong>Customer journey status</strong> — where the vehicle is, as the customer would see it. <strong>Internal status</strong> — what the office is waiting on (this groups the Repairs list). <strong>Extra status</strong> — a temporary blocker on top.</p>
          <p><strong>File Complete</strong> closes the file. It is set by hand only, and only once every key date is in (or N/A), no updates are flagged and Financials is complete.</p>
          <p>Statuses marked <Zap className="w-3 h-3 inline" /> are set by the system from the claim (repairer, estimate, authority, key dates and Financials). They only ever move forward, never override a change a handler makes, and show in the history as set automatically.</p>
        </div>
      </div>

      <div className={card}>
        <h3 className="text-sm font-semibold">Outcome</h3>
        <p className="text-xs text-muted-foreground">Fixed. Set by the handler.</p>
        {fixedList(OUTCOMES)}
      </div>

      <div className={card}>
        <h3 className="text-sm font-semibold">Customer journey status <span className="text-xs font-normal text-info-fg"><Zap className="w-3 h-3 inline" /> moves on from the key dates</span></h3>
        <p className="text-xs text-muted-foreground">Fixed. Booking-in, on-site, completion, hand-over and salvage dates move the journey forward; Rectification is set by the handler. The journey ends when the vehicle leaves — the file is closed with the File Complete internal status.</p>
        <p className="text-xs font-medium pt-2">Repair</p>
        {fixedList(REPAIR_JOURNEY_STATUSES)}
        <p className="text-xs font-medium pt-2">Total loss</p>
        {fixedList(TOTAL_LOSS_JOURNEY_STATUSES)}
      </div>

      {INTERNAL_PHASES.map((phase) => (
        <div key={phase.id} className={card}>
          <h3 className="text-sm font-semibold">Internal status — {phase.label}</h3>
          {phase.statuses.map((n) => row(n, { auto: isAutoInternalStatus(n) }))}
        </div>
      ))}

      <div className={card}>
        <h3 className="text-sm font-semibold">Extra status</h3>
        <p className="text-xs text-muted-foreground">Set by the handler. Parts, recovery and images extras clear themselves once resolved; all before-repair extras clear when the vehicle goes back.</p>
        {EXTRA_STATUSES.map((n) => row(n))}
      </div>

      {retired.length > 0 && (
        <div className="neomorph p-4 space-y-2 border border-warning/30">
          <h3 className="text-sm font-semibold">Old status settings</h3>
          <p className="text-xs text-muted-foreground">
            These were statuses before the levels were separated. They are no longer offered; claims still holding them are moved by the status clean-up.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {retired.map((c) => (
              <span key={c.id} className="neomorph-flat px-2.5 py-1 text-xs">
                {c.status_name}
                {RETIRED_STATUS_VALUES[c.status_name] && (
                  <span className="text-muted-foreground"> → {String(RETIRED_STATUS_VALUES[c.status_name]).replace('extra:', 'extra: ')}</span>
                )}
              </span>
            ))}
          </div>
          <Button variant="outline" size="sm" disabled={tidy.isPending} onClick={() => tidy.mutate()}>
            Remove old settings
          </Button>
        </div>
      )}
    </div>
  );
}
