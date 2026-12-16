import { createClientFromRequest } from 'npm:@base44/sdk@0.8.25';
import { requireInternalUser } from '../../shared/internalAccess.ts';
import { MAILBOXES, graph, graphConfigured } from '../../shared/msGraph.ts';
import { buildMatchIndex, matchEmail, updateTypeFor, tidyBody, isInvoiceEmail, docSlotFor, DOC_DATE_FIELD, DOC_LABEL, type Directory } from '../../shared/emailMatching.ts';
import { computeChecklistCounts } from '../../shared/docChecklist.ts';
import { isCancelledClaim, isTotalLossClaim } from '../../shared/claimOutcome.ts';

/**
 * Files emails from the Microsoft 365 mailboxes onto claims.
 *
 * Actions (POST body { action, ... }):
 *   config            → the filing settings (which mailboxes are live)
 *   saveConfig        → { mailboxes: { [address]: { mode: 'off' | 'live' } } }
 *   preview           → { mailbox, days } what would happen to recent inbox emails. Changes nothing.
 *   run               → files new emails in every live mailbox (the scheduled job calls this)
 *   assign            → { email_id, claim_id } files an Unfiled email to the claim a person chose
 *   dismiss           → { email_id } takes an email out of the Unfiled tray (left in Outlook as it is)
 *
 * Filing an email: logged on the claim as an incoming update (type from the sender),
 * attachments saved to the claim's Docs, the case timer reset, then in Outlook it is
 * marked read, categorised "Flowmotive: Filed" + the claim number and moved to a
 * "Filed" folder. An email no claim could be found for is left in the inbox untouched
 * and listed in the Unfiled emails tray. Nothing is ever deleted.
 */

const CONFIG_KEY = 'email_filing';
const FILED_CATEGORY = 'Flowmotive: Filed';
const FILED_FOLDER = 'Filed';
const PER_RUN = 15;
const MAX_ATTACHMENT = 15 * 1024 * 1024;
const SKIP_SENDERS = /@updates\.rcmautomotive\.co\.uk$|^(no-?reply|mailer-daemon|postmaster)@/i;
const TEXT = { Prefer: 'outlook.body-content-type="text"' };
const LIST_FIELDS = 'id,subject,from,toRecipients,ccRecipients,receivedDateTime,internetMessageId,conversationId,hasAttachments,bodyPreview,categories';

const clip = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const enc = encodeURIComponent;

async function loadConfig(db: any) {
  const rows = await db.AppConfig.filter({ config_key: CONFIG_KEY });
  let value: any = {};
  try { value = JSON.parse(rows?.[0]?.config_value || '{}'); } catch { value = {}; }
  value.mailboxes = value.mailboxes || {};
  for (const b of MAILBOXES) value.mailboxes[b.address] = { mode: 'off', ...(value.mailboxes[b.address] || {}) };
  return { row: rows?.[0] || null, value };
}

async function saveConfig(db: any, row: any, value: any) {
  const config_value = JSON.stringify(value);
  if (row) await db.AppConfig.update(row.id, { config_value });
  else await db.AppConfig.create({ config_key: CONFIG_KEY, config_value });
}

async function loadAll(entity: any, fields?: string[]) {
  const out: any[] = [];
  let cursor: any = undefined;
  do {
    const page: any = await entity.list({ sort: '-created_date', limit: 500, cursor, ...(fields ? { fields } : {}) });
    out.push(...(page.items || page || []));
    cursor = page.next_cursor;
  } while (cursor && out.length < 20000);
  return out;
}

const CLAIM_FIELDS = [
  'id', 'job_number', 'reg', 'tp_reg', 'claim_ref', 'tp_claim_ref', 'referrer_ref', 'client_ref', 'archived', 'outcome',
  'secondary_status', 'journey_status', 'job_status', 'invoice_status', 'client_name', 'client_email', 'driver_email',
  'driver_contact_email', 'bodyshop', 'bodyshop_email', 'referrer', 'referrer_email', 'credit_repair_company_name',
  'credit_repair_company_email', 'file_urls', 'estimate_completed', 'authority_received',
  'supplementary_estimate_completed', 'supplementary_authority_received', 'doc_checklist_status',
];

