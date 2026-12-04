import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, ExternalLink, FileUp, Loader2, Receipt, Trash2 } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/use-toast';
import {
  INVOICE_PROMPT, INVOICE_SCHEMA, REPORT_PROMPT, REPORT_SCHEMA, ROW_STATUS, feeFor, fmtGBP, isIssue,
  monthLabel, parseAgileGrid, reconcile,
} from '@/components/shared/agileFnol';

const TONE = {
  success: 'bg-success-bg text-success-fg',
  warning: 'bg-warning-bg text-warning-fg',
  danger: 'bg-danger-bg text-danger-fg',
  muted: 'bg-muted text-muted-foreground',
};
const SPREADSHEET = /\.(xlsx|xls|csv)$/i;
const today = () => new Date().toISOString().slice(0, 10);
const round2 = (n) => Math.round(n * 100) / 100;

/** Agile's report: an Excel/CSV in their usual layout is read exactly; anything else is read with AI. */
async function readReport(file) {
  const uploaded = await base44.integrations.Core.UploadFile({ file });
  if (SPREADSHEET.test(file.name)) {
    const res = await base44.functions.invoke('parseAgileReport', { file_url: uploaded.file_url });
    const grid = res?.data?.grid || res?.grid || [];
    const rows = parseAgileGrid(grid);
    if (rows.length) return { fileUrl: uploaded.file_url, rows };
    // Not the usual layout: hand the cells to the AI reader.
    const result = await base44.integrations.Core.InvokeLLM({
      prompt: `${REPORT_PROMPT}\n\nThe report's cells, row by row:\n${JSON.stringify(grid.slice(0, 800))}`,
      response_json_schema: REPORT_SCHEMA,
    });
    if (result?.readable !== false && result?.rows?.length) return { fileUrl: uploaded.file_url, rows: result.rows };
    throw new Error('Couldn’t find any claim lines in that spreadsheet.');
  }
  const result = await base44.integrations.Core.InvokeLLM({ prompt: REPORT_PROMPT, file_urls: [uploaded.file_url], response_json_schema: REPORT_SCHEMA });
  if (result?.readable === false || !result?.rows?.length) throw new Error('Couldn’t find any claim lines in that file. Is it Agile’s monthly report?');
  return { fileUrl: uploaded.file_url, rows: result.rows, month: result.month };
}

async function readInvoice(file) {
  const uploaded = await base44.integrations.Core.UploadFile({ file });
  const result = await base44.integrations.Core.InvokeLLM({ prompt: INVOICE_PROMPT, file_urls: [uploaded.file_url], response_json_schema: INVOICE_SCHEMA });
  if (result?.readable === false || !(Number(result?.subtotal) > 0 || Number(result?.total) > 0)) throw new Error('Couldn’t read that invoice.');
  return { fileUrl: uploaded.file_url, ...result };
}

