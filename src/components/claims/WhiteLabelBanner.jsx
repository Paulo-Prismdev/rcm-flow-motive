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
    <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-purple-300 bg-purple-50 dark:bg-purple-900/30 dark:border-purple-700 px-3 py-2 text-xs">
      <span className="inline-flex items-center gap-1.5 font-semibold text-purple-800 dark:text-purple-200">
        <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
        White label · calling on behalf of {name}
      </span>
      {parts.map(([label, value]) => (
        <span key={label} className="text-purple-900 dark:text-purple-100">
          <span className="text-purple-700/80 dark:text-purple-300/80">{label}: </span>
          <span className={value === 'Not set' ? 'font-medium text-danger-fg' : 'font-medium'}>{value}</span>
        </span>
      ))}
    </div>
  );
}
