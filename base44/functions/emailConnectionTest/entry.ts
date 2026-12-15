import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { ImapFlow } from 'npm:imapflow@1.0.171';
import nodemailer from 'npm:nodemailer@6.9.16';
import { requireInternalUser } from '../../shared/internalAccess.ts';
import { MAILBOXES, MAIL_HOST, mailboxLogin } from '../../shared/mailboxes.ts';

// Checks that Flowmotive can reach each work mailbox: logs in over IMAP, reads
// the newest email's sender, subject and date (nothing else), and checks the
// SMTP login used for sending. Sends nothing, changes nothing. Internal only.

const clip = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

async function testImap(login: { user: string; pass: string }) {
  const client = new ImapFlow({
    host: MAIL_HOST.imap, port: MAIL_HOST.imapPort, secure: true,
    auth: login, logger: false, socketTimeout: 20000,
  });
  try {
    await client.connect();
    const box = await client.mailboxOpen('INBOX', { readOnly: true });
    let latest = null;
    if (box.exists > 0) {
      for await (const msg of client.fetch(`${box.exists}:${box.exists}`, { envelope: true, internalDate: true })) {
        latest = {
          from: clip(msg.envelope?.from?.map((a: any) => a.address).join(', '), 120),
          subject: clip(msg.envelope?.subject, 140),
          date: msg.internalDate ? new Date(msg.internalDate).toISOString() : null,
        };
      }
    }
    await client.logout().catch(() => {});
    return { ok: true, messages: box.exists, latest };
  } catch (e: any) {
    await client.logout().catch(() => {});
    const msg = clip(e?.responseText || e?.message || e, 200);
    return { ok: false, error: /auth|login|credential|password/i.test(msg) ? 'Login refused — check the password' : `Could not connect: ${msg}` };
  }
}

async function testSmtp(login: { user: string; pass: string }) {
  try {
    const transport = nodemailer.createTransport({
      host: MAIL_HOST.smtp, port: MAIL_HOST.smtpPort, secure: true, auth: login,
      connectionTimeout: 15000, greetingTimeout: 15000,
    });
    await transport.verify();
    transport.close();
    return { ok: true };
  } catch (e: any) {
    const msg = clip(e?.response || e?.message || e, 200);
    return { ok: false, error: /auth|login|credential|password|535/i.test(msg) ? 'Login refused — check the password' : `Could not connect: ${msg}` };
  }
}

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const gate = await requireInternalUser(base44);
    if (gate.response) return gate.response;

    const results = [];
    for (const box of MAILBOXES) {
      const login = mailboxLogin(box);
      if (!login) {
        results.push({ address: box.address, secret: box.secret, configured: false });
        continue;
      }
      const [imap, smtp] = await Promise.all([testImap(login), testSmtp(login)]);
      results.push({ address: box.address, secret: box.secret, configured: true, imap, smtp });
    }
    return Response.json({ results });
  } catch (error: any) {
    console.error('emailConnectionTest error:', error?.message);
    return Response.json({ error: 'The connection test could not run' }, { status: 500 });
  }
});
