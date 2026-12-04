import { useQuery } from '@tanstack/react-query';
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/dialog';
import { useDebounce } from '@/hooks/useDebounce';
import { formatDateTime } from '@/lib/utils';
import { campaignApi } from '@/services/api';
import type { Lead } from '@/types';
import { ExportCsvButton } from './ExportCsvButton';
import { LeadDetailsDrawer } from './LeadDetailsDrawer';
import { LeadSearch } from './LeadSearch';
import { LeadStatusFilter } from './LeadStatusFilter';
import { ServerPagination } from './ServerPagination';
import { VirtualizedTableRows } from './VirtualizedTableRows';

const columnHelper = createColumnHelper<Lead>();
const PAGE_SIZE = 50;

export function QualifiedLeadsTable({ campaignId }: { campaignId: string }) {
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 350);
  const [statusFilter, setStatusFilter] = useState('QUALIFIED');
  const [sort, setSort] = useState('updatedAt_desc');
  const [cursorStack, setCursorStack] = useState<(string | undefined)[]>([undefined]);
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [totalSnapshot, setTotalSnapshot] = useState<{ filterKey: string; total: number } | null>(null);

  const currentCursor = cursorStack[cursorStack.length - 1];
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const countFilterKey = JSON.stringify([campaignId, debouncedSearch, statusFilter]);
  const cachedTotalMatching = totalSnapshot?.filterKey === countFilterKey
    ? totalSnapshot.total
    : undefined;

  const query = useQuery({
    queryKey: ['campaign-leads', campaignId, currentCursor, debouncedSearch, statusFilter, sort],
    queryFn: () =>
      campaignApi.listLeads(campaignId, {
        cursor: currentCursor,
        limit: PAGE_SIZE,
        search: debouncedSearch || undefined,
        status: statusFilter,
        sort,
        includeTotal: !currentCursor && cachedTotalMatching === undefined,
      }),
  });

  const leads = useMemo(() => query.data?.data ?? [], [query.data?.data]);
  const nextCursor = query.data?.meta.nextCursor ?? null;
  useEffect(() => {
    const total = query.data?.meta.totalMatching;
    if (total !== null && total !== undefined) {
      setTotalSnapshot({ filterKey: countFilterKey, total });
    }
  }, [countFilterKey, query.data?.meta.totalMatching]);
  const totalMatching = query.data?.meta.totalMatching ?? cachedTotalMatching ?? 0;

  const columns = useMemo(
    () => [
      columnHelper.accessor((row) => row.normalizedName || [row.firstName, row.lastName].filter(Boolean).join(' ') || '—', {
        id: 'name',
        header: 'Name',
        size: 160,
        cell: (info) => <span className="font-medium text-slate-900">{info.getValue()}</span>,
      }),
      columnHelper.accessor((row) => row.normalizedEmail || row.email || '—', {
        id: 'email',
        header: 'Email',
        size: 200,
      }),
      columnHelper.accessor((row) => row.normalizedCompanyName || row.companyName || '—', {
        id: 'company',
        header: 'Company',
        size: 160,
      }),
      columnHelper.accessor((row) => row.jobTitle || '—', {
        id: 'jobTitle',
        header: 'Job title',
        size: 170,
      }),
      columnHelper.accessor('companyFitDecision', {
        header: 'Company fit',
        size: 110,
        cell: (info) => {
          const val = info.getValue();
          if (!val) return <span className="text-slate-400">—</span>;
          return <Badge variant={val === 'fit' ? 'green' : 'red'}>{val}</Badge>;
        },
      }),
      columnHelper.accessor('titleFitDecision', {
        header: 'Title fit',
        size: 100,
        cell: (info) => {
          const val = info.getValue();
          if (!val) return <span className="text-slate-400">—</span>;
          return <Badge variant={val === 'fit' ? 'green' : 'red'}>{val}</Badge>;
        },
      }),
      columnHelper.accessor(
        (row) => row.titleFitReason || row.companyFitReason || '—',
        {
          id: 'qualificationReason',
          header: 'Qualification reason',
          size: 230,
        },
      ),
      columnHelper.accessor('dropReason', {
        header: 'Drop reason',
        size: 140,
        cell: (info) => {
          const val = info.getValue();
          return val ? <Badge variant="red">{val}</Badge> : <span className="text-slate-400">—</span>;
        },
      }),
      columnHelper.accessor('updatedAt', {
        header: 'Updated at',
        size: 130,
        cell: (info) => formatDateTime(info.getValue()),
      }),
    ],
    [],
  );

  const table = useReactTable({
    data: leads,
    columns,
    getRowId: (row) => row.id,
    getCoreRowModel: getCoreRowModel(),
  });

  const rows = table.getRowModel().rows;
  const getScrollElement = useCallback(() => tableContainerRef.current, []);
  const estimateSize = useCallback(() => 48, []);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement,
    estimateSize,
    overscan: 10,
  });

  const handleFilterReset = (setter: (val: string) => void, val: string) => {
    setter(val);
    setCursorStack([undefined]);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-3">
          <LeadSearch value={search} onChange={(v) => handleFilterReset(setSearch, v)} />
          <LeadStatusFilter
            value={statusFilter}
            onChange={(v) => handleFilterReset(setStatusFilter, v)}
          />
          <select
            aria-label="Sort leads"
            value={sort}
            onChange={(e) => handleFilterReset(setSort, e.target.value)}
            className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <option value="updatedAt_desc">Recently updated</option>
            <option value="name_asc">Name (A–Z)</option>
            <option value="company_asc">Company (A–Z)</option>
            <option value="createdAt_desc">Newest imported</option>
            <option value="createdAt_asc">Oldest imported</option>
          </select>
        </div>

        <ExportCsvButton campaignId={campaignId} />
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {query.isLoading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : query.isError ? (
          <div role="alert" className="p-8 text-center text-sm text-red-600">
            Failed to load leads: {query.error instanceof Error ? query.error.message : 'Error'}
          </div>
        ) : rows.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            No leads match the current search or filter criteria.
          </div>
        ) : (
          <div ref={tableContainerRef} className="max-h-[560px] overflow-auto">
            <table className="w-full min-w-[1250px] border-collapse text-left">
              <thead className="sticky top-0 z-10 block border-b border-slate-200 bg-slate-50">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr
                    key={headerGroup.id}
                    style={{ display: 'table', width: '100%', tableLayout: 'fixed' }}
                  >
                    {headerGroup.headers.map((header) => (
                      <th
                        key={header.id}
                        style={{ width: header.getSize() }}
                        className="px-3 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500"
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <VirtualizedTableRows
                rows={rows}
                virtualizer={virtualizer}
                onSelectLead={setSelectedLead}
              />
            </table>
          </div>
        )}

        <ServerPagination
          totalMatching={totalMatching}
          pageSize={PAGE_SIZE}
          currentPageIndex={cursorStack.length - 1}
          hasPrevious={cursorStack.length > 1}
          hasNext={Boolean(nextCursor)}
          onPrevious={() => setCursorStack((prev) => prev.slice(0, -1))}
          onNext={() => nextCursor && setCursorStack((prev) => [...prev, nextCursor])}
          isFetching={query.isFetching}
        />
      </div>

      <LeadDetailsDrawer lead={selectedLead} onClose={() => setSelectedLead(null)} />
    </div>
  );
}
