import React, { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Check, AlertTriangle, PhoneCall, MessageSquare, Loader2 } from 'lucide-react';
import { useIsMobile } from '@/hooks/use-mobile';
import { formatUKRegistration } from '../shared/formatRegistration';
import { COURTESY_CAR_OPTIONS } from '../shared/courtesyCarOptions';
import { CLAIM_TYPES } from '@/components/shared/claimTypes';
import { excessAnswered, excessMode } from '../shared/excessState';
import { deriveInstructionType, ExcessRow } from './InstructionPreCheck';

/**
 * First-call checklist: the script a handler works through on the first call to
 * the client. Built from what the repairer instruction needs, plus what a good
 * first call should cover. Every item is a question to ask and the field(s) to
 * fill in as they go — filled-in answers still get confirmed, gaps show amber.
 * Ticks are kept on the claim (first_call_check), and "Finish call" logs the call
 * as an outgoing client update, which resets the 48-hour client timer.
 */

const NON_FAULT_TYPES = ['Non-Fault - Own Insurer', '3rd Party Insurer Direct', '3rd Party Paying Privately', 'Credit Repair'];
const VAT_STATUSES = ['VAT Registered', 'Non-VAT', 'Unknown'];

const isBlank = (v) => v === null || v === undefined || v === '';

