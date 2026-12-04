import { formatDateTime, formatNumber } from '@/lib/utils';
import type { Campaign } from '@/types';

export function CurrentBatchIndicator({
  campaign,
  processedLeads,
  totalLeadsForStage,
}: {
  campaign: Campaign;
  processedLeads: number;
  totalLeadsForStage: number;
}) {
  return (
    <div className="mt-4 grid gap-3 rounded-lg bg-slate-50 p-3.5 text-sm sm:grid-cols-4">
      <div>
        <p className="text-xs text-slate-500">Current stage</p>
        <p className="mt-0.5 font-semibold text-slate-900">
          {campaign.currentStage ? campaign.currentStage.replace(/_/g, ' ') : 'Initialized'}
        </p>
      </div>
      <div>
        <p className="text-xs text-slate-500">Current batch</p>
        <p className="mt-0.5 font-semibold text-slate-900">
          {campaign.totalBatches > 0
            ? `Batch ${formatNumber(campaign.currentBatch)} of ${formatNumber(campaign.totalBatches)}`
            : campaign.currentBatch > 0
              ? `Batch ${formatNumber(campaign.currentBatch)}`
              : '—'}
        </p>
      </div>
      <div>
        <p className="text-xs text-slate-500">Processed leads</p>
        <p className="mt-0.5 font-semibold text-slate-900">
          {formatNumber(processedLeads)} of {formatNumber(totalLeadsForStage)}
        </p>
      </div>
      <div>
        <p className="text-xs text-slate-500">Last update</p>
        <p className="mt-0.5 font-semibold text-slate-900">{formatDateTime(campaign.updatedAt)}</p>
      </div>
    </div>
  );
}
