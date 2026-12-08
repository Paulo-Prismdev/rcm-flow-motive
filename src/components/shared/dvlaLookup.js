import { lookupVehicleData } from '@/functions/lookupVehicleData';

// Looks a registration up on the DVLA. Always resolves, never throws:
//   { ok: true, result }            the vehicle's details
//   { ok: false, message }          a short reason to show the user
// The function answers a failure with an error status, which the client raises as
// an exception; its own message (first line only) is what is worth showing.
export async function lookupReg(reg) {
  const clean = String(reg || '').replace(/\s+/g, '').toUpperCase();
  if (clean.length < 2) return { ok: false, message: 'Enter a registration first' };
  try {
    const response = await lookupVehicleData({ registrationNumber: clean });
    const result = response?.data || response;
    if (!result || result.success === false || result.error) {
      return { ok: false, message: firstLine(result?.message || result?.error) || 'No vehicle found for that registration' };
    }
    return { ok: true, result };
  } catch (error) {
    const body = error?.response?.data;
    return { ok: false, message: firstLine(body?.message || body?.error || error?.message) || 'The DVLA lookup failed' };
  }
}

const firstLine = (text) => String(text || '').split('\n').map((s) => s.trim()).find(Boolean) || '';

/** The claim fields for the client's vehicle, from a DVLA result. */
export const vehicleFieldsFromDvla = (r) => ({
  vehicle_make: r.make || '',
  vehicle_model: r.model || '',
  make_model: r.make_model || [r.make, r.model].filter(Boolean).join(' '),
  vehicle_colour: r.colour || '',
  vehicle_fuel_type: r.fuel_type || '',
  vehicle_year_of_manufacture: r.year_of_manufacture || null,
  vehicle_engine_capacity: r.engine_capacity || null,
  vehicle_co2_emissions: r.co2_emissions || null,
  vehicle_euro_status: r.euro_status || '',
  vehicle_mot_status: r.mot_status || '',
  vehicle_mot_expiry_date: r.mot_expiry_date || null,
  vehicle_tax_status: r.tax_status || '',
  vehicle_tax_due_date: r.tax_due_date || null,
  vehicle_date_of_last_v5c_issued: r.date_of_last_v5c_issued || null,
  vehicle_wheelplan: r.wheelplan || '',
  vehicle_revenue_weight: r.revenue_weight || null,
});

/** One line describing the vehicle found, e.g. "FORD FIESTA (2019) – RED PETROL". */
export const describeDvla = (r) => [
  [r.make, r.model].filter(Boolean).join(' '),
  r.year_of_manufacture ? `(${r.year_of_manufacture})` : '',
  [r.colour, r.fuel_type].filter(Boolean).join(' '),
].filter(Boolean).join(' – ');
