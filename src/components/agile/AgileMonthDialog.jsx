import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, ExternalLink, FileUp, Loader2, Trash2 } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/use-toast';
import {
  REPORT_PROMPT, REPORT_SCHEMA, ROW_STATUS, fmtGBP, monthLabel, reconcile,
} from '@/components/shared/agileFnol';

const TONE = {
  success: 'bg-success-bg text-success-fg',
  warning: 'bg-warning-bg text-warning-fg',
  danger: 'bg-danger-bg text-danger-fg',
};
const SPREADSHEET = /\.(xlsx|xls|csv)$/i;
const today = () => new Date().toISOString().slice(0, 10);

/** Read an Agile report into lines: spreadsheets are opened first, PDFs and images read directly. */
async function readReport(file) {
  const uploaded = await base44.integrations.Core.UploadFile({ file });
  let result;
  if (SPREADSHEET.test(file.name)) {
    const parsed = await base44.functions.invoke('parseClaimsSpreadsheet', { file_url: uploaded.file_url });
    const rows = parsed?.data?.rows || parsed?.rows || [];
    if (!rows.length) throw new Error('The spreadsheet looks empty.');
    result = await base44.integrations.Core.InvokeLLM({
      prompt: `${REPORT_PROMPT}\n\nThe report's rows, as read from the spreadsheet:\n${JSON.stringify(rows.slice(0, 600))}`,
      response_json_schema: REPORT_SCHEMA,
    });
  } else {
    result = await base44.integrations.Core.InvokeLLM({
      prompt: REPORT_PROMPT,
      file_urls: [uploaded.file_url],
      response_json_schema: REPORT_SCHEMA,
    });
  }
  if (result?.readable === false || !Array.isArray(result?.rows) || !result.rows.length) {
    throw new Error('Couldn’t find any charged lines in that file. Is it the Agile monthly report?');
  }
  return { fileUrl: uploaded.file_url, ...result };
}

