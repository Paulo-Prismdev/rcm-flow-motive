/**
 * The kinds of part a supplier may specialise in.
 *
 * A supplier's part supply type (OEM, Green, Aftermarket, Reconditioned, Glass) says
 * how the parts are sourced; this says what they actually stock — an aftermarket
 * supplier may only do lighting, another only bumpers. Kept as one list so the
 * supplier form, the directory filter and the mailing list all offer the same values.
 */
export const SUPPLIER_PART_TYPES = [
  'Body panels',
  'Bumpers',
  'Doors & glass',
  'Glass',
  'Lighting',
  'Mirrors',
  'Engines',
  'Gearboxes',
  'Cooling',
  'Suspension & steering',
  'Brakes',
  'Catalysts & DPFs',
  'Electrical',
  'Airbags & safety',
  'Interior & trim',
  'Wheels & tyres',
  'Salvage & shells',
];

/** Every part type any supplier carries, for the directory's filter. */
export function supplierPartTypes(suppliers = []) {
  const used = suppliers.flatMap((s) => s.part_types || []).filter(Boolean);
  return [...new Set(used)].sort();
}

/** The supplier's emails, one per entry, however they were stored. */
export function supplierEmails(supplier) {
  const list = supplier?.emails?.length ? supplier.emails : supplier?.email ? [supplier.email] : [];
  return [...new Set(
    list.flatMap((e) => String(e).split(/[;,]/)).map((e) => e.trim()).filter(Boolean),
  )];
}

/**
 * The mailing list for the suppliers on screen, ready to paste into an email's To
 * field. Semicolons suit Outlook, commas suit Gmail; both are offered.
 */
export function supplierMailingList(suppliers, separator = '; ') {
  // Placeholder addresses left by the directory import (name@example.com) would only
  // bounce, and a no-reply mailbox is never read, so neither reaches the To field.
  // Both are still kept on the supplier record itself.
  const emails = [...new Set(suppliers.flatMap(supplierEmails))]
    .filter((e) => !/@example\.(com|org|net)$/i.test(e))
    .filter((e) => !/^(no-?reply|do-?not-?reply|no-?response)@/i.test(e));
  return emails.join(separator);
}