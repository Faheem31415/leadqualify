import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { CampaignStatusBadge } from '@/components/campaigns/CampaignStatusBadge';
import { CampaignDetailTabs } from '@/components/campaigns/CampaignDetailTabs';
import { QualifiedLeadsTable } from '@/components/leads/QualifiedLeadsTable';
import { Skeleton } from '@/components/ui/dialog';
import { campaignApi } from '@/services/api';

export function QualifiedLeadsPage() {
  const { campaignId } = useParams<{ campaignId: string }>();

  const campaignQuery = useQuery({
    queryKey: ['campaign', campaignId],
    queryFn: () => campaignApi.getById(campaignId!),
    enabled: Boolean(campaignId),
  });

  if (!campaignId) return null;

  return (
    <div className="space-y-5">
      <div>
        <Link
          to={`/campaigns/${campaignId}`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Campaign overview
        </Link>

        {campaignQuery.isLoading ? (
          <Skeleton className="mt-2 h-8 w-64" />
        ) : campaignQuery.data ? (
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {campaignQuery.data.data.name}
            </h1>
            <CampaignStatusBadge status={campaignQuery.data.data.status} />
          </div>
        ) : null}
      </div>

      <CampaignDetailTabs campaignId={campaignId} />
      <QualifiedLeadsTable campaignId={campaignId} />
    </div>
  );
}