function Line({ line, onOpen }) {
  const s = ROW_STATUS[line.status] || ROW_STATUS.ok;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
      <span className="font-semibold w-24">{line.reg || '—'}</span>
      <span className="text-xs text-muted-foreground w-20">{line.date || ''}</span>
      <span className="text-xs text-muted-foreground flex-1 min-w-[120px] truncate">{[line.client, line.reference].filter(Boolean).join(' · ')}</span>
      <span className="text-xs w-16 text-right">{line.amount ? fmtGBP(line.amount) : ''}</span>
      <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${TONE[s.tone]}`}>{s.label}</span>
      {line.claim_id ? (
        <button type="button" className="text-xs text-primary underline w-20 text-left" onClick={() => onOpen(line.claim_id)}>{line.job_number || 'Open'}</button>
      ) : <span className="w-20" />}
    </li>
  );
}

/**
 * One month with Agile: drop in their report, see it checked line by line against
 * our claims, and record their invoice and payment. The check is re-run against the
 * claims as they are now each time it opens, so a fix on a claim shows straight away.
 */
export default function AgileMonthDialog({ month, statement, claims, index, fee, userName, onClose, onOpenClaim }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fileRef = useRef(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(null); // a freshly read report, not yet saved
  const [inv, setInv] = useState({});
  const [saving, setSaving] = useState(false);
  const [showMatched, setShowMatched] = useState(false);

  useEffect(() => {
    setDraft(null); setError(''); setShowMatched(false);
    setInv({
      invoice_number: statement?.invoice_number || '',
      invoice_amount: statement?.invoice_amount ?? '',
      invoice_received_date: statement?.invoice_received_date || '',
    });
  }, [month, statement?.id]);

  const rows = draft?.rows || statement?.rows || [];
  const check = useMemo(() => reconcile({ rows, claims, index, month, fee }), [rows, claims, index, month, fee]);
  const hasReport = rows.length > 0;
  const issueLines = check.lines.filter((l) => l.status !== 'ok');
  const okLines = check.lines.filter((l) => l.status === 'ok');
  const expectedTotal = fee ? check.expected.length * fee : null;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['agile-statements'] });

  const onFile = async (file) => {
    if (!file) return;
    setReading(true); setError('');
    try {
      const read = await readReport(file);
      if (read.month && read.month !== month) {
        toast({ title: `That report looks like it’s for ${monthLabel(read.month)}`, description: `It has been checked against ${monthLabel(month)}. Open that month instead if it’s wrong.` });
      }
      setDraft({ ...read, file_name: file.name });
    } catch (e) {
      setError(e?.message || 'Couldn’t read that file.');
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const saveReport = async () => {
    setSaving(true);
    try {
      const data = {
        month,
        file_url: draft.fileUrl,
        file_name: draft.file_name,
        uploaded_by: userName,
        uploaded_at: new Date().toISOString(),
        rows: check.lines.map(({ reg, date, reference, client, amount, claim_id, job_number, status }) => ({ reg, date, reference, client, amount: Number(amount) || null, claim_id, job_number, status })),
        report_total: Number(draft.total) || check.reportTotal || null,
        fee_at_upload: fee,
      };
      if (statement?.id) await base44.entities.AgileStatement.update(statement.id, data);
      else await base44.entities.AgileStatement.create(data);
      setDraft(null);
      await refresh();
      toast({ title: `Agile report saved for ${monthLabel(month)}` });
    } catch (e) {
      toast({ title: 'Couldn’t save the report', description: e?.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const saveInvoice = async (extra = {}) => {
    setSaving(true);
    try {
      const data = {
        month,
        invoice_number: inv.invoice_number || '',
        invoice_amount: inv.invoice_amount === '' ? null : Number(inv.invoice_amount),
        invoice_received_date: inv.invoice_received_date || null,
        ...extra,
      };
      if (statement?.id) await base44.entities.AgileStatement.update(statement.id, data);
      else await base44.entities.AgileStatement.create(data);
      await refresh();
      toast({ title: extra.paid ? 'Marked as paid' : extra.paid === false ? 'Payment cleared' : 'Invoice details saved' });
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

  const invoiceAmount = inv.invoice_amount === '' ? null : Number(inv.invoice_amount);
  const invoiceDiff = invoiceAmount !== null && hasReport ? Math.round((invoiceAmount - (Number(draft?.total) || statement?.report_total || check.reportTotal)) * 100) / 100 : null;

  return (
    <Dialog open={!!month} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Agile FNOL · {monthLabel(month)}</DialogTitle>
          <DialogDescription>
            {check.expected.length} chargeable claim{check.expected.length === 1 ? '' : 's'} expected{expectedTotal !== null ? ` · ${fmtGBP(expectedTotal)} at ${fmtGBP(fee)} each` : ''}
          </DialogDescription>
        </DialogHeader>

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
            onDrop={(e) => { e.preventDefault(); onFile(e.dataTransfer.files?.[0]); }}
          >
            {reading ? <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /> : <FileUp className="w-5 h-5 text-muted-foreground" />}
            <span className="text-sm font-medium">{reading ? 'Reading the report…' : hasReport ? 'Drop a new report here to replace it' : 'Drop Agile’s monthly report here'}</span>
            <span className="text-xs text-muted-foreground">PDF, Excel or CSV, or click to choose</span>
            <input ref={fileRef} type="file" accept=".pdf,.xlsx,.xls,.csv,image/*" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} disabled={reading} />
          </label>
          {error && <p className="text-sm text-danger-fg">{error}</p>}

          {hasReport && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
                <div className="rounded-lg border border-border p-2"><div className="text-xs text-muted-foreground">On report</div><div className="font-bold">{check.lines.length} · {fmtGBP(Number(draft?.total) || statement?.report_total || check.reportTotal)}</div></div>
                <div className="rounded-lg border border-border p-2"><div className="text-xs text-muted-foreground">Matched</div><div className="font-bold text-success-fg">{okLines.length}</div></div>
                <div className="rounded-lg border border-border p-2"><div className="text-xs text-muted-foreground">To check</div><div className={`font-bold ${issueLines.length ? 'text-danger-fg' : ''}`}>{issueLines.length}</div></div>
                <div className="rounded-lg border border-border p-2"><div className="text-xs text-muted-foreground">Expected, not charged</div><div className={`font-bold ${check.missing.length ? 'text-warning-fg' : ''}`}>{check.missing.length}</div></div>
              </div>

              {check.issues === 0 && (
                <p className="flex items-center gap-1.5 text-sm text-success-fg font-medium"><CheckCircle2 className="w-4 h-4" /> Everything on the report matches the claims we expected.</p>
              )}

              {issueLines.length > 0 && (
                <div className="rounded-xl border border-border">
                  <h4 className="px-3 pt-2.5 text-xs font-semibold text-danger-fg flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Charged by Agile but needs checking</h4>
                  <ul className="divide-y divide-border">{issueLines.map((l, i) => <Line key={i} line={l} onOpen={onOpenClaim} />)}</ul>
                </div>
              )}

              {check.missing.length > 0 && (
                <div className="rounded-xl border border-border">
                  <h4 className="px-3 pt-2.5 text-xs font-semibold text-warning-fg">Expected but not on Agile’s report</h4>
                  <ul className="divide-y divide-border">
                    {check.missing.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-center gap-x-3 px-3 py-2 text-sm">
                        <span className="font-semibold w-24">{c.reg}</span>
                        <span className="text-xs text-muted-foreground flex-1 truncate">{c.client_name}</span>
                        <button type="button" className="text-xs text-primary underline" onClick={() => onOpenClaim(c.id)}>{c.job_number || 'Open'}</button>
                      </li>
                    ))}
                  </ul>
                  <p className="px-3 pb-2.5 text-[11px] text-muted-foreground">Not necessarily wrong: the claim may not have come through Agile. Worth a quick check.</p>
                </div>
              )}

              {okLines.length > 0 && (
                <div className="rounded-xl border border-border">
                  <button type="button" className="w-full text-left px-3 py-2.5 text-xs font-semibold text-success-fg" onClick={() => setShowMatched((v) => !v)}>
                    {showMatched ? 'Hide' : 'Show'} {okLines.length} matched line{okLines.length === 1 ? '' : 's'}
                  </button>
                  {showMatched && <ul className="divide-y divide-border border-t border-border">{okLines.map((l, i) => <Line key={i} line={l} onOpen={onOpenClaim} />)}</ul>}
                </div>
              )}

              {draft && (
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" size="sm" onClick={() => setDraft(null)} disabled={saving}>Discard</Button>
                  <Button size="sm" onClick={saveReport} disabled={saving}>Save this report</Button>
                </div>
              )}
            </>
          )}

          {!hasReport && check.expected.length > 0 && (
            <p className="text-xs text-muted-foreground">Until the report is in, you’d expect to be charged for {check.expected.length} claim{check.expected.length === 1 ? '' : 's'} this month.</p>
          )}
        </section>

        {/* The invoice */}
        <section className="space-y-2 border-t border-border pt-3">
          <h3 className="text-sm font-semibold">Agile’s invoice</h3>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="text-xs text-muted-foreground space-y-1"><span>Invoice number</span>
              <Input value={inv.invoice_number} onChange={(e) => setInv((v) => ({ ...v, invoice_number: e.target.value }))} />
            </label>
            <label className="text-xs text-muted-foreground space-y-1"><span>Amount (ex VAT)</span>
              <Input type="number" step="0.01" value={inv.invoice_amount} onChange={(e) => setInv((v) => ({ ...v, invoice_amount: e.target.value }))} placeholder={hasReport ? String(Number(draft?.total) || statement?.report_total || check.reportTotal || '') : ''} />
            </label>
            <label className="text-xs text-muted-foreground space-y-1"><span>Received</span>
              <Input type="date" value={inv.invoice_received_date} onChange={(e) => setInv((v) => ({ ...v, invoice_received_date: e.target.value }))} />
            </label>
          </div>
          {invoiceDiff !== null && Math.abs(invoiceDiff) > 0.01 && (
            <p className="text-xs text-warning-fg">The invoice is {fmtGBP(Math.abs(invoiceDiff))} {invoiceDiff > 0 ? 'more' : 'less'} than the report.</p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm">
              {statement?.paid ? <span className="text-success-fg font-semibold">Paid {statement.paid_date ? new Date(statement.paid_date).toLocaleDateString('en-GB') : ''}</span> : <span className="text-muted-foreground">Not paid yet</span>}
            </span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={saving} onClick={() => saveInvoice()}>Save invoice details</Button>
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
