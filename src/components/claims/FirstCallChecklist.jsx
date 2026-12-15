import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Check, AlertTriangle, PhoneCall, Loader2 } from 'lucide-react';
import { formatUKRegistration } from '../shared/formatRegistration';
import { COURTESY_CAR_OPTIONS } from '../shared/courtesyCarOptions';
import { CLAIM_TYPES } from '@/components/shared/claimTypes';
import { excessAnswered, excessMode, excessLabel } from '../shared/excessState';
import { deriveInstructionType, ExcessRow } from './InstructionPreCheck';
import WhiteLabelBanner from './WhiteLabelBanner';

/**
 * First call: a one-glance prompt for the handler's first call to the client, not a
 * form to complete. One row per topic in call order: what the claim holds as chips
 * to read back, missing answers as amber chips; click a chip to fill in or change it
 * under its row. Nothing to tick. "Log call" is optional: it records the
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
    if (instructionType === 'private') return { ask: 'Paying privately: they pay the repairer direct', fields: [] };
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
      key: 'contact', title: 'Contact',
      fields: [
        { field: 'driver_contact_name', label: 'Speak to', optional: true },
        { field: 'driver_contact_phone', label: 'Their phone', optional: true },
        { field: 'driver_contact_email', label: 'Their email', optional: true },
        { field: 'client_name', label: 'Client' },
        { field: 'client_phone', label: 'Client phone' },
        { field: 'client_email', label: 'Client email' },
        { field: 'client_address_line_1', label: 'Address' },
        { field: 'client_town', label: 'Town', optional: true },
        { field: 'client_postcode', label: 'Postcode' },
        { field: 'client_vat_status', label: 'VAT', type: 'select', options: VAT_STATUSES },
        { field: 'driver_same_as_client', label: 'Client driving', type: 'boolean' },
        ...(claim.driver_same_as_client === false ? [
          { field: 'driver_name', label: 'Driver' }, { field: 'driver_phone', label: 'Driver phone', optional: true },
        ] : []),
      ],
    },
    {
      key: 'accident', title: 'Accident', ask: 'anyone hurt? any dashcam or witnesses?',
      fields: [
        { field: 'loss_date', label: 'Date', type: 'date' },
        { field: 'loss_time', label: 'Time', type: 'time', optional: true },
        { field: 'incident_location', label: 'Where' },
        { field: 'circumstances', label: 'What happened', type: 'textarea' },
        { field: 'claim_type', label: 'Fault / type', type: 'select', options: CLAIM_TYPES },
        { field: 'indemnity_cctv_dashcam', label: 'Dashcam / witnesses', optional: true },
      ],
    },
    {
      key: 'tp', title: 'Other vehicle',
      fields: [
        { field: 'tp_name', label: 'Name', optional: !nonFault },
        { field: 'tp_phone', label: 'Phone', optional: true },
        { field: 'tp_reg', label: 'Reg', optional: !nonFault },
        { field: 'tp_make_model', label: 'Make / model', optional: true },
        { field: 'tp_insurer', label: 'Their insurer', optional: true },
      ],
    },
    {
      key: 'vehicle', title: 'Their vehicle', ask: 'send us photos of the damage',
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
      ...insurance,
    },
    {
      key: 'courtesy', title: 'Courtesy car',
      fields: [{ field: 'courtesy_car_required', label: 'Courtesy car', type: 'select', options: COURTESY_CAR_OPTIONS }],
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
    return d ? `${d}/${m}/${y}` : String(value);
  }
  return String(value);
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

// One topic = one card of clear LABEL — ANSWER rows. A missing answer says "Missing"
// in amber; click any answer to fill it in or change it in place.
function TopicCard({ topic, claim, onSave, active, setActive }) {
  const [adding, setAdding] = useState([]);
  const missing = missingIn(topic, claim);
  const excessGap = topic.excess && excessMode(claim) === 'amount' && !excessAnswered(claim);
  const excessText = topic.excess && !excessGap ? excessLabel(claim, (n) => `£${Number(n).toLocaleString()}`) : null;
  const rows = topic.fields.filter((f) => !f.optional || !isBlank(claim[f.field]) || adding.includes(f.field));
  const extras = topic.fields.filter((f) => f.optional && isBlank(claim[f.field]) && !adding.includes(f.field));
  const keyOf = (f) => `${topic.key}.${f.field}`;

  const answer = (f) => {
    const v = claim[f.field];
    if (active === keyOf(f)) return <FieldInput def={f} claim={claim} onSave={onSave} onDone={() => setActive(null)} />;
    const blank = isBlank(v);
    return (
      <button type="button" onClick={() => setActive(keyOf(f))} title="Click to change"
        className={`w-full text-left rounded px-1.5 py-0.5 -mx-1.5 hover:bg-muted ${blank ? '' : 'font-semibold text-foreground'}`}>
        {blank
          ? <span className={`inline-block rounded px-1.5 text-xs font-semibold ${f.optional ? 'text-muted-foreground' : 'bg-warning-bg text-warning-fg'}`}>{f.optional ? 'Add' : 'Missing'}</span>
          : f.type === 'textarea' ? <span className="line-clamp-3 font-medium">{String(v)}</span> : display(f, v)}
      </button>
    );
  };

  return (
    <section className={`rounded-xl border bg-card p-3 ${missing.length ? 'border-warning/50' : 'border-border'}`}>
      <div className="flex items-center gap-2 mb-1">
        <h3 className="text-sm font-bold uppercase tracking-wide text-foreground">{topic.title}</h3>
        <span className="ml-auto">
          {missing.length
            ? <span className="text-xs font-semibold text-warning-fg flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" />{missing.length} missing</span>
            : <span className="text-xs font-semibold text-success-fg flex items-center gap-1"><Check className="w-3.5 h-3.5" />All in</span>}
        </span>
      </div>
      {topic.ask && <p className="text-xs text-muted-foreground mb-1.5">Ask: {topic.ask}</p>}
      <dl className="text-sm">
        {rows.map((f) => (
          <div key={f.field} className="grid grid-cols-[110px_1fr] items-start gap-2 py-1 border-t border-border/60">
            <dt className="text-xs text-muted-foreground pt-1">{f.label}</dt>
            <dd className="min-w-0">{answer(f)}</dd>
          </div>
        ))}
        {topic.excess && (
          <div className="grid grid-cols-[110px_1fr] items-start gap-2 py-1 border-t border-border/60">
            <dt className="text-xs text-muted-foreground pt-1">Excess</dt>
            <dd className="min-w-0">
              <button type="button" onClick={() => setActive(active === `${topic.key}.excess` ? null : `${topic.key}.excess`)}
                className="w-full text-left rounded px-1.5 py-0.5 -mx-1.5 hover:bg-muted font-semibold">
                {excessGap ? <span className="inline-block rounded px-1.5 text-xs bg-warning-bg text-warning-fg">Missing</span> : excessText}
              </button>
            </dd>
          </div>
        )}
      </dl>
      {active === `${topic.key}.excess` && <div className="mt-1"><ExcessRow claim={claim} onFieldChange={(patch) => onSave(patch, 'Excess')} /></div>}
      {extras.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
          {extras.map((f) => (
            <button key={f.field} type="button" onClick={() => { setAdding((a) => [...a, f.field]); setActive(keyOf(f)); }}
              className="text-xs text-muted-foreground hover:text-foreground">+ {f.label}</button>
          ))}
        </div>
      )}
    </section>
  );
}

export default function FirstCallChecklist({ claim, isOpen, onClose, onSave, onCallLogged, currentUser }) {
  const queryClient = useQueryClient();
  const topics = useMemo(() => buildTopics(claim), [claim]);
  const cards = topics.filter((t) => t.fields.length || t.excess);
  // White-label referrer: we call in their name, so the window says so up front.
  const { data: referrer } = useQuery({
    queryKey: ['company', claim.referrer_id],
    queryFn: async () => (await base44.entities.Company.filter({ id: claim.referrer_id }))?.[0] || null,
    enabled: isOpen && !!claim.referrer_id,
    staleTime: 5 * 60 * 1000,
  });
  const onBehalfOf = referrer?.white_label ? (referrer.name || claim.referrer) : null;
  const [changed, setChanged] = useState([]);
  const [active, setActive] = useState(null);
  const [notes, setNotes] = useState('');
  const [logging, setLogging] = useState(false);

  useEffect(() => { if (isOpen) { setChanged([]); setActive(null); } }, [isOpen, claim.id]);

  const saveField = (patch, label) => {
    onSave(patch);
    if (label) setChanged((c) => (c.includes(label) ? c : [...c, label]));
  };

  const missing = topics.flatMap((t) => missingIn(t, claim));
  const privateNote = topics.find((t) => t.key === 'insurance')?.ask;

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
    <Dialog open={isOpen} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-6xl w-[96vw] p-0 gap-0 flex flex-col max-h-[94vh]">
        <div className="px-5 pt-4 pb-3 pr-14 border-b border-border flex flex-wrap items-center gap-x-4 gap-y-1">
          <DialogTitle className="flex items-center gap-2.5">
            <span className="rounded-md bg-primary text-primary-foreground px-2 py-0.5 text-[15px] font-bold tracking-wider tabular-nums">
              {claim.reg ? formatUKRegistration(claim.reg) : claim.job_number || 'Claim'}
            </span>
            <span className="text-lg font-semibold flex items-center gap-1.5"><PhoneCall className="w-4 h-4" />First call</span>
          </DialogTitle>
          <span className="text-sm text-muted-foreground">
            {claim.driver_contact_name
              ? <>Speak to <span className="font-semibold text-foreground">{claim.driver_contact_name}</span>{claim.driver_contact_phone && <> · <a href={`tel:${claim.driver_contact_phone.replace(/\s+/g, '')}`} className="font-semibold text-link">{claim.driver_contact_phone}</a></>} · for {claim.client_name}</>
              : [claim.client_name, claim.client_phone].filter(Boolean).join(' · ')}
            {done && <> · call logged {new Date(done).toLocaleDateString('en-GB')}</>}
          </span>
          <span className={`ml-auto text-sm font-semibold rounded-md px-2.5 py-1 ${missing.length ? 'bg-warning-bg text-warning-fg' : 'bg-success-bg text-success-fg'}`}>
            {missing.length ? `${missing.length} missing` : 'All in — just confirm'}
          </span>
        </div>

        {onBehalfOf && <div className="px-5 pb-3 border-b border-border"><WhiteLabelBanner claim={claim} /></div>}

        <div className="px-5 py-2 text-sm bg-muted/40 border-b border-border">
          <span className="font-semibold">First: </span>check it's the right person (name, reg, postcode)
          {onBehalfOf
            ? <> and say you're calling on behalf of <span className="font-semibold">{onBehalfOf}</span>.</>
            : <> and say who RCM are.</>}
        </div>

        <div className="flex-1 overflow-y-auto p-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3 content-start">
          {cards.map((t) => <TopicCard key={t.key} topic={t} claim={claim} onSave={saveField} active={active} setActive={setActive} />)}
          {privateNote && !cards.some((t) => t.key === 'insurance') && (
            <section className="rounded-xl border border-border bg-card p-3">
              <h3 className="text-sm font-bold uppercase tracking-wide mb-1">Insurance</h3>
              <p className="text-sm">{privateNote}</p>
            </section>
          )}
        </div>

        <div className="px-5 py-2 text-sm bg-muted/40 border-t border-border">
          <span className="font-semibold">Before you finish: </span>best time for the repairer to call · we place the repair and the repairer books it in · we update them at least every 48 hours.
        </div>

        <div className="px-5 py-3 border-t border-border flex items-center gap-2">
          <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Call notes (optional) — injuries, best times to call…"
            className="flex-1 min-w-0 h-9 rounded-md border border-border px-2.5 text-sm bg-card focus:outline-none focus:ring-1 focus:ring-primary/40" />
          <Button onClick={logCall} disabled={logging} className="gap-1.5 shrink-0">
            {logging ? <Loader2 className="w-4 h-4 animate-spin" /> : <PhoneCall className="w-4 h-4" />}
            Log call
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
