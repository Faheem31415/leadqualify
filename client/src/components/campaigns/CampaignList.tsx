import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, FolderOpen, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Skeleton } from '@/components/ui/dialog';
import { formatDateTime, formatNumber } from '@/lib/utils';
import { campaignApi } from '@/services/api';
import type { Campaign } from '@/types';
import { CampaignStatusBadge } from './CampaignStatusBadge';
import { CreateCampaignButton } from './CreateCampaignButton';

const DELETABLE_STATUSES = new Set(['CANCELLED', 'FAILED', 'UPLOADING', 'DRAFT']);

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
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="space-y-3 p-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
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
          Create your first lead qualification campaign by uploading a CSV list and ICP PDF.
        </p>
        <div className="mt-5">
          <CreateCampaignButton label="Create Campaign" />
        </div>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-left">
          <thead className="bg-slate-50">
            <tr>
              <th className="px-4 py-3 text-xs font-semibold text-slate-500">Campaign Name</th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-500">Leads</th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-500">Status</th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-500">Created</th>
              <th className="px-4 py-3 text-right text-xs font-semibold text-slate-500">
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {campaigns.map((campaign) => (
              <CampaignRow key={campaign.id} campaign={campaign} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CampaignRow({ campaign }: { campaign: Campaign }) {
  const queryClient = useQueryClient();
  const deleteMutation = useMutation({
    mutationFn: () => campaignApi.delete(campaign.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['campaigns'] });
    },
  });

  return (
    <tr className="transition-colors hover:bg-slate-50/70">
      <td className="max-w-[360px] px-4 py-3.5">
        <Link
          to={`/campaigns/${campaign.id}`}
          className="block truncate text-sm font-medium text-slate-900 hover:text-blue-700"
        >
          {campaign.name}
        </Link>
      </td>
      <td className="px-4 py-3.5 text-sm tabular-nums text-slate-700">
        {formatNumber(campaign.totalImported)}
      </td>
      <td className="px-4 py-3.5">
        <CampaignStatusBadge status={campaign.status} />
      </td>
      <td className="px-4 py-3.5 text-sm text-slate-500">{formatDateTime(campaign.createdAt)}</td>
      <td className="px-4 py-3.5">
        <div className="flex items-center justify-end gap-3">
          <Link
            to={`/campaigns/${campaign.id}/results`}
            className="text-xs font-medium text-slate-600 hover:text-blue-700"
          >
            Leads
          </Link>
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
              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
          <Link
            to={`/campaigns/${campaign.id}`}
            aria-label={`Open ${campaign.name}`}
            className="rounded p-1 text-slate-400 hover:bg-blue-50 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </td>
    </tr>
  );
}
