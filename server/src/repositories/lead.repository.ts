import type {
  DropReason,
  FitDecision,
  Lead,
  LeadProcessingStatus,
  Prisma,
} from '@prisma/client';
import { prisma } from '../lib/prisma.js';

export interface LeadListFilters {
  campaignId: string;
  cursor?: string;
  limit: number;
  search?: string;
  status?:
    | 'ALL'
    | 'QUALIFIED'
    | 'DROPPED'
    | 'COMPANY_FIT_PASSED'
    | 'COMPANY_FIT_REJECTED'
    | 'TITLE_FIT_PASSED'
    | 'TITLE_FIT_REJECTED'
    | 'PREPROCESSED';
  sort?: 'createdAt_desc' | 'createdAt_asc' | 'updatedAt_desc' | 'name_asc' | 'company_asc';
  includeTotal?: boolean;
}

export class LeadRepository {
  async findExistingSourceRowNumbers(campaignId: string, rowNumbers: number[]): Promise<Set<number>> {
    if (rowNumbers.length === 0) return new Set();
    const existing = await prisma.lead.findMany({
      where: { campaignId, sourceRowNumber: { in: rowNumbers } },
      select: { sourceRowNumber: true },
    });
    return new Set(existing.map((row) => row.sourceRowNumber));
  }

  async findExistingNormalizedEmails(campaignId: string, emails: string[]): Promise<Set<string>> {
    if (emails.length === 0) return new Set();
    const existing = await prisma.lead.findMany({
      where: {
        campaignId,
        normalizedEmail: { in: emails },
      },
      select: { normalizedEmail: true },
    });
    return new Set(existing.map((e) => e.normalizedEmail).filter((v): v is string => Boolean(v)));
  }

  async createMany(data: Prisma.LeadCreateManyInput[]): Promise<number> {
    if (data.length === 0) return 0;
    const result = await prisma.lead.createMany({ data, skipDuplicates: true });
    return result.count;
  }