async function loadContext(db: any) {
  const [claims, bodyshops, insurers, referrers, creditRepair, witnesses] = await Promise.all([
    loadAll(db.Claim, CLAIM_FIELDS),
    db.Bodyshop.list({ limit: 2000, fields: ['id', 'name', 'email', 'bs_manager_email', 'referral_email', 'accounts_email'] }).then((p: any) => p.items || p),
    db.Insurer.list({ limit: 1000 }).then((p: any) => p.items || p),
    db.Company.list({ limit: 1000 }).then((p: any) => p.items || p),
    db.CreditRepairCompany.list({ limit: 500 }).then((p: any) => p.items || p),
    db.WitnessStatement.list({ limit: 2000, fields: ['claim_id', 'witness_name', 'witness_email'] }).then((p: any) => p.items || p),
  ]);
  const dir: Directory = { bodyshops, insurers, referrers, creditRepair, witnesses };
  return { claims, index: buildMatchIndex(claims), dir };
}

async function threadClaim(db: any, conversationId: string) {
  if (!conversationId) return null;
  const prior = await db.EmailMessage.filter({ conversation_id: conversationId, status: 'filed' }, '-filed_at', 1);
  return prior?.[0]?.claim_id || null;
}

async function inboxMessages(mailbox: string, sinceIso: string, top = PER_RUN) {
  const filter = enc(`receivedDateTime ge ${sinceIso}`);
  const data = await graph(`/users/${enc(mailbox)}/mailFolders/inbox/messages?$filter=${filter}&$orderby=receivedDateTime asc&$top=${top}&$select=${LIST_FIELDS}`);
  return data?.value || [];
}

async function fullMessage(mailbox: string, id: string) {
  return graph(`/users/${enc(mailbox)}/messages/${enc(id)}?$select=${LIST_FIELDS},uniqueBody,body`, { headers: TEXT });
}

const addressesOf = (list: any[]) => (list || []).map((r: any) => r?.emailAddress?.address).filter(Boolean).join(', ');

function bodyText(m: any) {
  return String(m?.uniqueBody?.content || m?.body?.content || m?.bodyPreview || '');
}

// ── Outlook housekeeping ──
const folderCache = new Map<string, string>();
async function filedFolderId(mailbox: string) {
  if (folderCache.has(mailbox)) return folderCache.get(mailbox)!;
  const found = await graph(`/users/${enc(mailbox)}/mailFolders?$filter=${enc(`displayName eq '${FILED_FOLDER}'`)}&$select=id`);
  let id = found?.value?.[0]?.id;
  if (!id) id = (await graph(`/users/${enc(mailbox)}/mailFolders`, { method: 'POST', body: JSON.stringify({ displayName: FILED_FOLDER }) }))?.id;
  folderCache.set(mailbox, id);
  return id;
}

async function ensureCategory(mailbox: string) {
  try {
    const cats = await graph(`/users/${enc(mailbox)}/outlook/masterCategories`);
    if (!(cats?.value || []).some((c: any) => c.displayName === FILED_CATEGORY)) {
      await graph(`/users/${enc(mailbox)}/outlook/masterCategories`, { method: 'POST', body: JSON.stringify({ displayName: FILED_CATEGORY, color: 'preset4' }) });
    }
  } catch { /* colour only: never stops filing */ }
}

const categoryDone = new Set<string>();
async function tidyInOutlook(mailbox: string, m: any, jobNumber: string) {
  if (!categoryDone.has(mailbox)) { categoryDone.add(mailbox); await ensureCategory(mailbox); }
  const categories = [...new Set([...(m.categories || []), FILED_CATEGORY, jobNumber].filter(Boolean))];
  await graph(`/users/${enc(mailbox)}/messages/${enc(m.id)}`, { method: 'PATCH', body: JSON.stringify({ isRead: true, categories }) });
  const dest = await filedFolderId(mailbox);
  const moved = await graph(`/users/${enc(mailbox)}/messages/${enc(m.id)}/move`, { method: 'POST', body: JSON.stringify({ destinationId: dest }) });
  return moved?.id || m.id;
}

// ── Attachments → the claim's Docs ──
async function saveAttachments(base44: any, mailbox: string, m: any) {
  if (!m.hasAttachments) return [];
  const list = await graph(`/users/${enc(mailbox)}/messages/${enc(m.id)}/attachments?$select=id,name,contentType,size,isInline`);
  const saved: { ref: string; name: string }[] = [];
  for (const a of list?.value || []) {
    if (a['@odata.type'] !== '#microsoft.graph.fileAttachment') continue;
    const isImage = /^image\//i.test(a.contentType || '');
    if (a.isInline || (isImage && (a.size || 0) < 30 * 1024)) continue; // logos and signatures
    if ((a.size || 0) > MAX_ATTACHMENT) continue;
    const full = await graph(`/users/${enc(mailbox)}/messages/${enc(m.id)}/attachments/${enc(a.id)}`, { signal: AbortSignal.timeout(60000) });
    if (!full?.contentBytes) continue;
    const bin = Uint8Array.from(atob(full.contentBytes), (c) => c.charCodeAt(0));
    const name = clip(a.name || 'attachment', 150);
    const file = new File([bin], name, { type: a.contentType || 'application/octet-stream' });
    const up = await base44.asServiceRole.integrations.Core.UploadPrivateFile({ file });
    if (up?.file_uri) saved.push({ ref: `private-file:${up.file_uri}#${enc(name)}`, name });
  }
  return saved;
}

