import type { Campaign, CampaignStatus, JobStage } from '@prisma/client';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { enqueueStageJob } from '../queues/qualification.queues.js';
import { campaignRepository } from '../repositories/campaign.repository.js';
import { exportRepository } from '../repositories/export.repository.js';
import { jobRepository } from '../repositories/job.repository.js';
import { leadRepository, type LeadListFilters } from '../repositories/lead.repository.js';
import { MAX_UPLOAD_BYTES } from '../validators/api.schemas.js';
import { storageService } from './storage.service.js';

const CSV_MIME_TYPES = new Set([
  'text/csv',
  'application/csv',
  'application/vnd.ms-excel',
  'text/plain',
  'application/octet-stream',
]);
const PDF_MIME_TYPES = new Set(['application/pdf', 'application/octet-stream']);

const TERMINAL_STATUSES: CampaignStatus[] = ['COMPLETED', 'CANCELLED'];
const ACTIVE_PROCESSING_STATUSES: CampaignStatus[] = [
  'UPLOADING',
  'PREPROCESSING',
  'COMPANY_FIT',
  'TITLE_FIT',
  'POST_PROCESSING',
];

function statusForStage(stage: JobStage): CampaignStatus {
  switch (stage) {
    case 'IMPORT':
      return 'PREPROCESSING';
    case 'GENERATE_PROMPTS':
      return 'PREPROCESSING';
    case 'COMPANY_FIT':
      return 'COMPANY_FIT';
    case 'TITLE_FIT':
      return 'TITLE_FIT';
    case 'POST_PROCESSING':
      return 'POST_PROCESSING';
    case 'EXPORT':
      return 'COMPLETED';
  }
}

export class CampaignService {
  async createCampaign(name: string, organizationId = 'org_default', userId?: string): Promise<Campaign> {
    const campaign = await campaignRepository.create(name, organizationId, userId);
    logger.info({ campaignId: campaign.id, organizationId, name }, 'Campaign created');
    return campaign;
  }

  async getCampaign(campaignId: string, organizationId = 'org_default'): Promise<Campaign> {
    const campaign = await campaignRepository.findById(campaignId);
    if (!campaign) {
      throw new NotFoundError('Campaign', campaignId);
    }
    if (campaign.organizationId !== organizationId) {
      throw new ForbiddenError('You do not have permission to access this campaign');
    }
    return campaign;
  }

  async listCampaigns(params: {
    organizationId: string;
    cursor?: string;
    limit: number;
    search?: string;
    status?: CampaignStatus;
  }) {
    return campaignRepository.list(params);
  }

  async updateCampaign(
    campaignId: string,
    organizationId: string,
    data: { name?: string; csvFileUrl?: string; icpFileUrl?: string },
  ): Promise<Campaign> {
    await this.getCampaign(campaignId, organizationId);
    return campaignRepository.update(campaignId, data);
  }

  async createPresignedUpload(
    campaignId: string,
    organizationId: string,
    params: {
      fileType: 'csv' | 'icp_pdf';
      fileName: string;
      contentType: string;
      fileSizeBytes: number;
    },
  ) {
    const campaign = await this.getCampaign(campaignId, organizationId);
    if (TERMINAL_STATUSES.includes(campaign.status)) {
      throw new ConflictError(`Cannot upload files to a ${campaign.status} campaign`);
    }
    if (params.fileSizeBytes > MAX_UPLOAD_BYTES) {
      throw new ValidationError(`Uploaded files must be no larger than ${MAX_UPLOAD_BYTES} bytes`);
    }

    const normalizedContentType = params.contentType.split(';')[0]?.trim().toLowerCase() ?? '';
    const lowerName = params.fileName.trim().toLowerCase();
    if (params.fileType === 'csv') {
      if (!lowerName.endsWith('.csv') || !CSV_MIME_TYPES.has(normalizedContentType)) {
        throw new ValidationError('Invalid CSV upload: expected a .csv file with text/csv content type');
      }
    } else {
      if (!lowerName.endsWith('.pdf') || !PDF_MIME_TYPES.has(normalizedContentType)) {
        throw new ValidationError('Invalid ICP upload: expected a .pdf file with application/pdf content type');
      }
    }

    const sanitizedName = params.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const key = `campaigns/${campaignId}/${params.fileType}/${Date.now()}-${sanitizedName}`;
    const uploadUrl = await storageService.getPresignedUploadUrl(
      key,
      params.contentType,
      params.fileSizeBytes,
      900,
    );

    // Keep FAILED status intact when replacing an ICP PDF so the user can immediately retry.
    const nextStatus =
      campaign.status === 'FAILED' && params.fileType === 'icp_pdf' ? 'FAILED' : 'UPLOADING';

    await campaignRepository.update(campaignId, {
      status: nextStatus,
      ...(params.fileType === 'csv' ? { csvFileUrl: key } : { icpFileUrl: key }),
    });

    return { uploadUrl, fileKey: key, expiresInSeconds: 900 };
  }