function buildSections(claim) {
  const nonFault = NON_FAULT_TYPES.includes(claim.claim_type);
  const instructionType = deriveInstructionType(claim);
  const driverOther = claim.driver_same_as_client === false;

  const insurance = (() => {
    if (instructionType === 'credit_repair') return [
      { key: 'cr_company', prompt: 'Which credit repair company is handling it?', fields: [{ field: 'credit_repair_company_name', label: 'Credit repair company' }] },
    ];
    if (instructionType === 'private') return [
      { key: 'private', prompt: 'Paying privately — confirm they understand they pay the repairer direct, and how.', fields: [] },
    ];
    if (instructionType === 'third_party') return [
      { key: 'tp_paying', prompt: 'Who is the third party paying for the repair, and their address?', fields: [
        { field: 'tp_name', label: 'Third party name' }, { field: 'tp_address_line_1', label: 'Third party address' },
      ] },
    ];
    if (instructionType === 'tp_insurer') return [
      { key: 'tp_ins', prompt: "Third party's insurer, their claim number and policy number", fields: [
        { field: 'tp_insurer', label: 'TP insurer' }, { field: 'tp_claim_ref', label: 'TP claim number' },
        { field: 'tp_policy_number', label: 'TP policy number', optional: true },
      ] },
    ];
    return [
      { key: 'insurer', prompt: 'Who are they insured with? Have they reported it, and what is the claim number?', fields: [
        { field: 'insurer', label: 'Insurer' }, { field: 'claim_ref', label: 'Claim number' },
        { field: 'policy_number', label: 'Policy number', optional: true },
      ] },
      { key: 'excess', prompt: 'What is their policy excess?', excess: true, fields: [] },
    ];
  })();

  return [
    {
      title: 'Before you start',
      items: [
        { key: 'id_check', prompt: "Confirm you're speaking to the right person: name, reg and postcode. Explain who RCM are and why you're calling.", fields: [] },
      ],
    },
    {
      title: 'Client and contact',
      items: [
        { key: 'client_name', prompt: 'Full name', fields: [{ field: 'client_name', label: 'Client name' }] },
        { key: 'client_contact', prompt: 'Best phone number and email to reach them', fields: [
          { field: 'client_phone', label: 'Phone' }, { field: 'client_email', label: 'Email' },
        ] },
        { key: 'client_address', prompt: 'Home or business address', fields: [
          { field: 'client_address_line_1', label: 'Address line 1' }, { field: 'client_town', label: 'Town' },
          { field: 'client_postcode', label: 'Postcode' },
        ] },
        { key: 'vat', prompt: 'Are they VAT registered?', fields: [{ field: 'client_vat_status', label: 'VAT status', type: 'select', options: VAT_STATUSES }] },
        { key: 'driver', prompt: 'Were they driving? If not, who was?', fields: [
          { field: 'driver_same_as_client', label: 'Client was driving', type: 'boolean' },
          ...(driverOther ? [{ field: 'driver_name', label: 'Driver name' }, { field: 'driver_phone', label: 'Driver phone', optional: true }] : []),
        ] },
      ],
    },
    {
      title: 'The accident',
      items: [
        { key: 'when', prompt: 'When did it happen?', fields: [
          { field: 'loss_date', label: 'Date', type: 'date' }, { field: 'loss_time', label: 'Time', type: 'time', optional: true },
        ] },
        { key: 'where', prompt: 'Where did it happen?', fields: [{ field: 'incident_location', label: 'Location' }] },
        { key: 'circumstances', prompt: 'What happened, in their own words?', fields: [{ field: 'circumstances', label: 'Circumstances', type: 'textarea' }] },
        { key: 'fault', prompt: 'Who was at fault? This sets the claim type.', fields: [{ field: 'claim_type', label: 'Claim type', type: 'select', options: CLAIM_TYPES }] },
        { key: 'injuries', prompt: 'Was anyone hurt? Note any injuries in the call notes below.', fields: [] },
        { key: 'evidence', prompt: 'Any dashcam footage, CCTV or witnesses?', fields: [{ field: 'indemnity_cctv_dashcam', label: 'Dashcam / CCTV / witnesses', optional: !nonFault }] },
      ],
    },
    {
      title: 'Other vehicle',
      items: [
        { key: 'tp', prompt: nonFault ? 'Details of the other driver' : 'Was another vehicle involved? If so, their details', optional: !nonFault, fields: [
          { field: 'tp_name', label: 'Name' }, { field: 'tp_phone', label: 'Phone', optional: true },
          { field: 'tp_reg', label: 'Reg' }, { field: 'tp_make_model', label: 'Make / model', optional: true },
          { field: 'tp_insurer', label: 'Their insurer', optional: true },
        ] },
      ],
    },
    {
      title: 'Their vehicle',
      items: [
        { key: 'vehicle', prompt: 'Confirm the reg and make / model', fields: [
          { field: 'reg', label: 'Reg' }, { field: 'make_model', label: 'Make / model' },
        ] },
        { key: 'damage', prompt: 'Where is the damage, and how bad?', fields: [{ field: 'vehicle_damage', label: 'Damage', type: 'textarea' }] },
        { key: 'pre_existing', prompt: 'Any damage from before this accident?', fields: [{ field: 'indemnity_pre_existing_damage', label: 'Pre-existing damage', optional: true }] },
        { key: 'driveable', prompt: 'Is it safe to drive, or does it need recovering?', fields: [
          { field: 'unroadworthy', label: 'Unroadworthy', type: 'boolean' },
          { field: 'recovery_required', label: 'Recovery needed', type: 'boolean' },
        ] },
        { key: 'location', prompt: 'Where is the vehicle now?', fields: [{ field: 'vehicle_location', label: 'Vehicle location' }] },
        { key: 'photos', prompt: 'Have they got photos of the damage? Ask them to send them in.', fields: [{ field: 'indemnity_more_photos', label: 'Photos', optional: true }] },
      ],
    },
    { title: 'Insurance', items: insurance },
    {
      title: 'Replacement vehicle',
      items: [
        { key: 'courtesy', prompt: 'Do they need a replacement vehicle while theirs is off the road?', fields: [
          { field: 'courtesy_car_required', label: 'Replacement vehicle', type: 'select', options: COURTESY_CAR_OPTIONS },
        ] },
      ],
    },
    {
      title: 'Next steps',
      items: [
        { key: 'availability', prompt: 'Best times for the repairer to contact them and book it in? Put it in the call notes.', fields: [] },
        { key: 'explain', prompt: "Explain what happens next: we place the repair with an approved repairer, they'll be in touch to book in, and we'll update them at least every 48 hours.", fields: [] },
      ],
    },
  ];
}

// What still needs an answer on an item: its required fields that are empty.
function missingFields(item, claim) {
  if (item.excess) return excessMode(claim) === 'amount' && !excessAnswered(claim) ? ['excess'] : [];
  if (item.optional) return [];
  return item.fields.filter((f) => !f.optional && isBlank(claim[f.field])).map((f) => f.label);
}