  async findBatchForCompanyFit(campaignId: string, afterId: string | null, limit: number) {
    return prisma.lead.findMany({
      where: {
        campaignId,
        processingStatus: 'PREPROCESSED',
        companyFitDecision: null,
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
      orderBy: { id: 'asc' },
      take: limit,
      select: {
        id: true,
        companyName: true,
        companyDescription: true,
        industry: true,
        employeeCount: true,
        location: true,
      },
    });
  }

  async findCompanyFitIds(campaignId: string, afterId: string | null, limit: number): Promise<string[]> {
    const rows = await prisma.lead.findMany({
      where: {
        campaignId,
        processingStatus: 'PREPROCESSED',
        companyFitDecision: null,
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
      orderBy: { id: 'asc' },
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  async findCompanyFitByIds(campaignId: string, leadIds: string[]) {
    if (leadIds.length === 0) return [];
    const rows = await prisma.lead.findMany({
      where: {
        campaignId,
        id: { in: leadIds },
        processingStatus: 'PREPROCESSED',
        companyFitDecision: null,
      },
      select: {
        id: true,
        companyName: true,
        companyDescription: true,
        industry: true,
        employeeCount: true,
        location: true,
      },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return leadIds.flatMap((id) => byId.get(id) ? [byId.get(id)!] : []);
  }

  async findBatchForTitleFit(campaignId: string, afterId: string | null, limit: number) {
    return prisma.lead.findMany({
      where: {
        campaignId,
        processingStatus: 'COMPANY_FIT_PASSED',
        companyFitDecision: 'fit',
        titleFitDecision: null,
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
      orderBy: { id: 'asc' },
      take: limit,
      select: {
        id: true,
        jobTitle: true,
        companyName: true,
        industry: true,
      },
    });
  }

  async findTitleFitIds(campaignId: string, afterId: string | null, limit: number): Promise<string[]> {
    const rows = await prisma.lead.findMany({
      where: {
        campaignId,
        processingStatus: 'COMPANY_FIT_PASSED',
        companyFitDecision: 'fit',
        titleFitDecision: null,
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
      orderBy: { id: 'asc' },
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  async findTitleFitByIds(campaignId: string, leadIds: string[]) {
    if (leadIds.length === 0) return [];
    const rows = await prisma.lead.findMany({
      where: {
        campaignId,
        id: { in: leadIds },
        processingStatus: 'COMPANY_FIT_PASSED',
        companyFitDecision: 'fit',
        titleFitDecision: null,
      },
      select: {
        id: true,
        jobTitle: true,
        companyName: true,
        industry: true,
      },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return leadIds.flatMap((id) => byId.get(id) ? [byId.get(id)!] : []);
  }

  async findBatchForPostProcessing(campaignId: string, afterId: string | null, limit: number) {
    return prisma.lead.findMany({
      where: {
        campaignId,
        processingStatus: 'TITLE_FIT_PASSED',
        titleFitDecision: 'fit',
        isQualified: false,
        dropReason: null,
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
      orderBy: { id: 'asc' },
      take: limit,
      select: {
        id: true,
        emailDomain: true,
        firstName: true,
        lastName: true,
        normalizedName: true,
        companyName: true,
        companyDomain: true,
      },
    });
  }

  async countByStatus(campaignId: string, processingStatus: LeadProcessingStatus): Promise<number> {
    return prisma.lead.count({ where: { campaignId, processingStatus } });
  }

  async updateCompanyFitBatch(
    updates: Array<{
      id: string;
      decision: FitDecision;
      reason: string;
      processingStatus: LeadProcessingStatus;
      dropReason: DropReason | null;
    }>,
  ): Promise<void> {
    await prisma.$transaction(
      updates.map((u) =>
        prisma.lead.update({
          where: { id: u.id },
          data: {
            companyFitDecision: u.decision,
            companyFitReason: u.reason,
            processingStatus: u.processingStatus,
            dropReason: u.dropReason,
          },
        }),
      ),
    );
  }

  async updateTitleFitBatch(
    updates: Array<{
      id: string;
      decision: FitDecision;
      reason: string;
      processingStatus: LeadProcessingStatus;
      dropReason: DropReason | null;
    }>,
  ): Promise<void> {
    await prisma.$transaction(
      updates.map((u) =>
        prisma.lead.update({
          where: { id: u.id },
          data: {
            titleFitDecision: u.decision,
            titleFitReason: u.reason,
            processingStatus: u.processingStatus,
            dropReason: u.dropReason,
          },
        }),
      ),
    );
  }

  async updatePostProcessingBatch(
    updates: Array<{
      id: string;
      normalizedName: string;
      normalizedCompanyName: string;
      processingStatus: LeadProcessingStatus;
      dropReason: DropReason | null;
      isQualified: boolean;
    }>,
  ): Promise<void> {
    await prisma.$transaction(
      updates.map((u) =>
        prisma.lead.update({
          where: { id: u.id },
          data: {
            normalizedName: u.normalizedName,
            normalizedCompanyName: u.normalizedCompanyName,
            processingStatus: u.processingStatus,
            dropReason: u.dropReason,
            isQualified: u.isQualified,
          },
        }),
      ),
    );
  }

  private buildLeadWhere(filters: {
    campaignId: string;
    status?: LeadListFilters['status'];
    search?: string;
  }): Prisma.LeadWhereInput {
    const where: Prisma.LeadWhereInput = {
      campaignId: filters.campaignId,
    };

    if (filters.status && filters.status !== 'ALL') {
      if (filters.status === 'QUALIFIED') {
        where.isQualified = true;
      } else {
        where.processingStatus = filters.status;
      }
    }

    if (filters.search) {
      where.OR = [
        { normalizedName: { contains: filters.search, mode: 'insensitive' } },
        { firstName: { contains: filters.search, mode: 'insensitive' } },
        { lastName: { contains: filters.search, mode: 'insensitive' } },
        { normalizedEmail: { contains: filters.search, mode: 'insensitive' } },
        { companyName: { contains: filters.search, mode: 'insensitive' } },
        { normalizedCompanyName: { contains: filters.search, mode: 'insensitive' } },
        { jobTitle: { contains: filters.search, mode: 'insensitive' } },
      ];
    }

    return where;
  }

  async listLeads(filters: LeadListFilters): Promise<{
    items: Lead[];
    nextCursor: string | null;
    totalMatching: number | null;
  }> {
    const where = this.buildLeadWhere(filters);

    const orderBy: Prisma.LeadOrderByWithRelationInput[] = (() => {
      switch (filters.sort) {
        case 'createdAt_asc':
          return [{ createdAt: 'asc' }, { id: 'asc' }];
        case 'createdAt_desc':
          return [{ createdAt: 'desc' }, { id: 'desc' }];
        case 'name_asc':
          return [{ normalizedName: 'asc' }, { id: 'asc' }];
        case 'company_asc':
          return [{ normalizedCompanyName: 'asc' }, { id: 'asc' }];
        case 'updatedAt_desc':
        default:
          return [{ updatedAt: 'desc' }, { id: 'desc' }];
      }
    })();

    const [rows, totalMatching] = await Promise.all([
      prisma.lead.findMany({
        where,
        take: filters.limit + 1,
        ...(filters.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
        orderBy,
      }),
      filters.includeTotal === false
        ? Promise.resolve(null)
        : prisma.lead.count({ where }),
    ]);

    const hasMore = rows.length > filters.limit;
    const items = hasMore ? rows.slice(0, filters.limit) : rows;
    const nextCursor = hasMore ? items[items.length - 1]?.id ?? null : null;

    return { items, nextCursor, totalMatching };
  }

  async findQualifiedBatchForExport(
    campaignId: string,
    afterId: string | null,
    limit: number,
    filters?: { status?: LeadListFilters['status']; search?: string },
  ) {
    const status = filters?.status ?? 'QUALIFIED';
    const where = this.buildLeadWhere({
      campaignId,
      status,
      search: filters?.search,
    });
    if (afterId) {
      where.id = { gt: afterId };
    }

    return prisma.lead.findMany({
      where,
      orderBy: { id: 'asc' },
      take: limit,
      select: {
        id: true,
        normalizedName: true,
        firstName: true,
        lastName: true,
        normalizedEmail: true,
        email: true,
        normalizedCompanyName: true,
        companyName: true,
        jobTitle: true,
        industry: true,
        employeeCount: true,
        location: true,
        processingStatus: true,
        dropReason: true,
        companyFitDecision: true,
        companyFitReason: true,
        titleFitDecision: true,
        titleFitReason: true,
        updatedAt: true,
      },
    });
  }
}

export const leadRepository = new LeadRepository();
