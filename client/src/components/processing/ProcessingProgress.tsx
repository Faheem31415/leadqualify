import { cn } from '@/lib/utils';
import type { CampaignStatus } from '@/types';

export function ProcessingProgress({
  percentage,
  status,
}: {
  percentage: number;
  status: CampaignStatus;
}) {
  const barColor =
    status === 'COMPLETED'
      ? 'bg-emerald-600'
      : status === 'FAILED' || status === 'CANCELLED'
        ? 'bg-red-600'
        : status === 'PAUSED'
          ? 'bg-slate-500'
          : 'bg-blue-600';

  return (
    <div>
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium text-slate-700">Overall Pipeline Progress</span>
        <span className="font-semibold text-slate-900">{percentage}%</span>
      </div>
      <div
        role="progressbar"
        aria-valuenow={percentage}
        aria-valuemin={0}
        aria-valuemax={100}
        className="mt-2 h-3 w-full overflow-hidden rounded-full bg-slate-200"
      >
        <div
          className={cn('h-full rounded-full transition-all duration-300', barColor)}
          style={{ width: `${Math.min(100, Math.max(0, percentage))}%` }}
        />
      </div>
    </div>
  );
}
