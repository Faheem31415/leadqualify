import type { Export, ExportStatus } from '@prisma/client';
import { prisma } from '../lib/prisma.js';

export class ExportRepository {
  async create(campaignId: string): Promise<Export> {
    return prisma.export.create({
      data: {
        campaignId,
        status: 'queued',
      },
    });
  }

  async findById(id: string): Promise<Export | null> {
    return prisma.export.findUnique({ where: { id } });
  }

  async updateStatus(
    id: string,
    data: {
      status: ExportStatus;
      fileKey?: string;
      fileUrl?: string;
      rowCount?: number;
      expiresAt?: Date;
      errorMessage?: string | null;
    },
  ): Promise<Export> {
    return prisma.export.update({
      where: { id },
      data,
    });
  }

  async listByCampaign(campaignId: string): Promise<Export[]> {
    return prisma.export.findMany({
      where: { campaignId },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
  }
}

export const exportRepository = new ExportRepository();
