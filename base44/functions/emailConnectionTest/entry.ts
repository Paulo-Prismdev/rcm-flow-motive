import { createClientFromRequest } from 'npm:@base44/sdk@0.8.25';
import { requireInternalUser } from '../../shared/internalAccess.ts';
import { MAILBOXES, graph, graphConfigured } from '../../shared/msGraph.ts';

// Checks Flowmotive can reach each Microsoft 365 mailbox through Graph: reads the
// newest inbox email's sender, subject and date, and the inbox count. Reads only,
// changes nothing, sends nothing. Internal staff only.

const clip = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const gate = await requireInternalUser(base44);
    if (gate.response) return gate.response;

    if (!graphConfigured()) {
      return Response.json({ configured: false, results: MAILBOXES.map((b) => ({ address: b.address, label: b.label })) });
    }

    const results = await Promise.all(MAILBOXES.map(async (box) => {
      try {
        const user = encodeURIComponent(box.address);
        const [inbox, latest] = await Promise.all([
          graph(`/users/${user}/mailFolders/inbox?$select=totalItemCount,unreadItemCount`),
          graph(`/users/${user}/mailFolders/inbox/messages?$top=1&$orderby=receivedDateTime desc&$select=subject,from,receivedDateTime`),
        ]);
        const m = latest?.value?.[0];
        return {
          address: box.address, label: box.label, ok: true,
          total: inbox?.totalItemCount ?? null, unread: inbox?.unreadItemCount ?? null,
          latest: m ? { from: clip(m.from?.emailAddress?.address, 120), subject: clip(m.subject, 140), date: m.receivedDateTime } : null,
        };
      } catch (e: any) {
        return { address: box.address, label: box.label, ok: false, error: clip(e?.message, 220) };
      }
    }));
    return Response.json({ configured: true, results });
  } catch (error: any) {
    console.error('emailConnectionTest error:', error?.message);
    return Response.json({ error: 'The connection test could not run' }, { status: 500 });
  }
});
