import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, FileUp, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CampaignStatusBadge } from '@/components/campaigns/CampaignStatusBadge';
import { CancelCampaignButton } from '@/components/processing/CancelCampaignButton';
import { CurrentBatchIndicator } from '@/components/processing/CurrentBatchIndicator';
import { PauseResumeControls } from '@/components/processing/PauseResumeControls';
import { PipelineStepper } from '@/components/processing/PipelineStepper';
import { ProcessingProgress } from '@/components/processing/ProcessingProgress';
import { ProcessingSummary } from '@/components/processing/ProcessingSummary';
import { RetryCampaignButton } from '@/components/processing/RetryCampaignButton';
import { PromptEditor } from '@/components/prompts/PromptEditor';
import { PromptPreview } from '@/components/prompts/PromptPreview';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/dialog';
import { useCampaignProgress } from '@/hooks/useCampaignProgress';
import { formatDateTime } from '@/lib/utils';
import { campaignApi } from '@/services/api';

export function CampaignProcessingPage() {
  const { campaignId } = useParams<{ campaignId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const progressQuery = useCampaignProgress(campaignId);
  const [replacementPdf, setReplacementPdf] = useState<File | null>(null);
  const [pdfUploadError, setPdfUploadError] = useState<string | null>(null);
  const [isReplacingPdf, setIsReplacingPdf] = useState(false);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ['campaign-progress', campaignId] });

  const pauseMutation = useMutation({
    mutationFn: () => campaignApi.pause(campaignId!),
    onSuccess: invalidate,
  });

  const resumeMutation = useMutation({
    mutationFn: () => campaignApi.resume(campaignId!),
    onSuccess: invalidate,
  });

  const retryMutation = useMutation({
    mutationFn: () => campaignApi.retry(campaignId!),
    onSuccess: invalidate,
  });

  const cancelMutation = useMutation({
    mutationFn: () => campaignApi.cancel(campaignId!),
    onSuccess: invalidate,
  });

  const deleteMutation = useMutation({
    mutationFn: () => campaignApi.delete(campaignId!),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['campaigns'] });
      navigate('/');
    },
  });

  const savePromptsMutation = useMutation({
    mutationFn: (prompts: { companyFitPrompt: string; titleFitPrompt: string }) =>
      campaignApi.savePrompts(campaignId!, prompts),
    onSuccess: invalidate,
  });

  const startMutation = useMutation({
    mutationFn: () => campaignApi.start(campaignId!),
    onSuccess: invalidate,
  });

  if (progressQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }

  if (progressQuery.isError || !progressQuery.data) {
    return (
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
        Failed to load campaign:{' '}
        {progressQuery.error instanceof Error ? progressQuery.error.message : 'Not found'}
      </div>
    );
  }

  const { campaign, overallPercentage, processedLeads, totalLeadsForStage, recentEvents } =
    progressQuery.data.data;

  const isMutatingAction =
    pauseMutation.isPending ||
    resumeMutation.isPending ||
    retryMutation.isPending ||
    cancelMutation.isPending;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            All Campaigns
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">{campaign.name}</h1>
            <CampaignStatusBadge status={campaign.status} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <PauseResumeControls
            status={campaign.status}
            onPause={() => pauseMutation.mutate()}
            onResume={() => resumeMutation.mutate()}
            isPending={isMutatingAction}
          />
          <RetryCampaignButton
            status={campaign.status}
            onRetry={() => retryMutation.mutate()}
            isPending={isMutatingAction}
          />
          <CancelCampaignButton
            status={campaign.status}
            onCancel={() => cancelMutation.mutate()}
            isPending={isMutatingAction}
          />
          {['CANCELLED', 'FAILED', 'UPLOADING', 'DRAFT'].includes(campaign.status) && (
            <Button
              variant="destructive"
              size="sm"
              disabled={deleteMutation.isPending}
              onClick={() => {
                if (window.confirm(`Delete campaign "${campaign.name}" permanently?`)) {
                  deleteMutation.mutate();
                }
              }}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
            </Button>
          )}
          <Link
            to={`/campaigns/${campaign.id}/results`}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            Qualified Leads
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {campaign.errorMessage && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <strong>Error in {campaign.lastFailedStage ?? campaign.currentStage}:</strong>{' '}
          {campaign.errorMessage}
        </div>
      )}

      {campaign.status === 'FAILED' && campaign.lastFailedStage === 'GENERATE_PROMPTS' && (
        <Card className="border-amber-200 bg-amber-50/50">
          <CardHeader>
            <CardTitle className="text-sm text-amber-900">
              Upload Corrected ICP PDF & Retry
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <input
              type="file"
              accept=".pdf,application/pdf"
              aria-label="Upload corrected ICP PDF"
              disabled={isReplacingPdf}
              onChange={(e) => {
                setReplacementPdf(e.target.files?.[0] ?? null);
                setPdfUploadError(null);
              }}
              className="text-xs text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-amber-100 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-amber-900 hover:file:bg-amber-200"
            />
            <Button
              size="sm"
              disabled={!replacementPdf || isReplacingPdf}
              onClick={async () => {
                if (!replacementPdf || !campaignId) return;
                setPdfUploadError(null);
                setIsReplacingPdf(true);
                try {
                  const presign = await campaignApi.presignUpload(campaignId, {
                    fileType: 'icp_pdf',
                    fileName: replacementPdf.name,
                    contentType: replacementPdf.type || 'application/pdf',
                    fileSizeBytes: replacementPdf.size,
                  });
                  await campaignApi.uploadFileToPresignedUrl(
                    presign.data.uploadUrl,
                    replacementPdf,
                    () => {},
                  );
                  await campaignApi.retry(campaignId);
                  setReplacementPdf(null);
                  await invalidate();
                } catch (err) {
                  setPdfUploadError(err instanceof Error ? err.message : 'Failed to upload corrected PDF');
                } finally {
                  setIsReplacingPdf(false);
                }
              }}
            >
              <FileUp className="h-4 w-4" aria-hidden="true" />
              {isReplacingPdf ? 'Uploading & Retrying...' : 'Upload PDF & Retry'}
            </Button>
            {pdfUploadError && <span className="text-xs text-red-600">{pdfUploadError}</span>}
          </CardContent>
        </Card>
      )}

      <PipelineStepper campaign={campaign} />

      <Card>
        <CardContent className="pt-5">
          <ProcessingProgress percentage={overallPercentage} status={campaign.status} />
          <CurrentBatchIndicator
            campaign={campaign}
            processedLeads={processedLeads}
            totalLeadsForStage={totalLeadsForStage}
          />
        </CardContent>
      </Card>

      {(campaign.status === 'AWAITING_PROMPT_REVIEW' ||
        Boolean(campaign.companyFitPrompt) ||
        Boolean(campaign.titleFitPrompt)) && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <PromptEditor
              campaign={campaign}
              onSave={async (prompts) => {
                await savePromptsMutation.mutateAsync(prompts);
              }}
              onStartQualification={async () => {
                await startMutation.mutateAsync();
              }}
              isSaving={savePromptsMutation.isPending}
              isStarting={startMutation.isPending}
            />
          </div>
          <div>
            <PromptPreview extractedIcpText={campaign.extractedIcpText} />
          </div>
        </div>
      )}

      <ProcessingSummary campaign={campaign} />

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Recent Processing Events</CardTitle>
        </CardHeader>
        <CardContent>
          {recentEvents.length === 0 ? (
            <p className="text-xs text-slate-500">No processing events recorded yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {recentEvents.map((ev) => (
                <li key={ev.id} className="flex items-center justify-between gap-4 py-2.5">
                  <div>
                    <span className="font-semibold text-slate-700">[{ev.stage}]</span>{' '}
                    <span className="text-slate-600">{ev.message}</span>
                  </div>
                  <span className="shrink-0 text-slate-400">{formatDateTime(ev.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
