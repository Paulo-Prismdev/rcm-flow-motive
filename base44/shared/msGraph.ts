/**
 * Microsoft 365 mail through Microsoft Graph, using Flowmotive's own app login
 * (an Entra app registration with application permissions Mail.ReadWrite and
 * Mail.Send). Secrets, set in the Base44 dashboard: MS_TENANT_ID, MS_CLIENT_ID,
 * MS_CLIENT_SECRET. All calls are plain HTTPS, which Base44 functions allow.
 */
export const MAILBOXES = [
  { key: 'info', address: 'info@rcmautomotive.co.uk', label: 'Info (shared)' },
  { key: 'paul', address: 'paul@rcmautomotive.co.uk', label: 'Paul' },
  { key: 'anthony', address: 'anthony@rcmautomotive.co.uk', label: 'Anthony' },
];

export const GRAPH = 'https://graph.microsoft.com/v1.0';

export function graphConfigured() {
  return !!(Deno.env.get('MS_TENANT_ID') && Deno.env.get('MS_CLIENT_ID') && Deno.env.get('MS_CLIENT_SECRET'));
}

let cached: { token: string; expires: number } | null = null;

/** An app-only access token for Graph (client credentials), reused until shortly before it expires. */
export async function graphToken(): Promise<string> {
  if (cached && cached.expires > Date.now() + 60_000) return cached.token;
  const tenant = Deno.env.get('MS_TENANT_ID') || '';
  const body = new URLSearchParams({
    client_id: Deno.env.get('MS_CLIENT_ID') || '',
    client_secret: Deno.env.get('MS_CLIENT_SECRET') || '',
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials',
  });
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST', body, signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(`Microsoft sign-in failed: ${data.error_description?.split('\r\n')[0] || data.error || res.status}`);
  }
  cached = { token: data.access_token, expires: Date.now() + (Number(data.expires_in) || 3000) * 1000 };
  return cached.token;
}

/** A Graph request; throws with Microsoft's own message when it fails. */
export async function graph(path: string, init: RequestInit = {}) {
  const token = await graphToken();
  const res = await fetch(path.startsWith('http') ? path : `${GRAPH}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
    signal: init.signal || AbortSignal.timeout(20000),
  });
  if (res.status === 202 || res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `Microsoft returned ${res.status}`);
  return data;
}
