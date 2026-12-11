import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { PhoneCall } from 'lucide-react';
import { base44 } from '@/api/base44Client';

/**
 * For a referrer we act for under their name (ticked as a white-label service in
 * its directory entry): a clear reminder at the top of every one of its claims of
 * who we are calling on behalf of — the referrer, their handler, and the client's
 * broker. Internal users only.
 */
export default function WhiteLabelBanner({ claim }) {
  const referrerId = claim?.referrer_id;
  const { data: referrer } = useQuery({
    queryKey: ['company', referrerId],
    queryFn: async () => (await base44.entities.Company.filter({ id: referrerId }))?.[0] || null,
    enabled: !!referrerId,
    staleTime: 5 * 60 * 1000,
  });

  if (!referrer?.white_label) return null;

  const name = referrer.name || claim.referrer || 'the referrer';
  const parts = [
    ['Referrer', name],
    ['Referrer handler', claim.file_handler || 'Not set'],
    ["Client's broker", claim.broker_name || 'Not set'],
  ];

  return (
    <div
      role="note"
      className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl bg-purple-700 text-white px-4 py-2.5 shadow-card ring-2 ring-purple-300 dark:ring-purple-500"
    >
      <span className="inline-flex items-center gap-2 text-sm font-bold uppercase tracking-wide">
        <PhoneCall className="w-4 h-4" aria-hidden="true" />
        White label · calling on behalf of {name}
      </span>
      {parts.map(([label, value]) => (
        <span key={label} className="text-sm">
          <span className="text-purple-200">{label}: </span>
          <span className={value === 'Not set' ? 'font-semibold px-1.5 py-0.5 rounded bg-red-500 text-white' : 'font-semibold'}>{value}</span>
        </span>
      ))}
    </div>
  );
}
