import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { readReviewConfig } from '@/components/shared/reviewTracking';

/** The Trustpilot and Google review links (and logos, once saved) from Settings. */
export default function useReviewConfig() {
  const { data: configs = [], isLoading } = useQuery({
    queryKey: ['AppConfig'],
    queryFn: () => base44.entities.AppConfig.list(),
  });
  const config = useMemo(() => readReviewConfig(configs), [configs]);
  return { config, configs, isLoading };
}