function FieldInput({ def, claim, onSave }) {
  const value = claim[def.field];
  const [val, setVal] = useState(value ?? '');
  useEffect(() => { setVal(value ?? ''); }, [value]);
  const empty = isBlank(value) && !def.optional;
  const box = `w-full rounded-md border px-2.5 py-1.5 text-sm bg-card focus:outline-none focus:ring-1 focus:ring-primary/40 ${empty ? 'border-warning/50 bg-warning-bg/40' : 'border-border'}`;

  const commit = (next) => {
    const out = next === '' ? null : next;
    if ((out ?? null) === (value ?? null)) return;
    onSave({ [def.field]: out }, def.label);
  };

  let control;
  if (def.type === 'boolean') {
    control = (
      <div className="flex gap-1">
        {[['Yes', true], ['No', false]].map(([label, v]) => (
          <button key={label} type="button" onClick={() => commit(value === v ? '' : v)}
            className={`h-8 px-3 rounded-md border text-sm font-medium ${value === v ? 'bg-primary text-primary-foreground border-primary' : `bg-card hover:bg-muted ${empty ? 'border-warning/50' : 'border-border'}`}`}>
            {label}
          </button>
        ))}
      </div>
    );
  } else if (def.type === 'select') {
    control = (
      <select value={val ?? ''} onChange={(e) => { setVal(e.target.value); commit(e.target.value); }} className={box}>
        <option value="">—</option>
        {def.options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  } else if (def.type === 'textarea') {
    control = <textarea value={val} rows={3} onChange={(e) => setVal(e.target.value)} onBlur={() => commit(val)} className={`${box} resize-y`} />;
  } else {
    control = (
      <input type={def.type === 'date' ? 'date' : def.type === 'time' ? 'time' : 'text'} value={val}
        onChange={(e) => setVal(e.target.value)} onBlur={() => commit(val)}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} className={box} />
    );
  }

  return (
    <label className={`block ${def.type === 'textarea' ? 'sm:col-span-2' : ''}`}>
      <span className="block text-xs text-muted-foreground mb-0.5">
        {def.label}{def.optional && <span className="text-muted-foreground/60"> (if known)</span>}
      </span>
      {control}
    </label>
  );
}

function ChecklistItem({ item, claim, checked, onToggle, onSave }) {
  const missing = missingFields(item, claim);
  const tone = checked
    ? 'border-success/40 bg-success-bg/30'
    : missing.length ? 'border-warning/40' : 'border-border';
  return (
    <div className={`rounded-lg border p-3 ${tone}`}>
      <div className="flex items-start gap-2">
        <p className="flex-1 text-sm font-medium text-foreground leading-snug">{item.prompt}</p>
        <button type="button" onClick={onToggle}
          className={`shrink-0 h-7 px-2.5 rounded-md border text-xs font-medium flex items-center gap-1 ${checked ? 'bg-success text-white border-success' : 'bg-card hover:bg-muted border-border text-muted-foreground'}`}
          aria-pressed={checked}>
          <Check className="w-3.5 h-3.5" />{checked ? 'Checked' : 'Check'}
        </button>
      </div>
      {missing.length > 0 && (
        <p className="mt-1 text-xs text-warning-fg flex items-center gap-1">
          <AlertTriangle className="w-3 h-3" /> Missing: {missing.join(', ')}
        </p>
      )}
      {item.excess && <div className="mt-2"><ExcessRow claim={claim} onFieldChange={(patch) => onSave(patch, 'Policy excess')} /></div>}
      {item.fields.length > 0 && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {item.fields.map((f) => <FieldInput key={f.field} def={f} claim={claim} onSave={onSave} />)}
        </div>
      )}
    </div>
  );
}

