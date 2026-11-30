import React, { useEffect, useMemo, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { AlertTriangle, Check, Loader2, Sparkles, X } from 'lucide-react';
import { fmtGBP } from '@/components/shared/creditRepairRates';
import HighlightableDocumentViewer from '@/components/shared/HighlightableDocumentViewer';
import TopLevelReviewWindow from '@/components/shared/TopLevelReviewWindow';
import ExtractedFigureRow from './ExtractedFigureRow';
import InvoiceReviewChecks from './InvoiceReviewChecks';
import {
  REQUIRED_FIGURES,
  buildExtractionPrompt,
  checkArithmetic,
  checkRightInvoice,
  correctionsFromReview,
  emptyFigures,
  expectedInvoice,
  extractionSchema,
  figuresForReview,
  findInvoiceNumberElsewhere,
  figuresNeedingReview,
  fetchSourceSnippets,
  invoiceFigures,
  snippetsFromExtraction,
  round2,
  toNum,
} from './invoiceReview';
import { isInvoiceDocument, isPrivatePayingClaim } from '@/components/shared/invoiceChecklist';
import RepairCostFromInvoice, { repairCostOffer } from './RepairCostFromInvoice';
import { isVatExcessItem, vatExcessCheck, vatExcessFigures } from './vatExcessReview';
import InvoiceVsAuthority from './InvoiceVsAuthority';
import {
  FINAL_INVOICE_KEY,
  authorityContributions,
  authorityWorkings,
  claimAuthorityExpectation,
  compareToAuthority,
  hasSplit,
  missingExpectationText,
  splitFromFigures,
} from './invoiceAuthorityCheck';
import AddressedToClientField from './AddressedToClientField';

import { resolveFileUrl } from '@/lib/privateFiles';
/**
 * The check before an invoice is recorded: the document on the left, the figures
 * the AI read off it on the right, each one highlighted where it was found.
 * Nothing is saved to the claim until the user confirms here.
 */
export default function InvoiceReviewModal({
  isOpen, onClose, claim, vatExcess, item, party, fileUrl, fileName, onConfirm, onReinvoiceEmail,
  vatExcessFiled = false,
}) {
  const [status, setStatus] = useState('reading');
  const [figures, setFigures] = useState(emptyFigures);
  const [raw, setRaw] = useState({});
  const [confidence, setConfidence] = useState({});
  const [snippets, setSnippets] = useState({});
  const [derived, setDerived] = useState([]);
  const [touched, setTouched] = useState({});
  const [reviewed, setReviewed] = useState({});
  const [focused, setFocused] = useState('invoice_number');
  const [acked, setAcked] = useState({});
  const [acceptedMismatch, setAcceptedMismatch] = useState(false);
  const [reason, setReason] = useState('');
  const [duplicate, setDuplicate] = useState(null);
  const [repairCostChoice, setRepairCostChoice] = useState(null);
  const [authorityChoice, setAuthorityChoice] = useState(null);
  // No excess on this job after all (waived, or the policy has none): the invoice is
  // measured as if the excess were nil, and the claim's excess is set to nil on save.
  const [noExcess, setNoExcess] = useState(false);
  // An invoice over the authority accepted anyway, with the reason recorded.
  const [overrideOver, setOverrideOver] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  // The insurer's invoice raised in the client's name at the insurer's request: the
  // whole invoice is their share of the repair, and the note saying who asked is
  // required before it can be saved that way.
  const [addressedToClient, setAddressedToClient] = useState(false);
  const [addressedNote, setAddressedNote] = useState('');
  // The other names this claim's repairer is already known by, and the ones accepted
  // on this screen — a name variation is remembered on the repairer's own record, so
  // the next invoice from the same branch is recognised without being asked again.
  const [alternatives, setAlternatives] = useState([]);
  const [remembered, setRemembered] = useState([]);
  // Whether this same invoice is to be filed as the customer's own invoice too, where
  // it carries their share of the repair. Left unset until the invoice has been read:
  // where it applies it starts ticked, and a deliberate untick overrides that.
  const [fileVatExcessChoice, setFileVatExcessChoice] = useState(null);

  // What this particular invoice carries: the standard set, the few a document
  // names for itself, and any figures read beside them — a salvage invoice's
  // storage charge and admin charges.
  // A VAT & Excess invoice carries the same three amounts under different names —
  // the excess, the VAT on the repair and the total.
  const vatExcessItem = isVatExcessItem(item);
  const fields = useMemo(() => {
    const read = invoiceFigures(item);
    return vatExcessItem ? vatExcessFigures(read) : read;
  }, [item, vatExcessItem]);

  // A job the customer pays for privately carries one invoice for the whole repair,
  // addressed to us: none of the insurer-side readings — a split between payers, a
  // VAT & excess invoice, an invoice raised in the client's name — apply to it.
  const privateJob = isPrivatePayingClaim(claim);
  const repairerLinked = item?.party === 'repairer' && !!claim?.bodyshop_id;

  // Read the document once each time the screen opens.
  useEffect(() => {
    if (!isOpen || !fileUrl) return undefined;
    let cancelled = false;
    setStatus('reading');
    setFigures(emptyFigures(fields));
    setRaw({});
    setConfidence({});
    setSnippets({});
    setDerived([]);
    setTouched({});
    setReviewed({});
    setAcked({});
    setAcceptedMismatch(false);
    setReason('');
    setDuplicate(null);
    setRepairCostChoice(null);
    setAuthorityChoice(null);
    setNoExcess(false);
    setOverrideOver(false);
    setOverrideReason('');
    setFileVatExcessChoice(null);
    setAddressedToClient(false);
    setAddressedNote('');
    setRemembered([]);
    setFocused('invoice_number');

    (async () => {
      try {
        const result = await base44.integrations.Core.InvokeLLM({
          prompt: buildExtractionPrompt({ item, claim, party, fields }),
          // A private file is read through a short-lived signed link (see @/lib/privateFiles).
          file_urls: [await resolveFileUrl(fileUrl, { purpose: 'read' })],
          response_json_schema: extractionSchema(fields),
        });
        if (cancelled) return;
        const readable = result?.readable !== false;
        const extracted = readable ? result : {};
        const read = figuresForReview(extracted, fields);

        // Where each figure sits on the document. If the reading pass didn't say,
        // ask once more — the review is only useful with those pointers.
        let found = snippetsFromExtraction(extracted);
        if (readable && !Object.values(found).some(Boolean)) {
          try {
            found = await fetchSourceSnippets(base44, fileUrl, read.figures, fields);
          } catch (e) {
            console.error('Snippet lookup failed', e);
          }
        }
        if (cancelled) return;

        setFigures(read.figures);
        setRaw(read.raw);
        setConfidence(read.confidence);
        setDerived(read.derived);
        setSnippets(found);
        setStatus(readable ? 'ready' : 'failed');
      } catch (e) {
        console.error('Invoice reading failed', e);
        if (!cancelled) setStatus('failed');
      }
    })();

    return () => { cancelled = true; };
  }, [isOpen, fileUrl, fields]);

  // The other names this repairer is known by, so an invoice under a branch or
  // trading name is recognised straight away.
  useEffect(() => {
    setAlternatives([]);
    if (!isOpen || !repairerLinked) return undefined;
    let cancelled = false;
    base44.entities.Bodyshop.get(claim.bodyshop_id)
      .then((shop) => {
        if (!cancelled) setAlternatives(Array.isArray(shop?.alternative_names) ? shop.alternative_names : []);
      })
      .catch((e) => console.error('Could not load the repairer’s other names', e));
    return () => { cancelled = true; };
  }, [isOpen, repairerLinked, claim?.bodyshop_id]);

  // Accepting a name variation keeps it: it is written to the repairer's own record,
  // so every later invoice from that branch is recognised without a note.
  const acceptVariation = async (variation) => {
    const name = String(variation?.printed || '').trim();
    if (!name) return;
    const next = Array.from(new Set([...alternatives, name]));
    setAlternatives(next);
    setRemembered((prev) => [...prev, name]);
    if (!claim?.bodyshop_id) return;
    try {
      await base44.entities.Bodyshop.update(claim.bodyshop_id, { alternative_names: next });
    } catch (e) {
      console.error('Could not save the repairer’s other name', e);
    }
  };

  // Has this invoice number already been recorded on another claim?
  useEffect(() => {
    if (!isOpen || status === 'reading') return undefined;
    const number = String(figures.invoice_number || '').trim();
    if (number.length < 3) { setDuplicate(null); return undefined; }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const others = await findInvoiceNumberElsewhere(base44, number, claim?.id);
      if (cancelled || !others) return;
      setDuplicate(others.map((c) => ({ ...c, number })));
    }, 600);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [isOpen, status, figures.invoice_number, claim?.id]);

  const setFigure = (key, value) => {
    setFigures((prev) => ({ ...prev, [key]: value }));
    setTouched((prev) => ({ ...prev, [key]: true }));
  };

  // A close-out document is filed for the date printed on it: the figures on it
  // are read and logged, but only the Final Insurer Invoice's total is needed,
  // because the claim's final repair cost comes from it.
  // A document is filed for the date printed on it. Where it carries figures of its
  // own that our invoices are worked out from — a salvage invoice's storage charge —
  // those have to be read before it can be filed, so nothing is left waiting on a
  // figure that was never recorded.
  const requiredKeys = isInvoiceDocument(item) && !item?.setsRepairCost
    ? ['invoice_date', ...(item?.extraFigures || []).filter((f) => f.required).map((f) => f.key)]
    : Object.keys(REQUIRED_FIGURES);
  const missingRequired = requiredKeys
    .filter((key) => !String(figures[key] ?? '').trim())
    .map((key) => REQUIRED_FIGURES[key]
      || `Enter the ${(fields.find((f) => f.key === key)?.label || key).toLowerCase()}`);

  const needsReviewKeys = useMemo(() => figuresNeedingReview(figures, confidence, fields), [figures, confidence, fields]);
  const unreviewed = needsReviewKeys.filter((key) => !reviewed[key] && !touched[key]);
  const unreviewedLabels = unreviewed.map((key) => fields.find((f) => f.key === key)?.label || key);

  // The VAT & Excess invoice is checked against the policy excess and the VAT
  // content of the repair, not by the 20%-of-the-excess rule that a normal VAT
  // invoice is held to.
  const vatExcessResult = vatExcessItem ? vatExcessCheck(figures, claim) : null;
  // The repairer's final invoice usually takes the customer's excess (and any
  // contribution) off its subtotal, so a total that is the figures less those adds up.
  const arithmetic = vatExcessResult
    ? vatExcessResult.issues
    : checkArithmetic(figures, item?.setsRepairCost
      ? { excess: noExcess ? 0 : (toNum(claim?.policy_excess) || 0), contributions: authorityContributions(claim) }
      : {});
  // Only the insurer's own invoice can be addressed to the client at the insurer's
  // request; ticking it means the party it is written to is not the thing to check.
  const clientAddressed = item?.key === FINAL_INVOICE_KEY && addressedToClient;
  const { issues: matchIssues, variations: nameVariations } = checkRightInvoice(
    figures, claim, item, { addressedToClient: clientAddressed, alternatives }
  );
  const expected = expectedInvoice(item, claim);
  const invoiceTotal = toNum(figures.amount_total);
  const mismatch = expected.amount && invoiceTotal !== null && Math.abs(invoiceTotal - expected.amount) >= 0.01
    ? { invoiceTotal, expected }
    : null;

  const mismatchAccepted = !mismatch || (acceptedMismatch && reason.trim().length > 0);

  // What the insurer's share of this repair should come to, and what the customer
  // pays the repairer themselves — the two together are the whole repair, which is
  // what the claim's final repair cost has to be. Nothing to work it out from until
  // a Final Authority is on the claim, or on a job with no insurer on it at all.
  const checkedClaim = noExcess ? { ...claim, policy_excess: 0, excess_tbc: false } : claim;
  const expectation = item?.setsRepairCost ? claimAuthorityExpectation(checkedClaim, { invoiceFigures: figures }) : null;

  // The invoice's own split of the repair, where the document prints one: its two
  // shares are checked against their own halves of the authorisation, and the whole
  // repair is the invoice's own total — never that total plus the customer's share a
  // second time. An invoice addressed to the client at the insurer's request is not
  // split at all: the whole of it is the insurer's share.
  const split = useMemo(
    () => (clientAddressed
      ? { insurer: null, customer: null, total: toNum(figures.amount_total) }
      : splitFromFigures(figures)),
    [figures, clientAddressed]
  );

  // The whole repair set against the repair cost already on the claim: it fills the
  // figure in where there is none, and is flagged where it differs.
  const costOffer = repairCostOffer(item, claim, figures, expectation);
  const useRepairCost = repairCostChoice ?? costOffer?.defaultUse ?? false;

  // The repairer's invoice against the insurer's own share of the authorised amount,
  // and an invoice over it can never be saved as the Final Insurer Invoice at all.
  // Only the Final Authority is used: without one there is nothing to measure the
  // invoice against, so the check says it is waiting for it rather than falling back
  // on the initial or supplementary authorities, which are records only.
  const comparison = item?.setsRepairCost
    ? (expectation
      ? compareToAuthority(invoiceTotal, expectation, vatExcess, split)
      : {
        status: 'waiting',
        reason: 'no_final_authority',
        headline: {
          tone: 'wait',
          text: missingExpectationText(claim),
        },
      })
    : null;
  const overAuthority = comparison?.status === 'over';
  // Over by exactly the excess: the invoice takes no excess off. Either the claim's
  // excess is wrong (none on this job) or the invoice is — offered as a choice.
  const excessOnly = !noExcess && overAuthority && comparison?.overReason === 'insurer'
    && (expectation?.excess || 0) > 0
    && Math.abs(round2((comparison?.difference || 0) - expectation.excess)) <= 0.05;
  const overAccepted = overAuthority && overrideOver && overrideReason.trim().length > 0;
  const reinvoiceRequested = authorityChoice === 'reinvoice';
  const choiceNeeded = comparison?.status === 'under' && !authorityChoice;

  // Where we handle this client's VAT and excess, the invoice often carries their own
  // half of the repair as a payable line of its own — which is exactly what the VAT &
  // Excess Invoice In bills. Filing the one document for both means that invoice is on
  // file at once, and no separate copy has to be chased for it.
  // Only a real split counts: an excess line taken off the insurer's total is not the
  // customer's half of the repair (see effectiveSplit).
  const realSplit = comparison?.split || (expectation ? null : split);
  const splitCustomerShare = toNum(realSplit?.customer);
  const offerVatExcessFile = !!vatExcess
    && !privateJob
    && !!item?.setsRepairCost
    && hasSplit(realSplit)
    && splitCustomerShare > 0
    && !vatExcessFiled;
  // Offered where it applies, and ticked to start with: this document is what that
  // invoice bills, so the one copy serves both unless the user untick it.
  const fileVatExcess = fileVatExcessChoice ?? offerVatExcessFile;
  const fileVatExcessConfirmed = offerVatExcessFile && fileVatExcess;

  const softBlockers = [
    ...arithmetic.map((text, i) => ({ id: `arith-${i}`, text })),
    ...matchIssues.map((text, i) => ({ id: `match-${i}`, text })),
    ...(duplicate?.length ? [{ id: 'duplicate', text: `Invoice ${figures.invoice_number} is already recorded on ${duplicate.map((d) => d.job_number || 'another claim').join(', ')}` }] : []),
  ];
  const canConfirm = status !== 'reading'
    && missingRequired.length === 0
    && unreviewed.length === 0
    && mismatchAccepted
    && (!overAuthority || overAccepted)
    && !choiceNeeded
    // Ticking the option records why the insurer's invoice is in the client's name,
    // so it can't be saved without the note.
    && (!clientAddressed || addressedNote.trim().length > 0);

  // One save at a time: a second click while the first is saving does nothing.
  const [saving, setSaving] = useState(false);
  const handleConfirm = async () => {
    if (saving) return;
    const accepted = [];
    if (mismatch && acceptedMismatch) {
      accepted.push(`the invoice total ${fmtGBP(mismatch.invoiceTotal)} differs from our calculated ${fmtGBP(mismatch.expected.amount)}${mismatch.expected.note ? ` (${mismatch.expected.note})` : ''} — accepted with the reason: ${reason.trim()}`);
    }
    if (comparison?.status === 'under') {
      accepted.push(`${authorityWorkings(comparison)} — the invoice total of ${fmtGBP(comparison.insurerPart)} is ${fmtGBP(Math.abs(comparison.difference))} under that; ${reinvoiceRequested ? 'a corrected invoice requested from the repairer' : `accepted, the whole repair of ${fmtGBP(comparison.fullCost)} becoming the claim's final repair cost`}`);
    }
    if (noExcess) {
      accepted.push(`the invoice takes no excess off — the claim's policy excess of ${fmtGBP(toNum(claim?.policy_excess) || 0)} set to nil (no excess on this job)`);
    }
    if (overAccepted) {
      accepted.push(`${authorityWorkings(comparison)} — the invoice total of ${fmtGBP(comparison.insurerPart)} is ${fmtGBP(Math.abs(comparison.difference))} over that; accepted anyway with the reason: ${overrideReason.trim()}`);
    }
    if (comparison?.status === 'match') {
      accepted.push(`${authorityWorkings(comparison)} — the invoice total of ${fmtGBP(comparison.insurerPart)} matches, making the whole repair ${fmtGBP(comparison.fullCost)} against the authorised ${fmtGBP(comparison.authority)}`);
    }
    softBlockers.filter((b) => acked[b.id]).forEach((b) => accepted.push(`${b.text} — accepted`));
    setSaving(true);
    try {
      await onConfirm({
        figures,
        corrections: correctionsFromReview(figures, raw, derived, fields),
        accepted,
        // An invoice waiting on a corrected copy doesn't set the repair cost: the
        // final repair cost comes from an invoice that is within the authority and
        // accepted.
        useAsRepairCost: !!costOffer && useRepairCost && !reinvoiceRequested,
        acceptInvoiceTotal: authorityChoice === 'accept' || overAccepted,
        noExcess,
        requestReinvoice: reinvoiceRequested,
        fileVatExcess: fileVatExcessConfirmed,
        addressedToClient: clientAddressed ? addressedNote.trim() : null,
      });
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  // The text to highlight on the document is the figure as it is printed there:
  // money carries separators that the bare stored number doesn't, so for amounts
  // the snippet is asked for the amount as written on the invoice.
  const focusedField = fields.find((f) => f.key === focused);
  const highlightText = (() => {
    const value = String(figures[focused] ?? '');
    if (!value) return '';
    if (focusedField?.type === 'number') {
      const printed = String(snippets[focused] || '').match(/[£$]?\s?\d[\d,]*(?:\.\d{1,2})?/);
      if (printed) return printed[0].trim();
    }
    return raw[focused] || value;
  })();

  return (
    <TopLevelReviewWindow
      isOpen={isOpen}
      onClose={onClose}
      label="Check this invoice before it's saved"
      className="!overflow-hidden"
    >
        <div className="flex items-center gap-3 px-4 py-2.5 border-b border-border flex-shrink-0">
          <div className="w-8 h-8 rounded-full bg-purple-500/20 flex items-center justify-center flex-shrink-0">
            <Sparkles className="w-4 h-4 text-purple-600 dark:text-purple-400" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-bold text-foreground">Check this invoice before it's saved</h3>
            <p className="text-xs text-muted-foreground truncate">
              {item?.label} · {fileName}
            </p>
          </div>
          <button type="button" onClick={onClose} title="Reject the upload" className="p-1.5 rounded-lg hover:bg-muted transition-colors flex-shrink-0">
            <X className="w-4 h-4 text-muted-foreground" />
          </button>
        </div>

        <div className="flex-1 flex flex-col md:flex-row overflow-hidden min-h-0">
          <div className="md:w-[55%] h-52 md:h-full border-b md:border-b-0 md:border-r border-border flex flex-col min-h-0">
            <div className="px-3 py-1.5 bg-muted/40 border-b border-border text-xs font-semibold text-muted-foreground flex-shrink-0">
              The document
            </div>
            <div className="flex-1 min-h-0">
              <HighlightableDocumentViewer fileUrl={fileUrl} highlightText={highlightText} fitWidth allowFullscreen />
            </div>
          </div>

          <div className="md:w-[45%] flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5">
            {status === 'reading' && (
              <div className="flex items-center gap-2 rounded-lg border border-purple-300 dark:border-purple-800 bg-purple-50 dark:bg-purple-900/20 px-2.5 py-2">
                <Loader2 className="w-4 h-4 animate-spin text-purple-600 dark:text-purple-400 flex-shrink-0" />
                <p className="text-xs font-semibold text-purple-700 dark:text-purple-300">Reading the invoice — the figures will appear here.</p>
              </div>
            )}

            {status === 'failed' && (
              <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-bg px-2.5 py-2">
                <AlertTriangle className="w-4 h-4 text-warning-fg flex-shrink-0 mt-px" />
                <p className="text-xs font-semibold text-warning-fg">
                  We couldn't read this document. Enter the figures from the invoice yourself — everything else on this screen still applies.
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              {fields.map((field) => (
                <ExtractedFigureRow
                  key={field.key}
                  field={field}
                  value={figures[field.key]}
                  confidence={status === 'reading' ? 'missing' : (confidence[field.key] || 'missing')}
                  snippet={snippets[field.key]}
                  focused={focused === field.key}
                  needsReview={needsReviewKeys.includes(field.key)}
                  reviewed={!!reviewed[field.key]}
                  onChange={setFigure}
                  onFocus={() => setFocused(field.key)}
                  onReview={(key, on) => setReviewed((prev) => ({ ...prev, [key]: on }))}
                />
              ))}
            </div>

            <RepairCostFromInvoice offer={costOffer} useIt={useRepairCost} onUse={setRepairCostChoice} />

            {offerVatExcessFile && (
              <div className="space-y-1.5 rounded-lg border border-border bg-muted/30 px-2.5 py-2">
                <p className="text-xs font-semibold text-foreground">
                  File this invoice as the VAT &amp; Excess Invoice In too
                </p>
                <p className="text-xs leading-snug text-muted-foreground">
                  It carries {fmtGBP(splitCustomerShare)} payable by {claim?.client_name || 'the customer'}, which is what
                  that invoice bills. Filing it here puts that invoice on file at once, so no separate copy has to be
                  chased for it.
                </p>
                <label className="flex cursor-pointer items-start gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={fileVatExcess}
                    onChange={(e) => setFileVatExcessChoice(e.target.checked)}
                    className="mt-0.5 rounded border-border"
                  />
                  <span>Also file it as the VAT &amp; Excess Invoice In at {fmtGBP(splitCustomerShare)}.</span>
                </label>
              </div>
            )}

            {/* The repairer's invoice is measured against the authority on an insurer
                job, and against the purchase order that authorises a repair the
                customer is paying for privately. */}
            {item?.setsRepairCost && (
              <InvoiceVsAuthority
                label={item.label}
                comparison={comparison}
                mode="invoice"
                choice={authorityChoice}
                onChoice={setAuthorityChoice}
                onReinvoiceEmail={onReinvoiceEmail}
                emptyNote={privateJob
                  ? 'Enter the invoice total and it is set against the purchase order that authorises this repair.'
                  : "Enter the invoice total and it is set against the insurer's share of the authorised amount."}
              />
            )}

            {excessOnly && (
              <div className="rounded-lg border border-warning/40 bg-warning-bg/60 p-3 space-y-2 text-xs">
                <p className="font-semibold text-warning-fg">The only difference is the {fmtGBP(expectation.excess)} excess — this invoice takes no excess off.</p>
                <p className="text-foreground">If there's no excess on this job (waived, or the policy doesn't have one), the claim's excess is what's wrong: set it to nil and the invoice matches. If there should be an excess, the invoice is wrong — ask the repairer for a corrected one.</p>
                <Button type="button" size="sm" variant="outline" onClick={() => setNoExcess(true)}>No excess on this job — set it to £0</Button>
              </div>
            )}
            {noExcess && (
              <p className="rounded-lg border border-border bg-muted/40 p-2.5 text-xs">
                Checked with no excess. The claim's policy excess will be set to £0 when you save. <button type="button" className="text-info-fg hover:underline" onClick={() => setNoExcess(false)}>Undo</button>
              </p>
            )}
            {overAuthority && !excessOnly && (
              <div className="rounded-lg border border-border p-3 space-y-2 text-xs">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input type="checkbox" checked={overrideOver} onChange={(e) => setOverrideOver(e.target.checked)} className="mt-0.5 rounded border-border" />
                  <span><span className="font-semibold">The invoice is right — accept it anyway.</span> Only where you've checked it against the authority yourself. The reason is kept in the claim's history.</span>
                </label>
                {overrideOver && (
                  <textarea
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    rows={2}
                    placeholder="Why it's right, e.g. insurer agreed the extra by phone"
                    className="w-full rounded-md border border-input bg-background px-2.5 py-2 text-sm"
                  />
                )}
              </div>
            )}

            {item?.key === FINAL_INVOICE_KEY && !privateJob && (
              <AddressedToClientField
                checked={addressedToClient}
                note={addressedNote}
                onToggle={setAddressedToClient}
                onNote={setAddressedNote}
              />
            )}

            <InvoiceReviewChecks
              arithmetic={arithmetic}
              workings={vatExcessResult?.workings || ''}
              matchIssues={matchIssues}
              duplicate={duplicate}
              mismatch={mismatch}
              nameVariations={nameVariations}
              remembered={remembered}
              onAcceptVariation={repairerLinked ? acceptVariation : null}
              requiredMissing={missingRequired}
              unreviewed={unreviewedLabels}
              accepted={acceptedMismatch}
              reason={reason}
              acked={acked}
              onAck={(id, value) => setAcked((prev) => ({ ...prev, [id]: value }))}
              onReason={setReason}
              onAcceptMismatch={() => setAcceptedMismatch(true)}
              onReject={onClose}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-t border-border flex-shrink-0">
          <Button variant="outline" onClick={onClose} disabled={saving} className="gap-1.5">
            <X className="w-3.5 h-3.5" /> Reject the upload
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={!canConfirm || saving}
            className="gap-1.5 bg-purple-600 hover:bg-purple-700 text-white"
          >
            <Check className="w-3.5 h-3.5" /> {saving ? 'Saving…' : 'Save the invoice to the claim'}
          </Button>
        </div>
    </TopLevelReviewWindow>
  );
}