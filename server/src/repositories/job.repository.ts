import type { CampaignJob, JobStage, JobStatus } from '@prisma/client';
import { prisma } from '../lib/prisma.js';

export class JobRepository {
  async upsertJob(params: {
    campaignId: string;
    stage: JobStage;
    batchNumber: number;
    status: JobStatus;
    cursor?: string | null;
    errorMessage?: string | null;
    incrementAttempt?: boolean;
  }): Promise<CampaignJob> {
    return prisma.campaignJob.upsert({
      where: {
        campaignId_stage_batchNumber: {
          campaignId: params.campaignId,
          stage: params.stage,
          batchNumber: params.batchNumber,
        },
      },
      create: {
        campaignId: params.campaignId,
        stage: params.stage,
        batchNumber: params.batchNumber,
        status: params.status,
        cursor: params.cursor ?? null,
        attemptCount: params.incrementAttempt ? 1 : 0,
        startedAt: params.status === 'RUNNING' ? new Date() : null,
        completedAt: params.status === 'COMPLETED' ? new Date() : null,
        errorMessage: params.errorMessage ?? null,
      },
      update: {
        status: params.status,
        ...(params.cursor !== undefined ? { cursor: params.cursor } : {}),
        ...(params.errorMessage !== undefined ? { errorMessage: params.errorMessage } : {}),
        ...(params.incrementAttempt ? { attemptCount: { increment: 1 } } : {}),
        ...(params.status === 'RUNNING' ? { startedAt: new Date() } : {}),
        ...(params.status === 'COMPLETED' ? { completedAt: new Date() } : {}),
      },
    });
  }

  async isBatchCompleted(campaignId: string, stage: JobStage, batchNumber: number): Promise<boolean> {
    const batch = await prisma.campaignJob.findUnique({
      where: { campaignId_stage_batchNumber: { campaignId, stage, batchNumber } },
      select: { status: true },
    });
    return batch?.status === 'COMPLETED';
  }

  async findLastCompletedCheckpoint(campaignId: string, stage: JobStage): Promise<CampaignJob | null> {
    return prisma.campaignJob.findFirst({
      where: {
        campaignId,
        stage,
        status: 'COMPLETED',
      },
      orderBy: { batchNumber: 'desc' },
    });
  }

  async findHighestBatchNumber(campaignId: string, stage: JobStage): Promise<number> {
    const result = await prisma.campaignJob.aggregate({
      where: { campaignId, stage },
      _max: { batchNumber: true },
    });
    return result._max.batchNumber ?? 0;
  }

  async hasIncompleteBatches(campaignId: string, stage: JobStage): Promise<boolean> {
    const count = await prisma.campaignJob.count({
      where: {
        campaignId,
        stage,
        // A BullMQ retry briefly appears as FAILED in the database before it
        // runs again. Treat it as outstanding so a stage cannot advance over
        // a delayed retry.
        status: { in: ['PENDING', 'RUNNING', 'FAILED'] },
      },
    });
    return count > 0;
  }

  async cancelPendingBatches(campaignId: string, stage: JobStage): Promise<void> {
    await prisma.campaignJob.updateMany({
      where: { campaignId, stage, status: 'PENDING' },
      data: { status: 'CANCELLED', completedAt: new Date() },
    });
  }

  async listByCampaign(campaignId: string): Promise<CampaignJob[]> {
    return prisma.campaignJob.findMany({
      where: { campaignId },
      orderBy: [{ createdAt: 'desc' }],
      take: 100,
    });
  }
}

export const jobRepository = new JobRepository();
