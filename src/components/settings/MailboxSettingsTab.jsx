import React, { useState } from "react";
import EmailFilingPanel from "./EmailFilingPanel";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { CheckCircle2, XCircle, Loader2, PlugZap } from "lucide-react";

const MAILBOXES = [
  { address: "info@rcmautomotive.co.uk", label: "Info (shared)" },
  { address: "paul@rcmautomotive.co.uk", label: "Paul" },
  { address: "anthony@rcmautomotive.co.uk", label: "Anthony" },
];

const fmt = (iso) => iso
  ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso))
  : "";

/** Settings → Mailboxes: checks Flowmotive can reach the Microsoft 365 mailboxes. */
export default function MailboxSettingsTab() {
  const [running, setRunning] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const runTest = async () => {
    setRunning(true);
    setError("");
    try {
      const res = await base44.functions.invoke("emailConnectionTest", {});
      const d = res?.data ?? res;
      if (d?.error) throw new Error(d.error);
      setData(d);
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || "The test could not run");
    } finally {
      setRunning(false);
    }
  };

  const byAddress = Object.fromEntries((data?.results || []).map((r) => [r.address, r]));

  return (
    <div className="space-y-4 max-w-2xl">
      <div className="text-sm text-muted-foreground space-y-2">
        <p>
          The Microsoft 365 mailboxes Flowmotive works with. The test reads only the newest email's sender and
          subject in each inbox. It changes and sends nothing.
        </p>
        <p>
          Flowmotive connects with its own app login (the "Flowmotive" app registration in Microsoft Entra), stored as
          the secrets <code>MS_TENANT_ID</code>, <code>MS_CLIENT_ID</code> and <code>MS_CLIENT_SECRET</code> in Base44.
        </p>
      </div>

      {data && data.configured === false && (
        <div className="rounded-lg border border-warning/40 bg-warning-bg px-3 py-2 text-sm text-warning-fg">
          Not connected yet: add the three Microsoft secrets in Base44, then test again.
        </div>
      )}

      <div className="rounded-lg border divide-y bg-card">
        {MAILBOXES.map((box) => {
          const r = byAddress[box.address];
          return (
            <div key={box.address} className="p-3 space-y-1">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="font-medium text-sm">{box.address}</div>
                  <div className="text-xs text-muted-foreground">{box.label}</div>
                </div>
                {r && data?.configured && (r.ok
                  ? <span className="inline-flex items-center gap-1 text-xs text-success-fg"><CheckCircle2 className="w-4 h-4" /> Connected</span>
                  : <span className="inline-flex items-center gap-1 text-xs text-danger-fg"><XCircle className="w-4 h-4" /> Not reachable</span>)}
              </div>
              {r?.ok && (
                <div className="text-xs text-muted-foreground">
                  {r.total} emails in the inbox ({r.unread} unread)
                  {r.latest && <> · newest: “{r.latest.subject || "(no subject)"}” from {r.latest.from} {fmt(r.latest.date)}</>}
                </div>
              )}
              {r && r.ok === false && <div className="text-xs text-danger-fg">{r.error}</div>}
            </div>
          );
        })}
      </div>

      {error && <div className="text-sm text-danger-fg">{error}</div>}

      <Button onClick={runTest} disabled={running} className="gap-2">
        {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlugZap className="w-4 h-4" />}
        {running ? "Testing…" : "Test connections"}
      </Button>

      <EmailFilingPanel />
    </div>
  );
}
