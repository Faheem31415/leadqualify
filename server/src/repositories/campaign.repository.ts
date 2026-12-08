import {
  Prisma,
  type Campaign,
  type CampaignStatus,
  type DropReason,
  type FitDecision,
  type JobStage,
  type JobStatus,
  type LeadProcessingStatus,
} from '@prisma/client';
import { prisma } from '../lib/prisma.js';

type StageCounters = Partial<{
  companyFitCount: number;
  companyNoFitCount: number;
  titleFitCount: number;
  titleNoFitCount: number;
  personalEmailDropCount: number;
  domainMismatchDropCount: number;
  postProcessingProcessedCount: number;
  finalQualifiedCount: number;
}>;

type QualificationUpdate = {
  id: string;
  decision: FitDecision;
  reason: string;
  processingStatus: LeadProcessingStatus;
  dropReason: DropReason | null;
};

type PostProcessingUpdate = {
  id: string;
  normalizedName: string;
  normalizedCompanyName: string;
  processingStatus: LeadProcessingStatus;
  dropReason: DropReason | null;
  isQualified: boolean;
};

type PersistStageBatchParams = {
  campaignId: string;
  batchNumber: number;
  cursor: string;
  increments: StageCounters;
} & (
  | { stage: 'COMPANY_FIT' | 'TITLE_FIT'; updates: QualificationUpdate[] }
  | { stage: 'POST_PROCESSING'; updates: PostProcessingUpdate[] }
);

type ImportBatchStats = {
  totalRows: number;
  blankEmailCount: number;
  malformedEmailCount: number;
  duplicateEmailCount: number;
  csvParseErrorCount: number;
  personalEmailDropCount: number;
  domainMismatchDropCount: number;
  remainingCount: number;
};

export interface CampaignListFilters {
  organizationId: string;
  cursor?: string;
  limit: number;
  search?: string;
  status?: CampaignStatus;
}

export class CampaignRepository {
  async create(name: string, organizationId = 'org_default', userId?: string): Promise<Campaign> {
    return prisma.campaign.create({
      data: {
        name,
        organizationId,
        ...(userId && userId !== 'usr_default' ? { userId } : {}),
        status: 'DRAFT',
      },
    });
  }

  async findById(id: string): Promise<Campaign | null> {
    return prisma.campaign.findUnique({ where: { id } });
  }

  async update(id: string, data: Prisma.CampaignUpdateInput): Promise<Campaign> {
    return prisma.campaign.update({
      where: { id },
      data,
    });
  }

  async transitionStatus(
    id: string,
    expectedStatus: CampaignStatus,
    data: Prisma.CampaignUpdateInput,
  ): Promise<boolean> {
    const result = await prisma.campaign.updateMany({
      where: { id, status: expectedStatus },
      data,
    });
    return result.count === 1;
  }

