import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Check, AlertTriangle, PhoneCall, Loader2, Plus } from 'lucide-react';
import { useIsMobile } from '@/hooks/use-mobile';
import { formatUKRegistration } from '../shared/formatRegistration';
import { COURTESY_CAR_OPTIONS } from '../shared/courtesyCarOptions';
import { CLAIM_TYPES } from '@/components/shared/claimTypes';
import { excessAnswered, excessMode, excessLabel } from '../shared/excessState';
import { deriveInstructionType, ExcessRow } from './InstructionPreCheck';

/**
 * First call: a prompt for the handler's first call to the client, not a form to
 * complete. About eight short topics in call order. What the claim already holds
 * is shown as one line to read back (click a value to change it); only the gaps
 * show as boxes to fill in. Nothing to tick. "Log call" is optional: it records the
 * call as an outgoing client update (what changed, what's still missing, the notes),
 * which also resets the 48-hour client timer.
 */

const NON_FAULT_TYPES = ['Non-Fault - Own Insurer', '3rd Party Insurer Direct', '3rd Party Paying Privately', 'Credit Repair'];
const VAT_STATUSES = ['VAT Registered', 'Non-VAT', 'Unknown'];
const isBlank = (v) => v === null || v === undefined || v === '';

function buildTopics(claim) {
  const nonFault = NON_FAULT_TYPES.includes(claim.claim_type);
  const instructionType = deriveInstructionType(claim);

  const insurance = (() => {
    if (instructionType === 'credit_repair') return { fields: [{ field: 'credit_repair_company_name', label: 'Credit repair company' }] };
    if (instructionType === 'private') return { note: 'Paying privately: check they understand they pay the repairer direct.', fields: [] };
    if (instructionType === 'third_party') return { fields: [
      { field: 'tp_name', label: 'Third party paying' }, { field: 'tp_address_line_1', label: 'Their address' },
    ] };
    if (instructionType === 'tp_insurer') return { fields: [
      { field: 'tp_insurer', label: 'TP insurer' }, { field: 'tp_claim_ref', label: 'TP claim no.' },
      { field: 'tp_policy_number', label: 'TP policy no.', optional: true },
    ] };
    return { excess: true, fields: [
      { field: 'insurer', label: 'Insurer' }, { field: 'claim_ref', label: 'Claim no.' },
      { field: 'policy_number', label: 'Policy no.', optional: true },
    ] };
  })();

  return [
    {
      key: 'contact', title: 'Contact details',
      prompt: 'Check name, best number, email and address. Are they VAT registered, and were they driving?',
      fields: [
        { field: 'client_name', label: 'Name' },
        { field: 'client_phone', label: 'Phone' },
        { field: 'client_email', label: 'Email' },
        { field: 'client_address_line_1', label: 'Address' },
        { field: 'client_postcode', label: 'Postcode' },
        { field: 'client_vat_status', label: 'VAT', type: 'select', options: VAT_STATUSES },
        { field: 'driver_same_as_client', label: 'Client driving', type: 'boolean' },
        ...(claim.driver_same_as_client === false ? [
          { field: 'driver_name', label: 'Driver' }, { field: 'driver_phone', label: 'Driver phone', optional: true },
        ] : []),
      ],
    },
    {
      key: 'accident', title: 'The accident',
      prompt: 'When and where, what happened in their words, and who was at fault. Anyone hurt? Any dashcam, CCTV or witnesses?',
      fields: [
        { field: 'loss_date', label: 'Date', type: 'date' },
        { field: 'loss_time', label: 'Time', type: 'time', optional: true },
        { field: 'incident_location', label: 'Where' },
        { field: 'circumstances', label: 'What happened', type: 'textarea' },
        { field: 'claim_type', label: 'Fault / claim type', type: 'select', options: CLAIM_TYPES },
        { field: 'indemnity_cctv_dashcam', label: 'Dashcam / CCTV / witnesses', optional: true },
      ],
    },
    {
      key: 'tp', title: 'Other vehicle',
      prompt: nonFault ? "The other driver's details." : 'Was another vehicle involved? If so, their details.',
      fields: [
        { field: 'tp_name', label: 'Name', optional: !nonFault },
        { field: 'tp_phone', label: 'Phone', optional: true },
        { field: 'tp_reg', label: 'Reg', optional: !nonFault },
        { field: 'tp_make_model', label: 'Make / model', optional: true },
        { field: 'tp_insurer', label: 'Their insurer', optional: true },
      ],
    },
    {
      key: 'vehicle', title: 'Their vehicle',
      prompt: 'Where is the damage? Is it safe to drive or does it need recovering, and where is it now? Ask them to send photos.',
      fields: [
        { field: 'reg', label: 'Reg' },
        { field: 'make_model', label: 'Make / model' },
        { field: 'vehicle_damage', label: 'Damage', type: 'textarea' },
        { field: 'unroadworthy', label: 'Unroadworthy', type: 'boolean' },
        { field: 'recovery_required', label: 'Recovery', type: 'boolean' },
        { field: 'vehicle_location', label: 'Location' },
        { field: 'indemnity_pre_existing_damage', label: 'Previous damage', optional: true },
      ],
    },
    {
      key: 'insurance', title: 'Insurance',
      prompt: instructionType === 'standard' || instructionType === 'orkin'
        ? 'Who are they insured with, have they reported it, and what is the excess?'
        : 'Who is paying for the repair?',
      ...insurance,
    },
    {
      key: 'courtesy', title: 'Replacement vehicle',
      prompt: 'Do they need a replacement vehicle while theirs is off the road?',
      fields: [{ field: 'courtesy_car_required', label: 'Replacement vehicle', type: 'select', options: COURTESY_CAR_OPTIONS }],
    },
    {
      key: 'next', title: 'Next steps',
      prompt: "Best times for the repairer to call them. Explain we'll place the repair, the repairer will book it in, and we'll update them at least every 48 hours.",
      fields: [],
    },
  ];
}