  async startImport(
    campaignId: string,
    organizationId: string,
    csvFileKey: string,
    icpFileKey: string,
  ): Promise<Campaign> {
    const campaign = await this.getCampaign(campaignId, organizationId);
    if (ACTIVE_PROCESSING_STATUSES.includes(campaign.status) && campaign.status !== 'UPLOADING') {
      throw new ConflictError(`Campaign is already in ${campaign.status} state`);
    }

    const expectedPrefix = `campaigns/${campaignId}/`;
    if (!csvFileKey.startsWith(expectedPrefix) || !icpFileKey.startsWith(expectedPrefix)) {
      throw new ForbiddenError('Uploaded file keys must belong to this campaign');
    }

    const [csvSize, icpSize] = await Promise.all([
      storageService.getObjectSize(csvFileKey),
      storageService.getObjectSize(icpFileKey),
    ]);
    if (csvSize <= 0 || icpSize <= 0) {
      throw new ValidationError('CSV and ICP files must not be empty');
    }
    if (csvSize > MAX_UPLOAD_BYTES || icpSize > MAX_UPLOAD_BYTES) {
      throw new ValidationError(`Uploaded files must be no larger than ${MAX_UPLOAD_BYTES} bytes`);
    }

    const updated = await campaignRepository.update(campaignId, {
      csvFileUrl: csvFileKey,
      icpFileUrl: icpFileKey,
      status: 'PREPROCESSING',
      currentStage: 'IMPORT',
      currentBatch: 0,
      totalBatches: 0,
      startedAt: campaign.startedAt ?? new Date(),
      errorMessage: null,
    });

    await campaignRepository.logEvent({
      campaignId,
      stage: 'IMPORT',
      eventType: 'STAGE_STARTED',
      message: 'Queued streaming CSV import and preprocessing',
    });

    await enqueueStageJob({
      campaignId,
      stage: 'IMPORT',
      batchNumber: 1,
    });

    return updated;
  }

  async savePrompts(
    campaignId: string,
    organizationId: string,
    companyFitPrompt: string,
    titleFitPrompt: string,
  ): Promise<Campaign> {
    const campaign = await this.getCampaign(campaignId, organizationId);
    if (TERMINAL_STATUSES.includes(campaign.status)) {
      throw new ConflictError(`Cannot edit prompts for a ${campaign.status} campaign`);
    }
    if (campaign.status !== 'AWAITING_PROMPT_REVIEW') {
      throw new ConflictError('Prompts can only be edited before qualification starts');
    }

    const updated = await campaignRepository.update(campaignId, {
      companyFitPrompt,
      titleFitPrompt,
      promptVersion: { increment: 1 },
    });

    await campaignRepository.logEvent({
      campaignId,
      stage: 'GENERATE_PROMPTS',
      eventType: 'PROMPTS_SAVED',
      message: `Saved company-fit and title-fit prompts (v${updated.promptVersion})`,
    });

    return updated;
  }

  async startQualification(campaignId: string, organizationId: string): Promise<Campaign> {
    const campaign = await this.getCampaign(campaignId, organizationId);
    if (!campaign.companyFitPrompt || !campaign.titleFitPrompt || campaign.promptVersion < 1) {
      throw new ValidationError('Both company-fit and title-fit prompts must be saved before starting qualification');
    }
    if (campaign.status !== 'AWAITING_PROMPT_REVIEW') {
      throw new ConflictError(`Cannot start qualification from ${campaign.status} state`);
    }

    const updated = await campaignRepository.update(campaignId, {
      status: 'COMPANY_FIT',
      currentStage: 'COMPANY_FIT',
      currentBatch: 0,
      totalBatches: 0,
      errorMessage: null,
    });

    await campaignRepository.logEvent({
      campaignId,
      stage: 'COMPANY_FIT',
      eventType: 'STAGE_STARTED',
      message: 'Started company-fit qualification stage',
    });

    await enqueueStageJob({
      campaignId,
      stage: 'COMPANY_FIT',
      batchNumber: 0,
    });

    return updated;
  }