export default function FirstCallChecklist({ claim, isOpen, onClose, onSave, onCallLogged, currentUser }) {
  const isPhone = useIsMobile();
  const queryClient = useQueryClient();
  const sections = useMemo(() => buildSections(claim), [claim]);
  const allItems = sections.flatMap((s) => s.items);
  const [checked, setChecked] = useState(() => new Set(claim.first_call_check?.checked || []));
  const [changed, setChanged] = useState([]);
  const [notes, setNotes] = useState('');
  const [finishing, setFinishing] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setChecked(new Set(claim.first_call_check?.checked || []));
      setChanged([]);
    }
  }, [isOpen, claim.id]);

  const saveField = (patch, label) => {
    onSave(patch);
    if (label) setChanged((c) => (c.includes(label) ? c : [...c, label]));
  };

  const toggle = (key) => {
    const next = new Set(checked);
    next.has(key) ? next.delete(key) : next.add(key);
    setChecked(next);
    onSave({ first_call_check: { ...(claim.first_call_check || {}), checked: [...next] } }, { quiet: true });
  };

  const checkedCount = allItems.filter((i) => checked.has(i.key)).length;
  const missingItems = allItems.filter((i) => missingFields(i, claim).length);
  const unchecked = allItems.filter((i) => !checked.has(i.key));

  const finish = async () => {
    setFinishing(true);
    try {
      const who = currentUser?.full_name || currentUser?.email || 'Handler';
      const lines = [`First call with the client completed by ${who}. ${checkedCount} of ${allItems.length} checklist items checked.`];
      if (changed.length) lines.push(`Updated on the call: ${changed.join(', ')}.`);
      if (missingItems.length) lines.push(`Still missing: ${missingItems.map((i) => missingFields(i, claim).join(', ')).join('; ')}.`);
      if (notes.trim()) lines.push(`Call notes: ${notes.trim()}`);
      await base44.entities.ClaimUpdate.create({
        claim_id: claim.id,
        update_type: 'Client Communication',
        direction: 'Outgoing',
        description: lines.join('\n'),
        ...(currentUser?.company_id && { company_id: currentUser.company_id }),
      });
      onSave({ first_call_check: { checked: [...checked], completed_at: new Date().toISOString(), completed_by: currentUser?.email || null } }, { quiet: true });
      onCallLogged?.();
      queryClient.invalidateQueries({ queryKey: ['claimUpdates', claim.id] });
      setNotes('');
      onClose();
    } finally {
      setFinishing(false);
    }
  };

  const done = claim.first_call_check?.completed_at;

  return (
    <Sheet open={isOpen} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side={isPhone ? 'bottom' : 'right'}
        className={`p-0 flex flex-col gap-0 bg-background ${isPhone ? 'h-[90dvh] rounded-t-2xl' : 'w-full sm:max-w-2xl'}`}>
        <SheetHeader className="px-4 pt-3 pb-3 flex-shrink-0 text-left space-y-1.5 pr-14 border-b border-border">
          <SheetTitle className="flex items-center gap-2.5 flex-wrap">
            <span className="rounded-md bg-primary text-primary-foreground px-2 py-0.5 text-[15px] font-bold tracking-wider tabular-nums">
              {claim.reg ? formatUKRegistration(claim.reg) : claim.job_number || 'Claim'}
            </span>
            <span className="text-lg font-semibold flex items-center gap-1.5"><PhoneCall className="w-4 h-4" />First call</span>
          </SheetTitle>
          <p className="text-[13px] text-muted-foreground">
            {[claim.client_name, claim.client_phone].filter(Boolean).join(' · ')}
            {done && <> · last done {new Date(done).toLocaleDateString('en-GB')}</>}
          </p>
          <div className="flex items-center gap-3">
            <div className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden">
              <div className="h-full bg-success transition-all" style={{ width: `${(checkedCount / allItems.length) * 100}%` }} />
            </div>
            <span className="text-xs text-muted-foreground tabular-nums shrink-0">
              {checkedCount}/{allItems.length} checked{missingItems.length > 0 && <span className="text-warning-fg"> · {missingItems.length} missing</span>}
            </span>
          </div>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-5">
          {sections.map((s) => (
            <section key={s.title}>
              <h3 className="text-xs font-bold uppercase tracking-wide text-primary mb-2">{s.title}</h3>
              <div className="space-y-2">
                {s.items.map((item) => (
                  <ChecklistItem key={item.key} item={item} claim={claim} checked={checked.has(item.key)}
                    onToggle={() => toggle(item.key)} onSave={saveField} />
                ))}
              </div>
            </section>
          ))}

          <section>
            <h3 className="text-xs font-bold uppercase tracking-wide text-primary mb-2 flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5" />Call notes
            </h3>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4}
              placeholder="Injuries, availability, anything else they told you…"
              className="w-full rounded-md border border-border px-2.5 py-1.5 text-sm bg-card focus:outline-none focus:ring-1 focus:ring-primary/40 resize-y" />
          </section>
        </div>

        <div className="flex-shrink-0 border-t border-border px-4 py-3 flex items-center gap-3">
          <p className="flex-1 text-xs text-muted-foreground">
            {unchecked.length
              ? `${unchecked.length} item${unchecked.length === 1 ? '' : 's'} not checked yet. Answers save as you go.`
              : 'Everything checked. Answers save as you go.'}
          </p>
          <Button onClick={finish} disabled={finishing} className="gap-1.5">
            {finishing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            Finish call and log it
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
