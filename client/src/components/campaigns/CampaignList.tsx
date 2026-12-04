import { FolderOpen } from 'lucide-react';
import { Skeleton } from '@/components/ui/dialog';
import type { Campaign } from '@/types';
import { CampaignCard } from './CampaignCard';
import { CreateCampaignButton } from './CreateCampaignButton';

export function CampaignList({
  campaigns,
  isLoading,
  isError,
  errorMessage,
}: {
  campaigns: Campaign[];
  isLoading: boolean;
  isError: boolean;
  errorMessage?: string;
}) {
  if (isLoading) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-48 w-full" />
        ))}
      </div>
    );
  }

  if (isError) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-red-200 bg-red-50 p-6 text-center text-sm text-red-700"
      >
        Failed to load campaigns: {errorMessage ?? 'Unknown error'}
      </div>
    );
  }

  if (campaigns.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center">
        <FolderOpen className="h-10 w-10 text-slate-400" aria-hidden="true" />
        <h3 className="mt-3 text-base font-semibold text-slate-900">No campaigns found</h3>
        <p className="mt-1 max-w-sm text-sm text-slate-500">
          Create your first outbound lead qualification campaign by uploading a CSV list and ICP PDF.
        </p>
        <div className="mt-5">
          <CreateCampaignButton />
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {campaigns.map((campaign) => (
        <CampaignCard key={campaign.id} campaign={campaign} />
      ))}
    </div>
  );
}
