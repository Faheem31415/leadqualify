import { Queue, type JobsOptions } from 'bullmq';
import type { JobStage } from '@prisma/client';
import { createRedisConnection } from '../lib/redis.js';

export interface StageJobPayload {
  campaignId: string;
  stage: JobStage;
  batchNumber: number;
  cursor?: string | null;
  /**
   * Fixed lead assignments make an LLM batch safe to run independently of
   * other batches from the same campaign. Coordinator jobs omit this field.
   */
  leadIds?: string[];
  exportId?: string;
  exportFilters?: {
    status?:
      | 'ALL'
      | 'QUALIFIED'
      | 'DROPPED'
      | 'COMPANY_FIT_PASSED'
      | 'COMPANY_FIT_REJECTED'
      | 'TITLE_FIT_PASSED'
      | 'TITLE_FIT_REJECTED'
      | 'PREPROCESSED';
    search?: string;
  };
}

const connection = createRedisConnection('queues');

const defaultJobOptions: JobsOptions = {
  attempts: 4,
  backoff: {
    type: 'exponential',
    delay: 2000,
  },
  removeOnComplete: 200,
  removeOnFail: 500,
};

export const QUEUE_NAMES: Record<JobStage, string> = {
  IMPORT: 'lead-import',
  GENERATE_PROMPTS: 'lead-generate-prompts',
  COMPANY_FIT: 'lead-company-fit',
  TITLE_FIT: 'lead-title-fit',
  POST_PROCESSING: 'lead-post-processing',
  EXPORT: 'lead-export',
};

export const importQueue = new Queue<StageJobPayload>(QUEUE_NAMES.IMPORT, {
  connection,
  defaultJobOptions,
});

export const generatePromptsQueue = new Queue<StageJobPayload>(QUEUE_NAMES.GENERATE_PROMPTS, {
  connection,
  defaultJobOptions,
});

export const companyFitQueue = new Queue<StageJobPayload>(QUEUE_NAMES.COMPANY_FIT, {
  connection,
  defaultJobOptions,
});

export const titleFitQueue = new Queue<StageJobPayload>(QUEUE_NAMES.TITLE_FIT, {
  connection,
  defaultJobOptions,
});

export const postProcessingQueue = new Queue<StageJobPayload>(QUEUE_NAMES.POST_PROCESSING, {
  connection,
  defaultJobOptions,
});

export const exportQueue = new Queue<StageJobPayload>(QUEUE_NAMES.EXPORT, {
  connection,
  defaultJobOptions,
});

export const deadLetterQueue = new Queue<StageJobPayload & { failedReason: string }>('lead-dead-letter', {
  connection,
});

export function getQueueForStage(stage: JobStage): Queue<StageJobPayload> {
  switch (stage) {
    case 'IMPORT':
      return importQueue;
    case 'GENERATE_PROMPTS':
      return generatePromptsQueue;
    case 'COMPANY_FIT':
      return companyFitQueue;
    case 'TITLE_FIT':
      return titleFitQueue;
    case 'POST_PROCESSING':
      return postProcessingQueue;
    case 'EXPORT':
      return exportQueue;
  }
}

export function buildIdempotencyKey(campaignId: string, stage: JobStage, batchNumber: number, suffix?: string): string {
  return suffix ? `${campaignId}__${stage}__${batchNumber}__${suffix}` : `${campaignId}__${stage}__${batchNumber}`;
}

export async function enqueueStageJob(payload: StageJobPayload, uniqueSuffix?: string): Promise<void> {
  const queue = getQueueForStage(payload.stage);
  const jobId = buildIdempotencyKey(payload.campaignId, payload.stage, payload.batchNumber, uniqueSuffix);

  // If a previous job with the same idempotency key completed/failed on an earlier retry,
  // remove it before re-enqueuing only when explicitly retrying.
  const existing = await queue.getJob(jobId);
  if (existing) {
    const state = await existing.getState();
    if (state === 'failed' || state === 'completed') {
      await existing.remove();
    } else {
      return;
    }
  }

  await queue.add(`${payload.stage}-batch-${payload.batchNumber}`, payload, {
    jobId,
  });
}
