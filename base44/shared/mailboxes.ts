/**
 * The work mailboxes Flowmotive connects to (Hostinger, over IMAP to read and
 * SMTP to send). Each password is a Flowmotive secret, set in the Base44
 * dashboard, never in code. paul@ can also use the older Jarvis secrets
 * (HOSTINGER_EMAIL_USER / HOSTINGER_EMAIL_PASSWORD) when they hold that address.
 */
export const MAIL_HOST = { imap: 'imap.hostinger.com', imapPort: 993, smtp: 'smtp.hostinger.com', smtpPort: 465 };

export const MAILBOXES = [
  { key: 'paul', address: 'paul@rcmautomotive.co.uk', secret: 'MAIL_PASSWORD_PAUL' },
  { key: 'anthony', address: 'anthony@rcmautomotive.co.uk', secret: 'MAIL_PASSWORD_ANTHONY' },
  { key: 'info', address: 'info@rcmautomotive.co.uk', secret: 'MAIL_PASSWORD_INFO' },
];

/** The login for a mailbox, or null when its password has not been set. */
export function mailboxLogin(box: { address: string; secret: string }): { user: string; pass: string } | null {
  const own = Deno.env.get(box.secret) || '';
  if (own) return { user: box.address, pass: own };
  const legacyUser = (Deno.env.get('HOSTINGER_EMAIL_USER') || '').trim().toLowerCase();
  const legacyPass = Deno.env.get('HOSTINGER_EMAIL_PASSWORD') || '';
  if (legacyPass && legacyUser === box.address.toLowerCase()) return { user: box.address, pass: legacyPass };
  return null;
}
