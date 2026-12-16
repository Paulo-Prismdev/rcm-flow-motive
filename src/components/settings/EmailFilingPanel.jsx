import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { Loader2, Eye, Play, Paperclip } from "lucide-react";
import { notify, notifyError } from "@/lib/dialogs";

const fmt = (iso) => (iso ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "");
const OUTCOME = {
  file: { label: "Would file", tone: "text-success-fg" },
  ambiguous: { label: "Several claims", tone: "text-warning-fg" },
  unfiled: { label: "To Unfiled tray", tone: "text-warning-fg" },
  invoice: { label: "Left for you", tone: "text-info-fg" },
  skip: { label: "Skipped", tone: "text-muted-foreground" },
};

const call = async (payload) => {
  const res = await base44.functions.invoke("emailInbox", payload);
  if (res?.data?.error) throw new Error(res.data.error);
  return res.data;
};

/**
 * Email filing: per mailbox, Off or Live. Preview shows what filing would do to the
 * last few days' inbox emails without changing anything. Live mailboxes are checked
 * every few minutes; "Run now" checks them straight away.
 */
export default function EmailFilingPanel() {
  const queryClient = useQueryClient();
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState("");

  const { data, isLoading } = useQuery({ queryKey: ["emailFilingConfig"], queryFn: () => call({ action: "config" }), retry: false });
  const mailboxes = data?.mailboxes || [];
  const config = data?.config?.mailboxes || {};

  const setMode = async (address, mode) => {
    setBusy(`mode:${address}`);
    try {
      await call({ action: "saveConfig", mailboxes: { [address]: { mode } } });
      queryClient.invalidateQueries({ queryKey: ["emailFilingConfig"] });
      notify(mode === "live" ? `${address} is now filed automatically` : `${address} is switched off`, mode === "live" ? "Emails arriving from now on are filed. Older ones are left alone." : undefined);
    } catch (e) { notifyError("Couldn't change that", e); } finally { setBusy(""); }
  };

  const setStyle = async (address, style) => {
    setBusy(`style:${address}`);
    try {
      await call({ action: "saveConfig", mailboxes: { [address]: { style } } });
      queryClient.invalidateQueries({ queryKey: ["emailFilingConfig"] });
    } catch (e) { notifyError("Couldn't change that", e); } finally { setBusy(""); }
  };

  const runPreview = async (address) => {
    setBusy(`preview:${address}`);
    try { setPreview(await call({ action: "preview", mailbox: address, days: 3 })); }
    catch (e) { notifyError("Preview failed", e); } finally { setBusy(""); }
  };

  const runNow = async () => {
    setBusy("run");
    try {
      const d = await call({ action: "run" });
      const s = (d.summary || []).map((x) => `${x.mailbox}: ${x.filed} filed, ${x.sent_logged || 0} sent logged, ${x.unmatched} unfiled${x.failed ? `, ${x.failed} failed` : ""}`).join(" · ");
      notify("Checked", s || d.message || "Nothing new");
      queryClient.invalidateQueries({ queryKey: ["emailMessages"] });
    } catch (e) { notifyError("Run failed", e); } finally { setBusy(""); }
  };

  return (
    <div className="space-y-3 pt-4 border-t border-border">
      <div>
        <h3 className="text-sm font-semibold">Email filing</h3>
        <p className="text-sm text-muted-foreground">
          Live mailboxes are checked every few minutes. An email naming a claim (its CLM number, reg or a claim reference),
          or replying in a thread already filed, is logged on that claim with its attachments and goes in the <b>Email queue</b>
          to deal with. In Outlook it gets a Filed tag; <b>Move to Filed</b> also marks it read and moves it, <b>Tag only</b> leaves
          it in the inbox, unread. Emails you send from Outlook about a claim are logged on it too, and a reply clears the queue item. Estimates and authorities go into the claim's document checklist and fill their Key Date.
          Invoice emails are left in the inbox, unread, for you. Anything else stays in the inbox and goes to the queue's <b>Unfiled</b> tab. Nothing is deleted.
          Use <b>Preview</b> first: it shows what would happen to the last 3 days' emails and changes nothing.
        </p>
      </div>

      {isLoading && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}

      <div className="rounded-lg border divide-y bg-card">
        {mailboxes.map((b) => {
          const mode = config[b.address]?.mode || "off";
          return (
            <div key={b.address} className="p-3 flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium">{b.address}</div>
                <div className="text-xs text-muted-foreground">
                  {mode === "live" ? `Live since ${fmt(config[b.address]?.live_since)}` : "Off"}
                </div>
              </div>
              <div role="group" aria-label={`What happens in Outlook for ${b.address}`} className="inline-flex rounded-lg bg-muted p-0.5" title="Move: mark read and move to Filed. Tag only: leave it in the inbox, unread, with just a Filed tag.">
                {[["move", "Move to Filed"], ["tag", "Tag only"]].map(([s, label]) => {
                  const style = config[b.address]?.style || "tag";
                  return (
                    <button key={s} type="button" disabled={!!busy} onClick={() => style !== s && setStyle(b.address, s)} aria-pressed={style === s}
                      className={`h-7 px-2.5 rounded-md text-xs font-medium ${style === s ? "bg-card shadow-card" : "text-muted-foreground"}`}>{label}</button>
                  );
                })}
              </div>
              <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={!!busy} onClick={() => runPreview(b.address)}>
                {busy === `preview:${b.address}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />} Preview
              </Button>
              <div role="group" aria-label={`Filing for ${b.address}`} className="inline-flex rounded-lg bg-muted p-0.5">
                {["off", "live"].map((m) => (
                  <button key={m} type="button" disabled={!!busy} onClick={() => mode !== m && setMode(b.address, m)} aria-pressed={mode === m}
                    className={`h-7 px-3 rounded-md text-xs font-medium ${mode === m ? (m === "live" ? "bg-success text-white" : "bg-card shadow-card") : "text-muted-foreground"}`}>
                    {m === "live" ? "Live" : "Off"}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <Button size="sm" variant="outline" className="gap-1.5" disabled={!!busy} onClick={runNow}>
        {busy === "run" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />} Run now
      </Button>

      {preview && (
        <div className="rounded-lg border bg-card">
          <div className="px-3 py-2 border-b text-sm font-medium flex items-center justify-between">
            <span>Preview: {preview.mailbox}, last {preview.days} days ({preview.results.length} emails)</span>
            <button type="button" className="text-xs text-muted-foreground" onClick={() => setPreview(null)}>Close</button>
          </div>
          <div className="divide-y max-h-[28rem] overflow-y-auto">
            {preview.results.length === 0 && <div className="p-3 text-sm text-muted-foreground">No emails in the inbox in that time.</div>}
            {preview.results.map((r, i) => (
              <div key={i} className="p-2.5 text-sm grid gap-0.5">
                <div className="flex items-center gap-2">
                  <span className={`text-xs font-semibold w-28 shrink-0 ${OUTCOME[r.outcome]?.tone}`}>{OUTCOME[r.outcome]?.label}</span>
                  <span className="truncate flex-1">{r.subject || "(no subject)"}</span>
                  {r.attachments && <Paperclip className="w-3 h-3 text-muted-foreground shrink-0" />}
                  {r.job_number && <span className="text-xs font-semibold shrink-0">{r.job_number}</span>}
                </div>
                <div className="text-xs text-muted-foreground pl-[7.5rem]">
                  {r.from} · {fmt(r.received)}{r.update_type ? ` · as ${r.update_type}` : ""} · {r.reason}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