async function attachmentNames(mailbox: string, m: any): Promise<string[]> {
  if (!m.hasAttachments) return [];
  const list = await graph(`/users/${enc(mailbox)}/messages/${enc(m.id)}/attachments?$select=name,isInline`);
  return (list?.value || []).filter((a: any) => !a.isInline).map((a: any) => String(a.name || ''));
}

/**
 * Puts estimates and authorities into the claim's document checklist (they stay in
 * Docs as well) and fills the Key Date each one supplies when it is still empty.
 * Returns what was sorted, for the update text, and the claim fields to change.
 */
async function sortIntoChecklist(db: any, claim: any, saved: { ref: string; name: string }[], subject: string, receivedIso: string) {
  const docs = saved.filter((s) => /\.(pdf|docx?|xlsx?|tiff?)$/i.test(s.name));
  if (!docs.length) return { lines: [] as string[], patch: {} as any };
  const existing = await db.ClaimDocument.filter({ claim_id: claim.id });
  const filled = new Set<string>((existing || []).map((d: any) => d.item_key));
  const day = String(receivedIso || new Date().toISOString()).slice(0, 10);
  const lines: string[] = [];
  const patch: any = {};
  for (const d of docs) {
    const slot = docSlotFor(d.name, subject, docs.length === 1, filled);
    if (!slot) { lines.push(`${d.name}: in Docs, not sorted`); continue; }
    const dateField = DOC_DATE_FIELD[slot];
    const setDate = dateField && !claim[dateField] && !patch[dateField];
    if (setDate) patch[dateField] = day;
    await db.ClaimDocument.create({
      claim_id: claim.id, item_key: slot, file_url: d.ref, file_name: d.name,
      uploaded_by_email: 'email-filing', uploaded_by_name: 'Email filing', uploaded_at: new Date().toISOString(), source: 'email',
      ...(setDate ? { date_set_field: dateField, date_set_value: day } : {}),
    });
    filled.add(slot);
    lines.push(`${d.name}: ${DOC_LABEL[slot]}${setDate ? ` (date set ${day.split('-').reverse().join('/')})` : ''}`);
  }
  if (lines.some((l) => !l.endsWith('not sorted'))) {
    const all = await db.ClaimDocument.filter({ claim_id: claim.id });
    const counts = computeChecklistCounts(all, claim.doc_checklist_status || {});
    patch.doc_checklist_received = counts.received;
    patch.doc_checklist_total = counts.total;
  }
  // The claim's status rules run in the app: ask it to apply them next time the claim opens.
  if (Object.keys(patch).some((k) => Object.values(DOC_DATE_FIELD).includes(k))) patch.status_rules_pending = true;
  return { lines, patch };
}

function trackingClosed(c: any) {
  if (isCancelledClaim(c) || isTotalLossClaim(c)) return true;
  if (c.secondary_status === 'File Complete' || c.journey_status === 'Claim Complete') return true;
  return ['Invoiced', 'Invoice Paid'].includes(c.invoice_status);
}

