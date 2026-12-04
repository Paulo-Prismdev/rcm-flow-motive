import React, { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Copy, Check, X, Mail } from 'lucide-react';
import { supplierEmails, supplierMailingList } from '@/components/shared/supplierParts';
import useEscapeToClose from '@/hooks/useEscapeToClose';

/**
 * The mailing list built from the suppliers currently filtered in the directory:
 * their email addresses in one string, ready to paste into an email's To field.
 */
export default function MailingListModal({ isOpen, onClose, suppliers = [], filterLabel = '' }) {
  useEscapeToClose(onClose, isOpen);
  const [separator, setSeparator] = useState('; ');
  const [copied, setCopied] = useState(false);

  const emails = useMemo(() => [...new Set(suppliers.flatMap(supplierEmails))], [suppliers]);
  const list = supplierMailingList(suppliers, separator);

  if (!isOpen) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(list);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // The box is selectable, so it can still be copied by hand.
    }
  };

  return (
    <div className="fixed inset-0 z-window fm-scrim flex items-center justify-center p-4" data-overlay-dismiss onClick={onClose}>
      <div
        className="fm-glass-window rounded-2xl text-foreground p-5 w-full max-w-xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <Mail className="w-4 h-4" />
              Mailing list
            </h2>
            <p className="text-sm text-muted-foreground mt-1">
              {emails.length} email{emails.length === 1 ? '' : 's'} from {suppliers.length} supplier{suppliers.length === 1 ? '' : 's'}
              {filterLabel ? ` — ${filterLabel}` : ''}
            </p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close">
            <X className="w-4 h-4" />
          </Button>
        </div>

        <div className="flex items-center gap-2 mb-3">
          <span className="text-sm text-muted-foreground">Separate with</span>
          {['; ', ', '].map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setSeparator(option)}
              className={`h-8 px-3 rounded-lg text-[13px] border transition-colors ${
                separator === option
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-card border-input text-foreground hover:bg-accent'
              }`}
            >
              {option === '; ' ? 'Semicolons' : 'Commas'}
            </button>
          ))}
        </div>

        <textarea
          readOnly
          value={list}
          rows={8}
          aria-label="Supplier email addresses"
          className="w-full rounded-xl border border-input bg-card p-3 text-[13px] font-mono break-all"
        />

        <div className="flex justify-end gap-2 mt-4">
          <Button variant="outline" onClick={onClose}>Close</Button>
          <Button onClick={handleCopy} className="gap-1.5" disabled={!emails.length}>
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            {copied ? 'Copied' : 'Copy list'}
          </Button>
        </div>
      </div>
    </div>
  );
}