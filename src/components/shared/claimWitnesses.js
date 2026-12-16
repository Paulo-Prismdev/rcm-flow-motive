import { useQuery } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';

/**
 * The witnesses added to a claim (WitnessStatement records), for the updates window:
 * the "Witness Communication" update type and its contact list. Same query key as the
 * claim's Witness statements section, so both stay in step. Internal users only.
 */
export function useClaimWitnesses(claimId, enabled = true) {
  const { data = [] } = useQuery({
    queryKey: ['witnessStatements', claimId],
    queryFn: async () => {
      const res = await base44.functions.invoke('witnessStatementManage', { action: 'list', claim_id: claimId });
      return res?.data?.statements || [];
    },
    enabled: enabled && !!claimId,
    staleTime: 60 * 1000,
    retry: false,
  });
  return data;
}