  async pauseCampaign(campaignId: string, organizationId: string): Promise<Campaign> {
    const campaign = await this.getCampaign(campaignId, organizationId);
    if (TERMINAL_STATUSES.includes(campaign.status)) {
      throw new ConflictError(`Cannot pause a ${campaign.status} campaign`);
    }
    if (campaign.status === 'PAUSED') {
      return campaign;
    }

    const updated = await campaignRepository.update(campaignId, {
      status: 'PAUSED',
    });
    if (campaign.currentStage === 'COMPANY_FIT' || campaign.currentStage === 'TITLE_FIT') {
      await jobRepository.cancelPendingBatches(campaignId, campaign.currentStage);
    }

    await campaignRepository.logEvent({
      campaignId,
      stage: campaign.currentStage ?? 'COMPANY_FIT',
      eventType: 'CAMPAIGN_PAUSED',
      message: 'Campaign paused by user; no new batches will be scheduled',
    });

    return updated;
  }

  async resumeCampaign(campaignId: string, organizationId: string): Promise<Campaign> {
    const campaign = await this.getCampaign(campaignId, organizationId);
    if (campaign.status !== 'PAUSED') {
      throw new ConflictError(`Campaign must be PAUSED to resume (current: ${campaign.status})`);
    }

    const stage: JobStage = campaign.currentStage ?? 'COMPANY_FIT';
    const nextStatus = statusForStage(stage);
    const updated = await campaignRepository.update(campaignId, {
      status: nextStatus,
      currentStage: stage,
      errorMessage: null,
    });

    await campaignRepository.logEvent({
      campaignId,
      stage,
      eventType: 'CAMPAIGN_RESUMED',
      message: `Resuming ${stage}`,
    });

    await enqueueStageJob({
      campaignId,
      stage,
      batchNumber: stage === 'COMPANY_FIT' || stage === 'TITLE_FIT' ? 0 : 1,
    });

    return updated;
  }

  async retryCampaign(campaignId: string, organizationId: string): Promise<Campaign> {
    const campaign = await this.getCampaign(campaignId, organizationId);
    if (campaign.status !== 'FAILED') {
      throw new ConflictError(`Campaign must be FAILED to retry (current: ${campaign.status})`);
    }

    const stage: JobStage = campaign.lastFailedStage ?? campaign.currentStage ?? 'IMPORT';
    const nextBatchNumber = stage === 'COMPANY_FIT' || stage === 'TITLE_FIT' ? 0 : 1;

    const updated = await campaignRepository.update(campaignId, {
      status: statusForStage(stage),
      currentStage: stage,
      errorMessage: null,
    });

    await campaignRepository.logEvent({
      campaignId,
      stage,
      eventType: 'CAMPAIGN_RETRIED',
      message: `Retrying failed stage ${stage} from batch ${nextBatchNumber}`,
    });

    await enqueueStageJob(
      {
        campaignId,
        stage,
        batchNumber: nextBatchNumber,
      },
      `retry-${Date.now()}`,
    );

    return updated;
  }

  async cancelCampaign(campaignId: string, organizationId: string): Promise<Campaign> {
    const campaign = await this.getCampaign(campaignId, organizationId);
    if (campaign.status === 'COMPLETED') {
      throw new ConflictError('Cannot cancel a completed campaign');
    }
    if (campaign.status === 'CANCELLED') {
      return campaign;
    }

    const updated = await campaignRepository.update(campaignId, {
      status: 'CANCELLED',
    });
    if (campaign.currentStage === 'COMPANY_FIT' || campaign.currentStage === 'TITLE_FIT') {
      await jobRepository.cancelPendingBatches(campaignId, campaign.currentStage);
    }

    await campaignRepository.logEvent({
      campaignId,
      stage: campaign.currentStage ?? 'IMPORT',
      eventType: 'CAMPAIGN_CANCELLED',
      message: 'Campaign cancelled by user',
    });

    return updated;
  }

  async deleteCampaign(campaignId: string, organizationId: string): Promise<void> {
    const campaign = await this.getCampaign(campaignId, organizationId);
    const deletableStatuses: CampaignStatus[] = ['CANCELLED', 'FAILED', 'DRAFT', 'UPLOADING'];
    if (!deletableStatuses.includes(campaign.status)) {
      throw new ConflictError(
        `Only CANCELLED, FAILED, DRAFT, or UPLOADING campaigns can be deleted (current: ${campaign.status})`,
      );
    }
    await campaignRepository.delete(campaignId);
    logger.info({ campaignId, organizationId }, 'Campaign deleted');
  }