const missingIn = (topic, claim) => [
  ...topic.fields.filter((f) => !f.optional && isBlank(claim[f.field])).map((f) => f.label),
  ...(topic.excess && excessMode(claim) === 'amount' && !excessAnswered(claim) ? ['Excess'] : []),
];

function display(def, value) {
  if (def.type === 'boolean') return value ? 'Yes' : 'No';
  if (def.type === 'date') {
    const [y, m, d] = String(value).slice(0, 10).split('-');
    return d ? `${d}/${m}/${y}` : value;
  }
  return String(value);
}

function FieldInput({ def, claim, onSave, autoFocus, onDone }) {
  const value = claim[def.field];
  const [val, setVal] = useState(value ?? '');
  const ref = useRef(null);
  useEffect(() => { setVal(value ?? ''); }, [value]);
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);
  const box = `w-full rounded-md border px-2.5 py-1.5 text-sm bg-card focus:outline-none focus:ring-1 focus:ring-primary/40 ${isBlank(value) && !def.optional ? 'border-warning/50' : 'border-border'}`;

  const commit = (next) => {
    const out = next === '' ? null : next;
    if ((out ?? null) !== (value ?? null)) onSave({ [def.field]: out }, def.label);
    onDone?.();
  };

  let control;
  if (def.type === 'boolean') {
    control = (
      <div className="flex gap-1">
        {[['Yes', true], ['No', false]].map(([label, v]) => (
          <button key={label} type="button" ref={v === true ? ref : undefined} onClick={() => commit(v)}
            className={`h-8 px-3 rounded-md border text-sm font-medium ${value === v ? 'bg-primary text-primary-foreground border-primary' : 'bg-card hover:bg-muted border-border'}`}>
            {label}
          </button>
        ))}
      </div>
    );
  } else if (def.type === 'select') {
    control = (
      <select ref={ref} value={val ?? ''} onChange={(e) => { setVal(e.target.value); commit(e.target.value); }} onBlur={() => onDone?.()} className={box}>
        <option value="">—</option>
        {def.options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  } else if (def.type === 'textarea') {
    control = <textarea ref={ref} value={val} rows={3} onChange={(e) => setVal(e.target.value)} onBlur={() => commit(val)} className={`${box} resize-y`} />;
  } else {
    control = (
      <input ref={ref} type={def.type === 'date' ? 'date' : def.type === 'time' ? 'time' : 'text'} value={val}
        onChange={(e) => setVal(e.target.value)} onBlur={() => commit(val)}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') onDone?.(); }} className={box} />
    );
  }

  return (
    <label className={`block ${def.type === 'textarea' ? 'sm:col-span-2' : ''}`}>
      <span className="block text-xs text-muted-foreground mb-0.5">{def.label}</span>
      {control}
    </label>
  );
}

function Topic({ topic, claim, onSave }) {
  const [editing, setEditing] = useState(null); // field being changed from the read-back line
  const [adding, setAdding] = useState([]);     // optional fields opened to fill in
  const known = topic.fields.filter((f) => !isBlank(claim[f.field]) && f.field !== editing);
  const gaps = topic.fields.filter((f) => isBlank(claim[f.field]) && !f.optional);
  const extras = topic.fields.filter((f) => isBlank(claim[f.field]) && f.optional && !adding.includes(f.field));
  const opened = topic.fields.filter((f) => isBlank(claim[f.field]) && f.optional && adding.includes(f.field));
  const editDef = topic.fields.find((f) => f.field === editing);
  const excessGap = topic.excess && excessMode(claim) === 'amount' && !excessAnswered(claim);
  const excessText = topic.excess && !excessGap ? excessLabel(claim, (n) => `£${Number(n).toLocaleString()}`) : null;
  const hasGaps = gaps.length > 0 || excessGap;

  return (
    <section className={`rounded-lg border p-3 ${hasGaps ? 'border-warning/40' : 'border-border'}`}>
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold text-foreground">{topic.title}</h3>
        {hasGaps
          ? <span className="text-xs text-warning-fg flex items-center gap-1"><AlertTriangle className="w-3 h-3" />{gaps.length + (excessGap ? 1 : 0)} to get</span>
          : topic.fields.length > 0 && <span className="text-xs text-success-fg flex items-center gap-1"><Check className="w-3 h-3" />All in</span>}
      </div>
      <p className="mt-0.5 text-[13px] text-muted-foreground leading-snug">{topic.prompt}</p>
      {topic.note && <p className="mt-1 text-[13px] text-foreground">{topic.note}</p>}

      {(known.length > 0 || excessText) && (
        <div className="mt-2 text-sm leading-relaxed">
          <span className="text-xs font-medium text-muted-foreground mr-1">Confirm:</span>
          {known.map((f, i) => (
            <React.Fragment key={f.field}>
              {i > 0 && <span className="text-muted-foreground/50"> · </span>}
              <button type="button" onClick={() => setEditing(f.field)} title={`${f.label} — click to change`}
                className="text-left hover:underline decoration-dotted underline-offset-2">
                <span className="text-muted-foreground">{f.label}: </span>
                {f.type === 'textarea' && String(claim[f.field]).length > 120 ? `${String(claim[f.field]).slice(0, 120)}…` : display(f, claim[f.field])}
              </button>
            </React.Fragment>
          ))}
          {excessText && <>{known.length > 0 && <span className="text-muted-foreground/50"> · </span>}<span className="text-muted-foreground">Excess: </span>{excessText}</>}
        </div>
      )}

      {editDef && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <FieldInput def={editDef} claim={claim} onSave={onSave} autoFocus onDone={() => setEditing(null)} />
        </div>
      )}

      {(gaps.length > 0 || opened.length > 0) && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {[...gaps, ...opened].map((f) => <FieldInput key={f.field} def={f} claim={claim} onSave={onSave} />)}
        </div>
      )}

      {excessGap && <div className="mt-2"><ExcessRow claim={claim} onFieldChange={(patch) => onSave(patch, 'Excess')} /></div>}

      {extras.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {extras.map((f) => (
            <button key={f.field} type="button" onClick={() => setAdding((a) => [...a, f.field])}
              className="h-7 px-2 rounded-md border border-dashed border-border text-xs text-muted-foreground hover:text-foreground hover:bg-muted flex items-center gap-1">
              <Plus className="w-3 h-3" />{f.label}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

export default function FirstCallChecklist({ claim, isOpen, onClose, onSave, onCallLogged, currentUser }) {
  const isPhone = useIsMobile();
  const queryClient = useQueryClient();
  const topics = useMemo(() => buildTopics(claim), [claim]);
  const [changed, setChanged] = useState([]);
  const [notes, setNotes] = useState('');
  const [logging, setLogging] = useState(false);

  useEffect(() => { if (isOpen) setChanged([]); }, [isOpen, claim.id]);

  const saveField = (patch, label) => {
    onSave(patch);
    if (label) setChanged((c) => (c.includes(label) ? c : [...c, label]));
  };

  const missing = topics.flatMap((t) => missingIn(t, claim));

  const logCall = async () => {
    setLogging(true);
    try {
      const who = currentUser?.full_name || currentUser?.email || 'Handler';
      const lines = [`First call with the client by ${who}.`];
      if (changed.length) lines.push(`Updated on the call: ${changed.join(', ')}.`);
      if (missing.length) lines.push(`Still to get: ${missing.join(', ')}.`);
      if (notes.trim()) lines.push(`Notes: ${notes.trim()}`);
      await base44.entities.ClaimUpdate.create({
        claim_id: claim.id,
        update_type: 'Client Communication',
        direction: 'Outgoing',
        description: lines.join('\n'),
        ...(currentUser?.company_id && { company_id: currentUser.company_id }),
      });
      onSave({ first_call_check: { completed_at: new Date().toISOString(), completed_by: currentUser?.email || null } }, { quiet: true });
      onCallLogged?.();
      queryClient.invalidateQueries({ queryKey: ['claimUpdates', claim.id] });
      setNotes('');
      onClose();
    } finally {
      setLogging(false);
    }
  };

  const done = claim.first_call_check?.completed_at;

  return (
    <Sheet open={isOpen} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side={isPhone ? 'bottom' : 'right'}
        className={`p-0 flex flex-col gap-0 bg-background ${isPhone ? 'h-[90dvh] rounded-t-2xl' : 'w-full sm:max-w-xl'}`}>
        <SheetHeader className="px-4 pt-3 pb-3 flex-shrink-0 text-left space-y-1 pr-14 border-b border-border">
          <SheetTitle className="flex items-center gap-2.5 flex-wrap">
            <span className="rounded-md bg-primary text-primary-foreground px-2 py-0.5 text-[15px] font-bold tracking-wider tabular-nums">
              {claim.reg ? formatUKRegistration(claim.reg) : claim.job_number || 'Claim'}
            </span>
            <span className="text-lg font-semibold flex items-center gap-1.5"><PhoneCall className="w-4 h-4" />First call</span>
          </SheetTitle>
          <p className="text-[13px] text-muted-foreground">
            {[claim.client_name, claim.client_phone].filter(Boolean).join(' · ')}
            {done && <> · call logged {new Date(done).toLocaleDateString('en-GB')}</>}
          </p>
          <p className={`text-[13px] ${missing.length ? 'text-warning-fg' : 'text-success-fg'}`}>
            {missing.length ? `Still to get: ${missing.join(', ')}` : 'Everything needed to place the repair is in.'}
          </p>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5">
          <p className="text-[13px] text-muted-foreground">Start by checking it's the right person (name, reg, postcode) and saying who RCM are.</p>
          {topics.map((t) => <Topic key={t.key} topic={t} claim={claim} onSave={saveField} />)}
          <section>
            <label className="block text-sm font-semibold text-foreground mb-1">Notes</label>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3}
              placeholder="Injuries, best times to call, anything else they told you…"
              className="w-full rounded-md border border-border px-2.5 py-1.5 text-sm bg-card focus:outline-none focus:ring-1 focus:ring-primary/40 resize-y" />
          </section>
        </div>

        <div className="flex-shrink-0 border-t border-border px-4 py-3 flex items-center gap-3">
          <p className="flex-1 text-xs text-muted-foreground">Answers save as you go.</p>
          <Button onClick={logCall} disabled={logging} className="gap-1.5">
            {logging ? <Loader2 className="w-4 h-4 animate-spin" /> : <PhoneCall className="w-4 h-4" />}
            Log call
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