/** Files one email onto a claim. Returns the EmailMessage fields to store. */
async function fileEmail(base44: any, ctx: any, mailbox: string, listed: any, claim: any, reason: string, filedBy: string) {
  const db = base44.asServiceRole.entities;
  const m = await fullMessage(mailbox, listed.id);
  const from = m?.from?.emailAddress?.address || '';
  const fromName = m?.from?.emailAddress?.name || from;
  const { type, party } = updateTypeFor(from, claim, ctx.dir);
  const saved = await saveAttachments(base44, mailbox, m);
  const attachments = saved.map((s) => s.ref);
  const sorted = await sortIntoChecklist(db, claim, saved, m.subject || '', m.receivedDateTime);

  const lines = [
    `EMAIL FROM ${fromName}${fromName !== from ? ` <${from}>` : ''} → ${mailbox}`,
    `Subject: ${clip(m.subject, 300) || '(no subject)'}`,
    '',
    tidyBody(bodyText(m)),
  ];
  if (attachments.length) lines.push('', `Attachments saved to Docs: ${attachments.length}`, ...sorted.lines.map((l) => `• ${l}`));

  const update = await db.ClaimUpdate.create({
    claim_id: claim.id,
    update_type: type,
    direction: 'Incoming',
    platform: 'E-Mail',
    contacted_party_name: party || fromName,
    contacted_party_detail: from,
    description: lines.join('\n'),
    file_urls: attachments,
  });

  const now = new Date();
  const patch: any = { ...sorted.patch };
  if (attachments.length) patch.file_urls = [...(Array.isArray(claim.file_urls) ? claim.file_urls : []), ...attachments];
  // An incoming update resets the 48-hour case timer, as it does when logged by hand.
  if (trackingClosed(claim)) patch.update_status_flag = 'Gray';
  else Object.assign(patch, { last_updated_at: now.toISOString(), next_update_due_at: new Date(now.getTime() + 48 * 3600 * 1000).toISOString(), update_status_flag: 'Green' });
  if (type === 'Bodyshop Communication') patch.unread_bodyshop_update = true;
  if (Object.keys(patch).length) await db.Claim.update(claim.id, patch);
  if (patch.file_urls) claim.file_urls = patch.file_urls;

  let graphId = m.id;
  try { graphId = await tidyInOutlook(mailbox, m, claim.job_number); } catch (e: any) { console.warn('Outlook tidy failed:', e?.message); }

  return {
    mailbox, internet_message_id: m.internetMessageId || listed.internetMessageId, graph_message_id: graphId,
    conversation_id: m.conversationId || '', subject: clip(m.subject, 300), from_address: from, from_name: clip(fromName, 150),
    to_addresses: clip([addressesOf(m.toRecipients), addressesOf(m.ccRecipients)].filter(Boolean).join(', '), 500),
    received_at: m.receivedDateTime, body_preview: clip(m.bodyPreview, 400), has_attachments: !!m.hasAttachments,
    status: 'filed', claim_id: claim.id, job_number: claim.job_number || '', match_reason: reason, candidate_claim_ids: [],
    update_type: type, claim_update_id: update?.id || '', attachment_refs: attachments, filed_by: filedBy, filed_at: now.toISOString(),
  };
}

function unmatchedRecord(mailbox: string, m: any, reason: string, candidates: any[] = []) {
  return {
    mailbox, internet_message_id: m.internetMessageId, graph_message_id: m.id, conversation_id: m.conversationId || '',
    subject: clip(m.subject, 300), from_address: m?.from?.emailAddress?.address || '', from_name: clip(m?.from?.emailAddress?.name, 150),
    to_addresses: clip([addressesOf(m.toRecipients), addressesOf(m.ccRecipients)].filter(Boolean).join(', '), 500),
    received_at: m.receivedDateTime, body_preview: clip(m.bodyPreview, 400), has_attachments: !!m.hasAttachments,
    status: 'unmatched', match_reason: reason, candidate_claim_ids: candidates.map((c) => c.id),
  };
}