  async getProgress(campaignId: string, organizationId: string) {
    const campaign = await this.getCampaign(campaignId, organizationId);
    const recentEvents = await campaignRepository.getRecentEvents(campaignId, 15);

    const overallPercentage = this.computeOverallPercentage(campaign);
    const processedInCurrentStage = this.computeProcessedCounts(campaign);

    return {
      campaign,
      overallPercentage,
      processedLeads: processedInCurrentStage.processed,
      totalLeadsForStage: processedInCurrentStage.total,
      recentEvents,
    };
  }

  async getSummary(campaignId: string, organizationId: string) {
    const campaign = await this.getCampaign(campaignId, organizationId);
    const recentJobs = await jobRepository.listByCampaign(campaignId);
    const recentEvents = await campaignRepository.getRecentEvents(campaignId, 30);
    return {
      campaign,
      recentJobs,
      recentEvents,
    };
  }

  async listLeads(filters: LeadListFilters, organizationId: string) {
    await this.getCampaign(filters.campaignId, organizationId);
    return leadRepository.listLeads(filters);
  }

  async requestExport(
    campaignId: string,
    organizationId: string,
    filters?: { status?: LeadListFilters['status']; search?: string },
  ) {
    await this.getCampaign(campaignId, organizationId);
    const exportRecord = await exportRepository.create(campaignId);

    await enqueueStageJob(
      {
        campaignId,
        stage: 'EXPORT',
        batchNumber: 1,
        exportId: exportRecord.id,
        exportFilters: {
          status: filters?.status ?? 'QUALIFIED',
          ...(filters?.search ? { search: filters.search } : {}),
        },
      },
      exportRecord.id,
    );

    return exportRecord;
  }

  async listExports(campaignId: string, organizationId: string) {
    await this.getCampaign(campaignId, organizationId);
    const exportsList = await exportRepository.listByCampaign(campaignId);

    // Refresh presigned download URLs if ready
    return Promise.all(
      exportsList.map(async (exp) => {
        if (exp.status === 'ready' && exp.fileKey) {
          const freshUrl = await storageService.getPresignedDownloadUrl(exp.fileKey, 3600);
          return { ...exp, fileUrl: freshUrl };
        }
        return exp;
      }),
    );
  }

  private computeOverallPercentage(c: Campaign): number {
    switch (c.status) {
      case 'DRAFT':
      case 'UPLOADING':
        return 0;
      case 'PREPROCESSING':
        return 15;
      case 'AWAITING_PROMPT_REVIEW':
        return 30;
      case 'COMPANY_FIT': {
        const denom = Math.max(1, c.remainingAfterPreprocessing);
        const done = c.companyFitCount + c.companyNoFitCount;
        return Math.min(60, 30 + Math.round((done / denom) * 30));
      }
      case 'TITLE_FIT': {
        const denom = Math.max(1, c.companyFitCount);
        const done = c.titleFitCount + c.titleNoFitCount;
        return Math.min(85, 60 + Math.round((done / denom) * 25));
      }
      case 'POST_PROCESSING': {
        const denom = Math.max(1, c.titleFitCount);
        const done = c.postProcessingProcessedCount;
        return Math.min(99, 85 + Math.round((done / denom) * 14));
      }
      case 'COMPLETED':
        return 100;
      case 'PAUSED':
      case 'FAILED':
      case 'CANCELLED': {
        if (c.currentStage === 'COMPANY_FIT') {
          const denom = Math.max(1, c.remainingAfterPreprocessing);
          return Math.min(60, 30 + Math.round(((c.companyFitCount + c.companyNoFitCount) / denom) * 30));
        }
        if (c.currentStage === 'TITLE_FIT') {
          const denom = Math.max(1, c.companyFitCount);
          return Math.min(85, 60 + Math.round(((c.titleFitCount + c.titleNoFitCount) / denom) * 25));
        }
        if (c.currentStage === 'POST_PROCESSING') {
          return 90;
        }
        return c.remainingAfterPreprocessing > 0 ? 30 : 10;
      }
    }
  }

  private computeProcessedCounts(c: Campaign): { processed: number; total: number } {
    if (c.currentStage === 'COMPANY_FIT') {
      return {
        processed: c.companyFitCount + c.companyNoFitCount,
        total: c.remainingAfterPreprocessing,
      };
    }
    if (c.currentStage === 'TITLE_FIT') {
      return {
        processed: c.titleFitCount + c.titleNoFitCount,
        total: c.companyFitCount,
      };
    }
    if (c.currentStage === 'POST_PROCESSING') {
      return {
        processed: Math.min(c.postProcessingProcessedCount, c.titleFitCount),
        total: c.titleFitCount,
      };
    }
    return {
      processed: c.totalImported,
      total: c.totalImported,
    };
  }
}

export const campaignService = new CampaignService();
