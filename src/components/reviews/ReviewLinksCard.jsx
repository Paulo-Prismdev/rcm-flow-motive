import React, { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Copy, ExternalLink, Pencil } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/use-toast';
import { PLATFORMS } from '@/components/shared/reviewTracking';
import { PlatformBadge, copyText } from './ReviewBits';

/**
 * Our review links, ready to copy, with an Edit for admins. Saved in AppConfig
 * (review_link_trustpilot, review_link_google) so they change without code.
 */
export default function ReviewLinksCard({ config, configs, canManage }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setDraft(Object.fromEntries(PLATFORMS.map((p) => [p.id, config[p.id]?.link || ''])));
  }, [config, editing]);

  const save = async () => {
    setBusy(true);
    try {
      for (const p of PLATFORMS) {
        const value = (draft[p.id] || '').trim();
        if (value && !/^https?:\/\//i.test(value)) throw new Error(`${p.name} link must start with https://`);
        const existing = configs.find((c) => c.config_key === p.configKey);
        if (existing) { if (existing.config_value !== value) await base44.entities.AppConfig.update(existing.id, { config_value: value }); }
        else if (value) await base44.entities.AppConfig.create({ config_key: p.configKey, config_value: value });
      }
      await queryClient.invalidateQueries({ queryKey: ['AppConfig'] });
      setEditing(false);
      toast({ title: 'Review links saved' });
    } catch (e) {
      toast({ title: e?.message || 'Could not save the links', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl bg-card shadow-card p-4">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h2 className="text-sm font-semibold">Our review links</h2>
        {canManage && !editing && (
          <Button variant="ghost" size="sm" className="h-8 gap-1.5" onClick={() => setEditing(true)}><Pencil className="w-3.5 h-3.5" /> Edit</Button>
        )}
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        {PLATFORMS.map((p) => {
          const link = config[p.id]?.link;
          return (
            <div key={p.id} className="rounded-xl border border-border p-3 flex flex-col gap-2 min-w-0">
              <PlatformBadge platform={config[p.id]} />
              {editing ? (
                <Input
                  value={draft[p.id] || ''}
                  onChange={(e) => setDraft((d) => ({ ...d, [p.id]: e.target.value }))}
                  placeholder={`Paste our ${p.name} review link`}
                  aria-label={`${p.name} review link`}
                />
              ) : link ? (
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs text-muted-foreground truncate flex-1" title={link}>{link}</span>
                  <Button variant="outline" size="sm" className="h-8 gap-1 flex-shrink-0" onClick={() => copyText(link, toast, `${p.name} link`)}><Copy className="w-3.5 h-3.5" /> Copy</Button>
                  <Button variant="ghost" size="sm" className="h-8 px-2 flex-shrink-0" onClick={() => window.open(link, '_blank', 'noopener')} aria-label={`Open ${p.name} page`}><ExternalLink className="w-3.5 h-3.5" /></Button>
                </div>
              ) : (
                <span className="text-xs text-warning-fg">{canManage ? 'No link yet: click Edit to add it.' : 'No link yet: ask an admin to add it.'}</span>
              )}
            </div>
          );
        })}
      </div>
      {editing && (
        <div className="flex justify-end gap-2 mt-3">
          <Button variant="ghost" size="sm" onClick={() => setEditing(false)} disabled={busy}>Cancel</Button>
          <Button size="sm" onClick={save} disabled={busy}>Save links</Button>
        </div>
      )}
    </section>
  );
}
