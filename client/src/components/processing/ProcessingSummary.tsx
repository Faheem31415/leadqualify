import type { Campaign } from '@/types';
import { formatNumber } from '@/lib/utils';
import { StageMetricCard } from './StageMetricCard';

export function ProcessingSummary({ campaign }: { campaign: Campaign }) {
  const breakdown = [
    ['Blank emails (dropped)', campaign.blankEmailCount],
    ['Malformed emails (dropped)', campaign.malformedEmailCount],
    ['Duplicate emails (dropped)', campaign.duplicateEmailCount],
    ['Personal emails (dropped)', campaign.personalEmailDropCount],
    ['Domain mismatch (dropped)', campaign.domainMismatchDropCount],
    ['Company no fit', campaign.companyNoFitCount],
    ['Title no fit', campaign.titleNoFitCount],
  ] as const;

  return (
    <section id="summary" aria-label="Campaign qualification metrics" className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StageMetricCard label="Total imported" value={campaign.totalImported} tone="blue" />
        <StageMetricCard
          label="After cleaning"
          value={campaign.remainingAfterPreprocessing}
          tone="blue"
        />
        <StageMetricCard label="Company fit" value={campaign.companyFitCount} tone="green" />
        <StageMetricCard label="Title fit" value={campaign.titleFitCount} tone="green" />
        <StageMetricCard label="Final qualified" value={campaign.finalQualifiedCount} tone="green" />
      </div>

      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Processing Breakdown</h2>
        </div>
        <dl className="divide-y divide-slate-100 px-4">
          {breakdown.map(([label, value]) => (
            <div key={label} className="flex items-center justify-between gap-4 py-2.5 text-xs">
              <dt className="text-slate-600">{label}</dt>
              <dd className="font-semibold tabular-nums text-slate-900">{formatNumber(value)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