  private async lockCampaign(tx: Prisma.TransactionClient, campaignId: string): Promise<void> {
    const rows = await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT "id" FROM "Campaign" WHERE "id" = ${campaignId} FOR UPDATE`,
    );
    if (rows.length === 0) {
      throw new Error(`Campaign ${campaignId} does not exist`);
    }
  }

  private async updateStageLeads(
    tx: Prisma.TransactionClient,
    params: PersistStageBatchParams,
  ): Promise<void> {
    if (params.updates.length === 0) return;

    let updatedCount: number;
    if (params.stage === 'POST_PROCESSING') {
      const values = params.updates.map((update) => Prisma.sql`(
        ${update.id}::text,
        ${update.normalizedName}::text,
        ${update.normalizedCompanyName}::text,
        ${update.processingStatus}::"LeadProcessingStatus",
        ${update.dropReason}::"DropReason",
        ${update.isQualified}::boolean
      )`);
      updatedCount = await tx.$executeRaw(Prisma.sql`
        UPDATE "Lead" AS lead
        SET "normalizedName" = update_values."normalizedName",
            "normalizedCompanyName" = update_values."normalizedCompanyName",
            "processingStatus" = update_values."processingStatus",
            "dropReason" = update_values."dropReason",
            "isQualified" = update_values."isQualified",
            "updatedAt" = CURRENT_TIMESTAMP
        FROM (VALUES ${Prisma.join(values)}) AS update_values(
          "id", "normalizedName", "normalizedCompanyName", "processingStatus", "dropReason", "isQualified"
        )
        WHERE lead."campaignId" = ${params.campaignId}
          AND lead."id" = update_values."id"
      `);
    } else {
      const values = params.updates.map((update) => Prisma.sql`(
        ${update.id}::text,
        ${update.decision}::"FitDecision",
        ${update.reason}::text,
        ${update.processingStatus}::"LeadProcessingStatus",
        ${update.dropReason}::"DropReason"
      )`);
      const decisionField = params.stage === 'COMPANY_FIT'
        ? Prisma.raw('"companyFitDecision"')
        : Prisma.raw('"titleFitDecision"');
      const reasonField = params.stage === 'COMPANY_FIT'
        ? Prisma.raw('"companyFitReason"')
        : Prisma.raw('"titleFitReason"');

      updatedCount = await tx.$executeRaw(Prisma.sql`
        UPDATE "Lead" AS lead
        SET ${decisionField} = update_values."decision",
            ${reasonField} = update_values."reason",
            "processingStatus" = update_values."processingStatus",
            "dropReason" = update_values."dropReason",
            "updatedAt" = CURRENT_TIMESTAMP
        FROM (VALUES ${Prisma.join(values)}) AS update_values(
          "id", "decision", "reason", "processingStatus", "dropReason"
        )
        WHERE lead."campaignId" = ${params.campaignId}
          AND lead."id" = update_values."id"
      `);
    }

    if (updatedCount !== params.updates.length) {
      throw new Error(
        `Expected to update ${params.updates.length} leads for campaign ${params.campaignId}; updated ${updatedCount}`,
      );
    }
  }

  async delete(id: string): Promise<void> {
    await prisma.campaign.delete({ where: { id } });
  }

  async list(filters: CampaignListFilters): Promise<{
    items: Campaign[];
    nextCursor: string | null;
  }> {
    const where: Prisma.CampaignWhereInput = {
      organizationId: filters.organizationId,
    };
    if (filters.status) {
      where.status = filters.status;
    }
    if (filters.search) {
      where.name = { contains: filters.search, mode: 'insensitive' };
    }

    const rows = await prisma.campaign.findMany({
      where,
      take: filters.limit + 1,
      ...(filters.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    const hasMore = rows.length > filters.limit;
    const items = hasMore ? rows.slice(0, filters.limit) : rows;
    const nextCursor = hasMore ? items[items.length - 1]?.id ?? null : null;

    return { items, nextCursor };
  }

  async incrementCounters(
    id: string,
    increments: Partial<{
      totalImported: number;
      blankEmailCount: number;
      malformedEmailCount: number;
      duplicateEmailCount: number;
      csvParseErrorCount: number;
      remainingAfterPreprocessing: number;
      companyFitCount: number;
      companyNoFitCount: number;
      titleFitCount: number;
      titleNoFitCount: number;
      personalEmailDropCount: number;
      domainMismatchDropCount: number;
      finalQualifiedCount: number;
    }>,
    extra?: Partial<{
      currentStage: JobStage | null;
      currentBatch: number;
      totalBatches: number;
    }>,
  ): Promise<Campaign> {
    const data: Prisma.CampaignUpdateInput = {
      ...(extra ?? {}),
    };

    for (const [key, value] of Object.entries(increments)) {
      if (typeof value === 'number' && value !== 0) {
        (data as Record<string, unknown>)[key] = { increment: value };
      }
    }

    return prisma.campaign.update({
      where: { id },
      data,
    });
  }

  async persistStageBatch(params: PersistStageBatchParams): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      await this.lockCampaign(tx, params.campaignId);
      const existing = await tx.campaignJob.findUnique({
        where: {
          campaignId_stage_batchNumber: {
            campaignId: params.campaignId,
            stage: params.stage,
            batchNumber: params.batchNumber,
          },
        },
        select: { status: true },
      });
      if (existing?.status === 'COMPLETED') return false;

      // Different BullMQ job IDs can occasionally contain the same leads after
      // a pause/resume or coordinator retry. The campaign row lock serializes
      // checkpoint writes; only update leads that have not completed this stage.
      // This prevents duplicate LLM work from incrementing funnel counters twice.
      const requestedUpdates = params.updates;
      const ids = requestedUpdates.map((update) => update.id);
      const eligibleRows = ids.length === 0
        ? []
        : await tx.lead.findMany({
            where: params.stage === 'COMPANY_FIT'
              ? { campaignId: params.campaignId, id: { in: ids }, companyFitDecision: null }
              : params.stage === 'TITLE_FIT'
                ? {
                    campaignId: params.campaignId,
                    id: { in: ids },
                    titleFitDecision: null,
                    processingStatus: 'COMPANY_FIT_PASSED',
                  }
                : {
                    campaignId: params.campaignId,
                    id: { in: ids },
                    processingStatus: 'TITLE_FIT_PASSED',
                    isQualified: false,
                    dropReason: null,
                  },
            select: { id: true },
          });
      const eligibleIds = new Set(eligibleRows.map((row) => row.id));
      const effectiveUpdates = requestedUpdates.filter((update) => eligibleIds.has(update.id));
      const effectiveParams = { ...params, updates: effectiveUpdates } as PersistStageBatchParams;
      await this.updateStageLeads(tx, effectiveParams);

      const campaignData: Prisma.CampaignUpdateInput = {
        currentStage: params.stage,
        currentBatch: params.batchNumber,
      };
      let effectiveIncrements: StageCounters;
      if (params.stage === 'COMPANY_FIT') {
        const updates = effectiveUpdates as QualificationUpdate[];
        effectiveIncrements = {
          companyFitCount: updates.filter((update) => update.decision === 'fit').length,
          companyNoFitCount: updates.filter((update) => update.decision === 'no_fit').length,
        };
      } else if (params.stage === 'TITLE_FIT') {
        const updates = effectiveUpdates as QualificationUpdate[];
        effectiveIncrements = {
          titleFitCount: updates.filter((update) => update.decision === 'fit').length,
          titleNoFitCount: updates.filter((update) => update.decision === 'no_fit').length,
        };
      } else {
        const updates = effectiveUpdates as PostProcessingUpdate[];
        effectiveIncrements = {
          personalEmailDropCount: updates.filter((update) => update.dropReason === 'PERSONAL_EMAIL').length,
          domainMismatchDropCount: updates.filter((update) => update.dropReason === 'DOMAIN_MISMATCH').length,
          postProcessingProcessedCount: updates.length,
          finalQualifiedCount: updates.filter((update) => update.isQualified).length,
        };
      }
      for (const [key, value] of Object.entries(effectiveIncrements)) {
        if (typeof value === 'number' && value !== 0) {
          (campaignData as Record<string, unknown>)[key] = { increment: value };
        }
      }
      await tx.campaign.update({ where: { id: params.campaignId }, data: campaignData });
      await tx.campaignJob.upsert({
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
          status: 'COMPLETED',
          cursor: params.cursor,
          completedAt: new Date(),
        },
        update: {
          status: 'COMPLETED',
          cursor: params.cursor,
          completedAt: new Date(),
          errorMessage: null,
        },
      });
      return true;
    }, { maxWait: 10000, timeout: 30000 });
  }


  /** Atomically inserts an import batch, applies its counters, and marks it complete. */
  async persistImportBatch(
    id: string,
    batchNumber: number,
    leads: Prisma.LeadCreateManyInput[],
    cursor: string,
  ): Promise<ImportBatchStats> {
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await prisma.$transaction(
          async (tx) => {
            await this.lockCampaign(tx, id);
            const batch = await tx.campaignJob.findUnique({
              where: { campaignId_stage_batchNumber: { campaignId: id, stage: 'IMPORT', batchNumber } },
              select: { status: true },
            });
            if (batch?.status === 'COMPLETED') {
              return {
                totalRows: 0,
                blankEmailCount: 0,
                malformedEmailCount: 0,
                duplicateEmailCount: 0,
                csvParseErrorCount: 0,
                personalEmailDropCount: 0,
                domainMismatchDropCount: 0,
                remainingCount: 0,
              };
            }

            const existingRows = leads.length === 0
              ? []
              : await tx.lead.findMany({
                  where: {
                    campaignId: id,
                    sourceRowNumber: { in: leads.map((lead) => lead.sourceRowNumber) },
                  },
                  select: { sourceRowNumber: true },
                });
            const existingSourceRows = new Set(existingRows.map((lead) => lead.sourceRowNumber));
            const newLeads = leads.filter((lead) => !existingSourceRows.has(lead.sourceRowNumber));
            const emails = Array.from(new Set(
              newLeads.flatMap((lead) => lead.normalizedEmail ? [lead.normalizedEmail] : []),
            ));
            const existingEmailRows = emails.length === 0
              ? []
              : await tx.lead.findMany({
                  where: { campaignId: id, normalizedEmail: { in: emails } },
                  select: { normalizedEmail: true },
                });
            const existingEmails = new Set(
              existingEmailRows.flatMap((lead) => lead.normalizedEmail ? [lead.normalizedEmail] : []),
            );
            const seenEmailsInBatch = new Set<string>();
            let duplicateEmailCount = 0;
            const classifiedLeads = newLeads.map((lead) => {
              const email = lead.normalizedEmail;
              if (!email) return lead;

              const duplicate = existingEmails.has(email) || seenEmailsInBatch.has(email);
              seenEmailsInBatch.add(email);
              if (!duplicate) return lead;

              duplicateEmailCount += 1;
              return {
                ...lead,
                processingStatus: 'DROPPED' as const,
                dropReason: 'DUPLICATE_EMAIL' as const,
              };
            });

            if (classifiedLeads.length > 0) {
              const inserted = await tx.lead.createMany({ data: classifiedLeads, skipDuplicates: true });
              if (inserted.count !== classifiedLeads.length) {
                throw new Error(
                  `Expected to insert ${classifiedLeads.length} leads for campaign ${id}; inserted ${inserted.count}`,
                );
              }
            }

            const stats: ImportBatchStats = {
              totalRows: classifiedLeads.length,
              blankEmailCount: classifiedLeads.filter((lead) => lead.dropReason === 'BLANK_EMAIL').length,
              malformedEmailCount: classifiedLeads.filter((lead) => lead.dropReason === 'INVALID_EMAIL').length,
              duplicateEmailCount,
              csvParseErrorCount: classifiedLeads.filter((lead) => lead.dropReason === 'CSV_PARSE_ERROR').length,
              personalEmailDropCount: classifiedLeads.filter((lead) => lead.dropReason === 'PERSONAL_EMAIL').length,
              domainMismatchDropCount: classifiedLeads.filter((lead) => lead.dropReason === 'DOMAIN_MISMATCH').length,
              remainingCount: classifiedLeads.filter((lead) => lead.processingStatus === 'PREPROCESSED').length,
            };
            const increments = {
              totalImported: stats.totalRows,
              blankEmailCount: stats.blankEmailCount,
              malformedEmailCount: stats.malformedEmailCount,
              duplicateEmailCount: stats.duplicateEmailCount,
              csvParseErrorCount: stats.csvParseErrorCount,
              personalEmailDropCount: stats.personalEmailDropCount,
              domainMismatchDropCount: stats.domainMismatchDropCount,
              remainingAfterPreprocessing: stats.remainingCount,
            };
            const data: Prisma.CampaignUpdateInput = { currentStage: 'IMPORT', currentBatch: batchNumber };
            for (const [key, value] of Object.entries(increments)) {
              if (typeof value === 'number' && value !== 0) {
                (data as Record<string, unknown>)[key] = { increment: value };
              }
            }
            await tx.campaign.update({ where: { id }, data });
            await tx.campaignJob.upsert({
              where: { campaignId_stage_batchNumber: { campaignId: id, stage: 'IMPORT', batchNumber } },
              create: { campaignId: id, stage: 'IMPORT', batchNumber, status: 'COMPLETED', cursor, completedAt: new Date() },
              update: { status: 'COMPLETED', cursor, completedAt: new Date(), errorMessage: null },
            });
            return stats;
          },
          { maxWait: 10000, timeout: 30000 },
        );
      } catch (err) {
        const isWriteConflict =
          typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === 'P2034';
        if (!isWriteConflict || attempt >= maxAttempts) {
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
      }
    }
    throw new Error('Import batch retry loop exited unexpectedly');
  }

  async logEvent(params: {
    campaignId: string;
    leadId?: string;
    stage: JobStage;
    eventType: string;
    message: string;
    metadata?: Prisma.InputJsonValue;
  }): Promise<void> {
    await prisma.processingEvent.create({
      data: {
        campaignId: params.campaignId,
        leadId: params.leadId,
        stage: params.stage,
        eventType: params.eventType,
        message: params.message,
        metadata: params.metadata,
      },
    });
  }

  async getRecentEvents(campaignId: string, limit = 25) {
    return prisma.processingEvent.findMany({
      where: { campaignId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }
}

export const campaignRepository = new CampaignRepository();