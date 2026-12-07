import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { campaignApi } from '@/services/api';

const EXPORT_LABELS: Record<string, string> = {
  QUALIFIED: 'Export Qualified CSV',
  ALL: 'Export All Leads CSV',
  DROPPED: 'Export Dropped CSV',
  COMPANY_FIT_PASSED: 'Export Company Fit Passed CSV',
  COMPANY_FIT_REJECTED: 'Export Company Fit Rejected CSV',
  TITLE_FIT_PASSED: 'Export Title Fit Passed CSV',
  TITLE_FIT_REJECTED: 'Export Title Fit Rejected CSV',
};

export function ExportCsvButton({
  campaignId,
  statusFilter = 'QUALIFIED',
  search,
}: {
  campaignId: string;
  statusFilter?: string;
  search?: string;
}) {
  const exportsQuery = useQuery({
    queryKey: ['campaign-exports', campaignId],
    queryFn: () => campaignApi.listExports(campaignId),
    refetchInterval: (query) => {
      const latest = query.state.data?.data?.[0];
      if (!latest) return false;
      return latest.status === 'queued' || latest.status === 'generating' ? 2000 : false;
    },
  });

  const exportMutation = useMutation({
    mutationFn: () =>
      campaignApi.requestExport(campaignId, {
        status: statusFilter,
        search: search || undefined,
      }),
    onSuccess: () => {
      void exportsQuery.refetch();
    },
  });

  const latestExport = exportsQuery.data?.data?.[0];
  const isGenerating =
    exportMutation.isPending ||
    latestExport?.status === 'queued' ||
    latestExport?.status === 'generating';
  const buttonLabel = EXPORT_LABELS[statusFilter] ?? 'Export Filtered CSV';

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="default"
        onClick={() => exportMutation.mutate()}
        disabled={isGenerating}
      >
        {isGenerating ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <Download className="h-4 w-4" aria-hidden="true" />
        )}
        {isGenerating ? 'Generating CSV...' : buttonLabel}
      </Button>

      {latestExport?.status === 'ready' && latestExport.fileUrl && (
        <a
          href={latestExport.fileUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Download Ready ({latestExport.rowCount} rows)
        </a>
      )}

      {latestExport?.status === 'failed' && (
        <span className="text-xs font-medium text-red-600">
          Export failed: {latestExport.errorMessage ?? 'Unknown error'}
        </span>
      )}
    </div>
  );
}
