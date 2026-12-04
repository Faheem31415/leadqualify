import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { CampaignList } from '@/components/campaigns/CampaignList';
import { CreateCampaignButton } from '@/components/campaigns/CreateCampaignButton';
import { CursorPagination } from '@/components/campaigns/CursorPagination';
import { SearchCampaigns } from '@/components/campaigns/SearchCampaigns';
import { useDebounce } from '@/hooks/useDebounce';
import { campaignApi } from '@/services/api';

export function CampaignDashboardPage() {
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [cursorStack, setCursorStack] = useState<(string | undefined)[]>([undefined]);

  const currentCursor = cursorStack[cursorStack.length - 1];

  const query = useQuery({
    queryKey: ['campaigns', currentCursor, debouncedSearch, statusFilter],
    queryFn: () =>
      campaignApi.list({
        cursor: currentCursor,
        limit: 12,
        search: debouncedSearch || undefined,
        status: statusFilter,
      }),
  });

  const campaigns = query.data?.data ?? [];
  const nextCursor = query.data?.meta.nextCursor ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Qualification Campaigns
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Monitor outbound lead lists, ICP prompt tuning, and qualification throughput.
          </p>
        </div>
        <CreateCampaignButton />
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <SearchCampaigns
          value={search}
          onChange={(v) => {
            setSearch(v);
            setCursorStack([undefined]);
          }}
        />
        <select
          aria-label="Filter campaigns by status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setCursorStack([undefined]);
          }}
          className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
        >
          <option value="ALL">All statuses</option>
          <option value="PREPROCESSING">Preprocessing</option>
          <option value="AWAITING_PROMPT_REVIEW">Review Prompts</option>
          <option value="COMPANY_FIT">Company Fit</option>
          <option value="TITLE_FIT">Title Fit</option>
          <option value="POST_PROCESSING">Data Cleanup</option>
          <option value="COMPLETED">Completed</option>
          <option value="PAUSED">Paused</option>
          <option value="FAILED">Failed</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
      </div>

      <CampaignList
        campaigns={campaigns}
        isLoading={query.isLoading}
        isError={query.isError}
        errorMessage={query.error instanceof Error ? query.error.message : undefined}
      />

      <CursorPagination
        hasPrevious={cursorStack.length > 1}
        hasNext={Boolean(nextCursor)}
        onPrevious={() => setCursorStack((prev) => prev.slice(0, -1))}
        onNext={() => nextCursor && setCursorStack((prev) => [...prev, nextCursor])}
        isFetching={query.isFetching}
      />
    </div>
  );
}