async function decide(db: any, ctx: any, m: any) {
  const from = m?.from?.emailAddress?.address || '';
  if (SKIP_SENDERS.test(from)) return { skip: true, reason: 'Flowmotive or automatic sender' };
  if (isInvoiceEmail(m.subject || '', await attachmentNames((m as any)._mailbox, m))) {
    return { skip: true, invoice: true, reason: 'Invoice: left in the inbox, unread, for you' };
  }
  const thread = await threadClaim(db, m.conversationId);
  const result = matchEmail(ctx.index, m.subject || '', m.bodyPreview || '', thread);
  if (result.kind !== 'none') return { result };
  // The preview is short: look at the whole email before giving up.
  const full = await fullMessage((m as any)._mailbox, m.id);
  return { result: matchEmail(ctx.index, m.subject || '', bodyText(full), thread) };
}

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const gate = await requireInternalUser(base44);
    if (gate.response) return gate.response;
    const db = base44.asServiceRole.entities;
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || 'run');
    const who = gate.user?.email || 'system';

    if (!graphConfigured()) return Response.json({ error: 'Microsoft 365 is not connected yet (MS_ secrets missing).' }, { status: 503 });

    const { row, value: config } = await loadConfig(db);

    if (action === 'config') return Response.json({ config, mailboxes: MAILBOXES });

    if (action === 'saveConfig') {
      const next = body?.mailboxes || {};
      for (const b of MAILBOXES) {
        const mode = next[b.address]?.mode;
        if (mode !== 'off' && mode !== 'live') continue;
        const cur = config.mailboxes[b.address];
        if (mode === 'live' && cur.mode !== 'live') cur.live_since = new Date().toISOString();
        cur.mode = mode;
      }
      await saveConfig(db, row, config);
      return Response.json({ config });
    }

    if (action === 'dismiss') {
      const rec = await db.EmailMessage.get(String(body?.email_id || '')).catch(() => null);
      if (!rec) return Response.json({ error: 'Email not found' }, { status: 404 });
      await db.EmailMessage.update(rec.id, { status: 'dismissed', filed_by: who, filed_at: new Date().toISOString() });
      return Response.json({ ok: true });
    }

    if (action === 'assign') {
      const rec = await db.EmailMessage.get(String(body?.email_id || '')).catch(() => null);
      if (!rec) return Response.json({ error: 'Email not found' }, { status: 404 });
      if (rec.status === 'filed') return Response.json({ error: 'This email is already filed' }, { status: 409 });
      const claim = (await db.Claim.filter({ id: String(body?.claim_id || '') }))?.[0];
      if (!claim) return Response.json({ error: 'Claim not found' }, { status: 404 });
      const ctx = await loadContext(db);
      const fields = await fileEmail(base44, ctx, rec.mailbox, { id: rec.graph_message_id, internetMessageId: rec.internet_message_id }, claim,
        `Filed by hand by ${who}`, who);
      await db.EmailMessage.update(rec.id, fields);
      return Response.json({ ok: true, job_number: claim.job_number });
    }

    if (action === 'preview') {
      const mailbox = MAILBOXES.find((b) => b.address === body?.mailbox)?.address || MAILBOXES[0].address;
      const days = Math.min(Math.max(Number(body?.days) || 3, 1), 14);
      const since = new Date(Date.now() - days * 86400000).toISOString();
      const ctx = await loadContext(db);
      const msgs = (await inboxMessages(mailbox, since, 50)).reverse();
      const out = [];
      for (const m of msgs) {
        m._mailbox = mailbox;
        const d: any = await decide(db, ctx, m);
        const from = m?.from?.emailAddress?.address || '';
        let outcome = d.invoice ? 'invoice' : 'skip', claim = null, type = '';
        if (!d.skip) {
          if (d.result.kind === 'match') { outcome = 'file'; claim = d.result.claim; type = updateTypeFor(from, claim, ctx.dir).type; }
          else outcome = d.result.kind === 'ambiguous' ? 'ambiguous' : 'unfiled';
        }
        out.push({
          subject: clip(m.subject, 200), from, received: m.receivedDateTime, attachments: !!m.hasAttachments,
          outcome, job_number: claim?.job_number || '', claim_id: claim?.id || '', update_type: type,
          reason: d.skip ? d.reason : d.result.reason,
        });
      }
      return Response.json({ mailbox, days, results: out });
    }

    // ── run: every live mailbox ──
    const live = MAILBOXES.filter((b) => config.mailboxes[b.address]?.mode === 'live');
    if (!live.length) return Response.json({ ok: true, message: 'No mailbox is switched on', filed: 0, unmatched: 0 });
    const ctx = await loadContext(db);
    const summary: any[] = [];
    for (const box of live) {
      const mb = box.address;
      const liveSince = config.mailboxes[mb].live_since || new Date().toISOString();
      const last = (await db.EmailMessage.filter({ mailbox: mb }, '-received_at', 1))?.[0]?.received_at;
      const since = last && last > liveSince ? last : liveSince;
      let filed = 0, unmatched = 0, skipped = 0, failed = 0;
      for (const m of await inboxMessages(mb, since)) {
        m._mailbox = mb;
        if (!m.internetMessageId) continue;
        const seen = await db.EmailMessage.filter({ internet_message_id: m.internetMessageId, mailbox: mb }, undefined, 1);
        if (seen?.length) continue;
        try {
          const d: any = await decide(db, ctx, m);
          if (d.skip) {
            skipped++;
            await db.EmailMessage.create({ ...unmatchedRecord(mb, m, d.reason), status: 'skipped' });
            continue;
          }
          if (d.result.kind === 'match') {
            await db.EmailMessage.create(await fileEmail(base44, ctx, mb, m, d.result.claim, d.result.reason, 'auto'));
            filed++;
          } else {
            await db.EmailMessage.create(unmatchedRecord(mb, m, d.result.reason, d.result.candidates || []));
            unmatched++;
          }
        } catch (e: any) {
          failed++;
          console.error(`emailInbox: ${mb} "${clip(m.subject, 60)}":`, e?.message);
        }
      }
      summary.push({ mailbox: mb, filed, unmatched, skipped, failed });
    }
    return Response.json({ ok: true, summary });
  } catch (error: any) {
    console.error('emailInbox error:', error?.message);
    return Response.json({ error: error?.message || 'The email run failed' }, { status: 500 });
  }
});
