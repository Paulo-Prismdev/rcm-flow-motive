import React, { useState } from "react";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { CheckCircle2, XCircle, CircleDashed, Loader2, PlugZap } from "lucide-react";

const MAILBOXES = [
  { address: "paul@rcmautomotive.co.uk", secret: "MAIL_PASSWORD_PAUL" },
  { address: "anthony@rcmautomotive.co.uk", secret: "MAIL_PASSWORD_ANTHONY" },
  { address: "info@rcmautomotive.co.uk", secret: "MAIL_PASSWORD_INFO" },
];

const fmt = (iso) => iso
  ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso))
  : "";

function Check({ label, result }) {
  if (!result) return null;
  return (
    <div className="flex items-start gap-1.5 text-[13px]">
      {result.ok
        ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
        : <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />}
      <span><span className="font-medium">{label}:</span> {result.ok ? "connected" : result.error}</span>
    </div>
  );
}

export default function MailboxSettingsTab() {
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState(null);
  const [error, setError] = useState("");

  const runTest = async () => {
    setRunning(true);
    setError("");
    try {
      const res = await base44.functions.invoke("emailConnectionTest", {});
      const data = res?.data ?? res;
      if (data?.error) throw new Error(data.error);
      setResults(data?.results || []);
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || "The test could not run");
    } finally {
      setRunning(false);
    }
  };

  const byAddress = Object.fromEntries((results || []).map(r => [r.address, r]));

  return (
    <div className="space-y-4 max-w-2xl">
      <div className="text-sm text-muted-foreground space-y-2">
        <p>
          The work mailboxes Flowmotive will read and send from (Hostinger). The test logs in to each one,
          reads only the newest email's sender and subject, and checks the sending login. It sends nothing.
        </p>
        <p>
          Each password is stored as a secret in Base44 (Dashboard → Settings → Environment Variables), under the
          name shown below — never typed into this screen.
        </p>
      </div>

      <div className="rounded-lg border divide-y bg-card">
        {MAILBOXES.map(box => {
          const r = byAddress[box.address];
          return (
            <div key={box.address} className="p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="font-medium text-sm">{box.address}</div>
                  <div className="text-xs text-muted-foreground">Secret: <code>{box.secret}</code></div>
                </div>
                {r && !r.configured && (
                  <span className="inline-flex items-center gap-1 text-xs text-amber-700">
                    <CircleDashed className="w-3.5 h-3.5" /> Password not set yet
                  </span>
                )}
              </div>
              {r?.configured && (
                <div className="space-y-1">
                  <Check label="Reading (IMAP)" result={r.imap} />
                  <Check label="Sending (SMTP)" result={r.smtp} />
                  {r.imap?.ok && (
                    <div className="text-xs text-muted-foreground pl-5">
                      {r.imap.messages} emails in the inbox
                      {r.imap.latest && <> · newest: “{r.imap.latest.subject || "(no subject)"}” from {r.imap.latest.from} {fmt(r.imap.latest.date)}</>}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {error && <div className="text-sm text-red-600">{error}</div>}

      <Button onClick={runTest} disabled={running} className="gap-2">
        {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlugZap className="w-4 h-4" />}
        {running ? "Testing…" : "Test connections"}
      </Button>
    </div>
  );
}
