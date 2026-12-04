import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, Trash2, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDateTime, formatNumber } from '@/lib/utils';
import { campaignApi } from '@/services/api';
import type { Campaign } from '@/types';
import { CampaignStatusBadge } from './CampaignStatusBadge';

const DELETABLE_STATUSES = new Set(['CANCELLED', 'FAILED', 'UPLOADING', 'DRAFT']);

export function CampaignCard({ campaign }: { campaign: Campaign }) {
  const queryClient = useQueryClient();
  const deleteMutation = useMutation({
    mutationFn: () => campaignApi.delete(campaign.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['campaigns'] });
    },
  });

  const qualificationRate =
    campaign.totalImported > 0
      ? Math.round((campaign.finalQualifiedCount / campaign.totalImported) * 100)
      : 0;

  return (
    <Card className="transition-shadow hover:shadow-md">
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div className="min-w-0">
          <CardTitle className="truncate text-base">{campaign.name}</CardTitle>
          <p className="mt-1 text-xs text-slate-500">Created {formatDateTime(campaign.createdAt)}</p>
        </div>
        <CampaignStatusBadge status={campaign.status} />
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-3 gap-3 rounded-lg bg-slate-50 p-3 text-center">
          <div>
            <p className="text-xs text-slate-500">Imported</p>
            <p className="mt-0.5 flex items-center justify-center gap-1 text-sm font-semibold text-slate-900">
              <Users className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              {formatNumber(campaign.totalImported)}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Qualified</p>
            <p className="mt-0.5 flex items-center justify-center gap-1 text-sm font-semibold text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
              {formatNumber(campaign.finalQualifiedCount)}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Yield</p>
            <p className="mt-0.5 text-sm font-semibold text-slate-900">{qualificationRate}%</p>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between gap-2 text-xs">
          <Link
            to={`/campaigns/${campaign.id}`}
            className="inline-flex items-center gap-1 font-medium text-blue-600 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
          >
            Pipeline & Progress
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
          <div className="flex items-center gap-3">
            {DELETABLE_STATUSES.has(campaign.status) && (
              <button
                type="button"
                disabled={deleteMutation.isPending}
                onClick={() => {
                  if (window.confirm(`Delete campaign "${campaign.name}"?`)) {
                    deleteMutation.mutate();
                  }
                }}
                aria-label={`Delete campaign ${campaign.name}`}
                className="inline-flex items-center gap-1 font-medium text-red-600 hover:text-red-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 rounded"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
              </button>
            )}
            <Link
              to={`/campaigns/${campaign.id}/results`}
              className="font-medium text-slate-600 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
            >
              View Leads
            </Link>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
