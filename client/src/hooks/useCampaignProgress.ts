import { useQuery } from '@tanstack/react-query';
import { campaignApi } from '@/services/api';
import type { CampaignStatus } from '@/types';

const TERMINAL_OR_PAUSED: CampaignStatus[] = ['COMPLETED', 'FAILED', 'PAUSED', 'CANCELLED'];

export function useCampaignProgress(campaignId?: string) {
  return useQuery({
    queryKey: ['campaign-progress', campaignId],
    queryFn: () => campaignApi.getProgress(campaignId!),
    enabled: Boolean(campaignId),
    refetchInterval: (query) => {
      const status = query.state.data?.data.campaign.status;
      if (!status) return 3500;
      if (TERMINAL_OR_PAUSED.includes(status) || status === 'AWAITING_PROMPT_REVIEW' || status === 'DRAFT') {
        return false;
      }
      return 3500;
    },
  });
}