function Line({ line, onOpen }) {
  const s = ROW_STATUS[line.status] || ROW_STATUS.ok;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
      <span className="font-semibold w-24">{line.reg || '—'}</span>
      <span className="text-xs text-muted-foreground w-20">{line.date ? line.date.split('-').reverse().join('/') : ''}</span>
      <span className="text-xs text-muted-foreground flex-1 min-w-[140px] truncate" title={[line.group, line.driver, line.reference, line.agile_status].filter(Boolean).join(' · ')}>
        {[line.group, line.driver].filter(Boolean).join(' · ')}
      </span>
      <span className="text-xs w-14 text-right font-medium">{fmtGBP(line.amount)}</span>
      <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${TONE[s.tone]}`} title={line.status === 'fee' ? `Expected ${fmtGBP(line.expected_fee)}` : line.status === 'charged_before' ? `Already charged in ${monthLabel(line.charged_before_month)}` : ''}>
        {s.label}{line.status === 'fee' && line.expected_fee ? ` (expected ${fmtGBP(line.expected_fee)})` : ''}{line.status === 'charged_before' ? ` (${monthLabel(line.charged_before_month)})` : ''}
      </span>
      {line.claim_id ? (
        <button type="button" className="text-xs text-primary underline w-20 text-left" onClick={() => onOpen(line.claim_id)}>{line.job_number || 'Open'}</button>
      ) : <span className="w-20" />}
    </li>
  );
}

/**
 * One month with Agile: drop in their report and their invoice, see the report
 * checked line by line against our claims, and mark the invoice paid. The check is
 * re-run against the claims as they are now each time, so a fix shows straight away.
 */
export default function AgileMonthDialog({ month, statement, claims, index, chargedElsewhere, userName, onClose, onOpenClaim }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fileRef = useRef(null);
  const invRef = useRef(null);
  const [reading, setReading] = useState('');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(null);
  const [inv, setInv] = useState({});
  const [saving, setSaving] = useState(false);
  const [show, setShow] = useState({ matched: false, uncharged: false });

  useEffect(() => {
    setDraft(null); setError(''); setShow({ matched: false, uncharged: false });
    setInv({
      invoice_number: statement?.invoice_number || '',
      invoice_amount: statement?.invoice_amount ?? '',
      invoice_vat: statement?.invoice_vat ?? '',
      invoice_total: statement?.invoice_total ?? '',
      invoice_issue_date: statement?.invoice_issue_date || '',
      invoice_due_date: statement?.invoice_due_date || '',
      invoice_received_date: statement?.invoice_received_date || '',
      invoice_file_url: statement?.invoice_file_url || '',
    });
  }, [month, statement?.id]);

  const rows = draft?.rows || statement?.rows || [];
  const check = useMemo(() => reconcile({ rows, claims, index, month, chargedElsewhere }), [rows, claims, index, month, chargedElsewhere]);
  const hasReport = rows.length > 0;
  const issueLines = check.lines.filter((l) => isIssue(l.status));
  const okLines = check.lines.filter((l) => l.status === 'ok');
  const unchargedLines = check.lines.filter((l) => l.status === 'not_charged');
  const expectedTotal = round2(check.expected.reduce((s, c) => s + (feeFor(c, index) || 0), 0));

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['agile-statements'] });
  const upsert = async (data) => {
    if (statement?.id) await base44.entities.AgileStatement.update(statement.id, data);
    else await base44.entities.AgileStatement.create({ month, ...data });
    await refresh();
  };

  const onReport = async (file) => {
    if (!file) return;
    setReading('report'); setError('');
    try {
      const read = await readReport(file);
      setDraft({ ...read, file_name: file.name });
    } catch (e) {
      setError(e?.message || 'Couldn’t read that file.');
    } finally {
      setReading('');
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const onInvoice = async (file) => {
    if (!file) return;
    setReading('invoice'); setError('');
    try {
      const r = await readInvoice(file);
      const next = {
        ...inv,
        invoice_number: r.invoice_number || inv.invoice_number,
        invoice_amount: Number(r.subtotal) || inv.invoice_amount,
        invoice_vat: Number(r.vat) || inv.invoice_vat,
        invoice_total: Number(r.total) || inv.invoice_total,
        invoice_issue_date: r.issue_date || inv.invoice_issue_date,
        invoice_due_date: r.due_date || inv.invoice_due_date,
        invoice_received_date: inv.invoice_received_date || today(),
        invoice_file_url: r.fileUrl,
      };
      setInv(next);
      if (r.month && r.month !== month) toast({ title: `That invoice looks like it’s for ${monthLabel(r.month)}`, description: 'Check you’re in the right month before saving.' });
      else toast({ title: 'Invoice read: check the figures and save' });
    } catch (e) {
      setError(e?.message || 'Couldn’t read that invoice.');
    } finally {
      setReading('');
      if (invRef.current) invRef.current.value = '';
    }
  };

  const saveReport = async () => {
    setSaving(true);
    try {
      await upsert({
        file_url: draft.fileUrl,
        file_name: draft.file_name,
        uploaded_by: userName,
        uploaded_at: new Date().toISOString(),
        rows: check.lines.map(({ group, reference, date, driver, reg, agile_status, completion, amount, claim_id, job_number, status }) => ({ group, reference, date, driver, reg, agile_status, completion: completion ?? '', amount, claim_id, job_number, status })),
        report_total: check.reportTotal,
        fee_at_upload: index.fee,
      });
      setDraft(null);
      toast({ title: `Agile report saved for ${monthLabel(month)}` });
    } catch (e) {
      toast({ title: 'Couldn’t save the report', description: e?.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
  const saveInvoice = async (extra = {}) => {
    setSaving(true);
    try {
      await upsert({
        invoice_number: inv.invoice_number || '',
        invoice_amount: num(inv.invoice_amount),
        invoice_vat: num(inv.invoice_vat),
        invoice_total: num(inv.invoice_total),
        invoice_issue_date: inv.invoice_issue_date || null,
        invoice_due_date: inv.invoice_due_date || null,
        invoice_received_date: inv.invoice_received_date || null,
        invoice_file_url: inv.invoice_file_url || '',
        ...extra,
      });
      toast({ title: extra.paid ? 'Marked as paid' : extra.paid === false ? 'Payment cleared' : 'Invoice saved' });
    } catch (e) {
      toast({ title: 'Couldn’t save', description: e?.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const removeReport = async () => {
    if (!statement?.id || !window.confirm('Remove the uploaded report for this month? The invoice details stay.')) return;
    await base44.entities.AgileStatement.update(statement.id, { rows: [], file_url: '', file_name: '', report_total: null });
    await refresh();
  };

  const invAmount = num(inv.invoice_amount);
  const invoiceDiff = invAmount !== null && hasReport ? round2(invAmount - check.reportTotal) : null;
  const shownStatus = (l) => <Line key={`${l.reg}-${l.reference}`} line={l} onOpen={onOpenClaim} />;

  return (
    <Dialog open={!!month} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Agile FNOL · {monthLabel(month)}</DialogTitle>
          <DialogDescription>
            {check.expected.length} chargeable claim{check.expected.length === 1 ? '' : 's'} received this month · about {fmtGBP(expectedTotal)} ex VAT
          </DialogDescription>
        </DialogHeader>

        {error && <p className="text-sm text-danger-fg">{error}</p>}

        {/* The report */}
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Agile’s report</h3>
            {statement?.file_url && !draft && (
              <div className="flex items-center gap-1">
                <Button variant="ghost" size="sm" className="h-8 gap-1" onClick={() => window.open(statement.file_url, '_blank', 'noopener')}><ExternalLink className="w-3.5 h-3.5" /> {statement.file_name || 'View file'}</Button>
                <Button variant="ghost" size="sm" className="h-8 px-2 text-muted-foreground" onClick={removeReport} aria-label="Remove report"><Trash2 className="w-3.5 h-3.5" /></Button>
              </div>
            )}
          </div>

          <label
            className="flex flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-border p-4 text-center cursor-pointer hover:bg-muted/50"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); onReport(e.dataTransfer.files?.[0]); }}
          >
            {reading === 'report' ? <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /> : <FileUp className="w-5 h-5 text-muted-foreground" />}
            <span className="text-sm font-medium">{reading === 'report' ? 'Reading the report…' : hasReport ? 'Drop a new report here to replace it' : 'Drop Agile’s monthly claims report here'}</span>
            <span className="text-xs text-muted-foreground">Excel works best; PDF and CSV too. Or click to choose</span>
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv,.pdf,image/*" className="sr-only" onChange={(e) => onReport(e.target.files?.[0])} disabled={!!reading} />
          </label>

          {hasReport && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
                <div className="rounded-lg border border-border p-2"><div className="text-xs text-muted-foreground">Charged</div><div className="font-bold">{check.charged.length} · {fmtGBP(check.reportTotal)}</div></div>
                <div className="rounded-lg border border-border p-2"><div className="text-xs text-muted-foreground">Matched</div><div className="font-bold text-success-fg">{okLines.length}</div></div>
                <div className="rounded-lg border border-border p-2"><div className="text-xs text-muted-foreground">To check</div><div className={`font-bold ${issueLines.length ? 'text-danger-fg' : ''}`}>{issueLines.length}</div></div>
                <div className="rounded-lg border border-border p-2"><div className="text-xs text-muted-foreground">Expected, not charged</div><div className={`font-bold ${check.missing.length ? 'text-warning-fg' : ''}`}>{check.missing.length}</div></div>
              </div>

              {issueLines.length === 0 && (
                <p className="flex items-center gap-1.5 text-sm text-success-fg font-medium"><CheckCircle2 className="w-4 h-4" /> Every charge on the report matches a claim we expected, at the right fee.</p>
              )}

              {issueLines.length > 0 && (
                <div className="rounded-xl border border-border">
                  <h4 className="px-3 pt-2.5 text-xs font-semibold text-danger-fg flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Charged by Agile, needs checking</h4>
                  <ul className="divide-y divide-border">{issueLines.map(shownStatus)}</ul>
                </div>
              )}

              {check.missing.length > 0 && (
                <div className="rounded-xl border border-border">
                  <h4 className="px-3 pt-2.5 text-xs font-semibold text-warning-fg">Expected but not charged on any report yet</h4>
                  <ul className="divide-y divide-border">
                    {check.missing.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-center gap-x-3 px-3 py-2 text-sm">
                        <span className="font-semibold w-24">{c.reg}</span>
                        <span className="text-xs text-muted-foreground flex-1 truncate">{[c.client_name, c.referrer].filter(Boolean).join(' · ')}</span>
                        <button type="button" className="text-xs text-primary underline" onClick={() => onOpenClaim(c.id)}>{c.job_number || 'Open'}</button>
                      </li>
                    ))}
                  </ul>
                  <p className="px-3 pb-2.5 text-[11px] text-muted-foreground">Not necessarily wrong: Agile may charge it next month, or it didn’t come through Agile.</p>
                </div>
              )}

              {[['matched', okLines, 'matched charge', 'text-success-fg'], ['uncharged', unchargedLines, 'line not charged (£0)', 'text-muted-foreground']].map(([key, list, word, cls]) => list.length > 0 && (
                <div key={key} className="rounded-xl border border-border">
                  <button type="button" className={`w-full text-left px-3 py-2.5 text-xs font-semibold ${cls}`} onClick={() => setShow((s) => ({ ...s, [key]: !s[key] }))}>
                    {show[key] ? 'Hide' : 'Show'} {list.length} {word}{list.length === 1 ? '' : 's'}
                  </button>
                  {show[key] && <ul className="divide-y divide-border border-t border-border">{list.map(shownStatus)}</ul>}
                </div>
              ))}

              {draft && (
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" size="sm" onClick={() => setDraft(null)} disabled={saving}>Discard</Button>
                  <Button size="sm" onClick={saveReport} disabled={saving}>Save this report</Button>
                </div>
              )}
            </>
          )}
        </section>

        {/* The invoice */}
        <section className="space-y-2 border-t border-border pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Agile’s invoice</h3>
            <div className="flex items-center gap-1">
              {inv.invoice_file_url && <Button variant="ghost" size="sm" className="h-8 gap-1" onClick={() => window.open(inv.invoice_file_url, '_blank', 'noopener')}><ExternalLink className="w-3.5 h-3.5" /> View invoice</Button>}
              <Button variant="outline" size="sm" className="h-8 gap-1.5" disabled={!!reading} onClick={() => invRef.current?.click()}>
                {reading === 'invoice' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Receipt className="w-3.5 h-3.5" />} {reading === 'invoice' ? 'Reading…' : 'Upload invoice'}
              </Button>
              <input ref={invRef} type="file" accept=".pdf,image/*" className="sr-only" onChange={(e) => onInvoice(e.target.files?.[0])} />
            </div>
          </div>
          <div className="grid gap-2 grid-cols-2 sm:grid-cols-4">
            {[['invoice_number', 'Invoice number', 'text'], ['invoice_amount', 'Net (ex VAT)', 'number'], ['invoice_vat', 'VAT', 'number'], ['invoice_total', 'Total to pay', 'number'],
              ['invoice_issue_date', 'Issued', 'date'], ['invoice_due_date', 'Due', 'date'], ['invoice_received_date', 'Received', 'date']].map(([k, label, type]) => (
              <label key={k} className="text-xs text-muted-foreground space-y-1"><span>{label}</span>
                <Input type={type} step={type === 'number' ? '0.01' : undefined} value={inv[k] ?? ''} onChange={(e) => setInv((v) => ({ ...v, [k]: e.target.value }))} />
              </label>
            ))}
          </div>
          {invoiceDiff !== null && Math.abs(invoiceDiff) > 0.01 && (
            <p className="text-xs text-warning-fg">The invoice net is {fmtGBP(Math.abs(invoiceDiff))} {invoiceDiff > 0 ? 'more' : 'less'} than the charges on the report ({fmtGBP(check.reportTotal)}).</p>
          )}
          {invoiceDiff !== null && Math.abs(invoiceDiff) <= 0.01 && (
            <p className="text-xs text-success-fg">The invoice net matches the report.</p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm">
              {statement?.paid ? <span className="text-success-fg font-semibold">Paid {statement.paid_date ? new Date(statement.paid_date).toLocaleDateString('en-GB') : ''}</span> : <span className="text-muted-foreground">Not paid yet</span>}
            </span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={saving} onClick={() => saveInvoice()}>Save invoice</Button>
              {statement?.paid
                ? <Button variant="ghost" size="sm" disabled={saving} onClick={() => saveInvoice({ paid: false, paid_date: null })}>Undo paid</Button>
                : <Button size="sm" disabled={saving} onClick={() => saveInvoice({ paid: true, paid_date: today() })}>Mark paid</Button>}
            </div>
          </div>
        </section>
      </DialogContent>
    </Dialog>
  );
}
