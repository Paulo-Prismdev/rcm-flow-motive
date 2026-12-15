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

// The value as a short chip: plain values on their own, yes/no and lists with their label.
function chipText(def, value) {
  if (def.type === 'boolean') return `${def.label}: ${value ? 'Yes' : 'No'}`;
  if (def.type === 'select') return def.field === 'claim_type' || def.field === 'courtesy_car_required' ? String(value) : `${def.label}: ${value}`;
  if (def.type === 'date') {
    const [y, m, d] = String(value).slice(0, 10).split('-');
    return d ? `${d}/${m}/${y}` : String(value);
  }
  const text = String(value);
  return def.type === 'textarea' && text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

function FieldInput({ def, claim, onSave, onDone }) {
  const value = claim[def.field];
  const [val, setVal] = useState(value ?? '');
  const ref = useRef(null);
  useEffect(() => { setVal(value ?? ''); }, [value]);
  useEffect(() => { ref.current?.focus(); }, []);
  const box = 'w-full rounded-md border border-primary/50 px-2.5 py-1.5 text-sm bg-card focus:outline-none focus:ring-1 focus:ring-primary/40';

  const commit = (next) => {
    const out = next === '' ? null : next;
    if ((out ?? null) !== (value ?? null)) onSave({ [def.field]: out }, def.label);
    onDone();
  };

  if (def.type === 'boolean') {
    return (
      <div className="flex items-center gap-1.5">
        <span className="text-xs text-muted-foreground mr-1">{def.label}</span>
        {[['Yes', true], ['No', false]].map(([label, v]) => (
          <button key={label} type="button" ref={v === true ? ref : undefined} onClick={() => commit(v)}
            className={`h-8 px-3 rounded-md border text-sm font-medium ${value === v ? 'bg-primary text-primary-foreground border-primary' : 'bg-card hover:bg-muted border-border'}`}>
            {label}
          </button>
        ))}
      </div>
    );
  }
  if (def.type === 'select') {
    return (
      <select ref={ref} value={val ?? ''} onChange={(e) => commit(e.target.value)} onBlur={onDone} className={box} aria-label={def.label}>
        <option value="">{def.label}…</option>
        {def.options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  }
  if (def.type === 'textarea') {
    return <textarea ref={ref} value={val} rows={3} placeholder={def.label} onChange={(e) => setVal(e.target.value)} onBlur={() => commit(val)} className={`${box} resize-y`} />;
  }
  return (
    <input ref={ref} type={def.type === 'date' ? 'date' : def.type === 'time' ? 'time' : 'text'} value={val} placeholder={def.label}
      onChange={(e) => setVal(e.target.value)} onBlur={() => commit(val)}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') onDone(); }} className={box} />
  );
}

// One topic = one row: status, name, then a chip per answer. Missing answers are amber
// chips; click any chip to fill it in or change it, right under the row.
function TopicRow({ topic, claim, onSave, active, setActive }) {
  const missing = missingIn(topic, claim);
  const excessGap = topic.excess && excessMode(claim) === 'amount' && !excessAnswered(claim);
  const excessText = topic.excess && !excessGap ? excessLabel(claim, (n) => `£${Number(n).toLocaleString()}`) : null;
  const activeDef = topic.fields.find((f) => `${topic.key}.${f.field}` === active);
  const excessOpen = active === `${topic.key}.excess`;
  const promptOnly = topic.fields.length === 0 && !topic.excess;

  const chip = (key, text, kind, title) => (
    <button key={key} type="button" onClick={() => setActive(active === key ? null : key)} title={title}
      className={`h-7 px-2 rounded-md text-[13px] whitespace-nowrap border transition-colors ${
        kind === 'missing' ? 'border-warning/60 bg-warning-bg text-warning-fg font-medium'
        : kind === 'extra' ? 'border-dashed border-border text-muted-foreground/70 hover:text-foreground'
        : 'border-border bg-card text-foreground hover:bg-muted'} ${active === key ? 'ring-2 ring-primary/40' : ''}`}>
      {text}
    </button>
  );

  return (
    <div className="py-2 border-b border-border last:border-b-0">
      <div className="flex items-start gap-2">
        <div className="w-28 shrink-0 flex items-center gap-1.5 pt-1">
          {promptOnly ? <PhoneCall className="w-3.5 h-3.5 text-muted-foreground" />
            : missing.length ? <AlertTriangle className="w-3.5 h-3.5 text-warning-fg" />
            : <Check className="w-3.5 h-3.5 text-success-fg" />}
          <span className="text-[13px] font-semibold text-foreground">{topic.title}</span>
        </div>
        <div className="flex-1 min-w-0 flex flex-wrap gap-1">
          {topic.fields.filter((f) => !isBlank(claim[f.field])).map((f) =>
            chip(`${topic.key}.${f.field}`, chipText(f, claim[f.field]), 'known', `${f.label}: ${claim[f.field] === true ? 'Yes' : claim[f.field] === false ? 'No' : claim[f.field]} — click to change`))}
          {excessText && chip(`${topic.key}.excess`, `Excess: ${excessText}`, 'known', 'Excess — click to change')}
          {topic.fields.filter((f) => isBlank(claim[f.field]) && !f.optional).map((f) =>
            chip(`${topic.key}.${f.field}`, `${f.label} ?`, 'missing', `${f.label} — click to fill in`))}
          {excessGap && chip(`${topic.key}.excess`, 'Excess ?', 'missing', 'Excess — click to fill in')}
          {topic.fields.filter((f) => isBlank(claim[f.field]) && f.optional).map((f) =>
            chip(`${topic.key}.${f.field}`, `+ ${f.label}`, 'extra', `${f.label} — if they mention it`))}
          {topic.ask && <span className="h-7 px-1 flex items-center text-[13px] text-muted-foreground">{topic.ask}</span>}
        </div>
      </div>
      {activeDef && (
        <div className="mt-1.5 ml-[7.5rem]">
          <FieldInput key={active} def={activeDef} claim={claim} onSave={onSave} onDone={() => setActive(null)} />
        </div>
      )}
      {excessOpen && (
        <div className="mt-1.5 ml-[7.5rem]">
          <ExcessRow claim={claim} onFieldChange={(patch) => onSave(patch, 'Excess')} />
        </div>
      )}
    </div>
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
