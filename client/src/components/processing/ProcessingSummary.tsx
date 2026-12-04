import type { Campaign } from '@/types';
import { StageMetricCard } from './StageMetricCard';

export function ProcessingSummary({ campaign }: { campaign: Campaign }) {
  return (
    <section aria-label="Campaign qualification metrics">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-500">
        Funnel Metrics
      </h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <StageMetricCard label="Total imported leads" value={campaign.totalImported} tone="blue" />
        <StageMetricCard
          label="Dropped: blank email"
          value={campaign.blankEmailCount}
          tone={campaign.blankEmailCount > 0 ? 'red' : 'neutral'}
        />
        <StageMetricCard
          label="Dropped: malformed email"
          value={campaign.malformedEmailCount}
          tone={campaign.malformedEmailCount > 0 ? 'red' : 'neutral'}
        />
        <StageMetricCard
          label="Dropped: duplicate email"
          value={campaign.duplicateEmailCount}
          tone={campaign.duplicateEmailCount > 0 ? 'red' : 'neutral'}
        />
        <StageMetricCard
          label="Remaining after preprocessing"
          value={campaign.remainingAfterPreprocessing}
          tone="blue"
        />
        <StageMetricCard label="Company fit count" value={campaign.companyFitCount} tone="green" />
        <StageMetricCard label="Company no-fit count" value={campaign.companyNoFitCount} tone="amber" />
        <StageMetricCard label="Title fit count" value={campaign.titleFitCount} tone="green" />
        <StageMetricCard label="Title no-fit count" value={campaign.titleNoFitCount} tone="amber" />
        <StageMetricCard
          label="Dropped: personal email"
          value={campaign.personalEmailDropCount}
          tone={campaign.personalEmailDropCount > 0 ? 'red' : 'neutral'}
        />
        <StageMetricCard
          label="Dropped: domain mismatch"
          value={campaign.domainMismatchDropCount}
          tone={campaign.domainMismatchDropCount > 0 ? 'red' : 'neutral'}
        />
        <StageMetricCard
          label="Final qualified leads"
          value={campaign.finalQualifiedCount}
          tone="green"
        />
      </div>
    </section>
  );
}
