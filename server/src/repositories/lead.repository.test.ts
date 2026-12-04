import { beforeEach, describe, expect, it, vi } from 'vitest';

const prismaMock = vi.hoisted(() => ({
  lead: {
    findMany: vi.fn(),
    count: vi.fn(),
  },
}));

vi.mock('../lib/prisma.js', () => ({ prisma: prismaMock }));

import { LeadRepository } from './lead.repository.js';

describe('lead list and export query bounds', () => {
  const repository = new LeadRepository();

  beforeEach(() => {
    prismaMock.lead.findMany.mockReset().mockResolvedValue([]);
    prismaMock.lead.count.mockReset().mockResolvedValue(17);
  });

  it('keeps exact counts by default but skips recounting when a cursor page opts out', async () => {
    const firstPage = await repository.listLeads({
      campaignId: 'camp_1',
      limit: 50,
    });
    expect(firstPage.totalMatching).toBe(17);
    expect(prismaMock.lead.count).toHaveBeenCalledTimes(1);

    prismaMock.lead.count.mockClear();
    const nextPage = await repository.listLeads({
      campaignId: 'camp_1',
      limit: 50,
      cursor: 'lead_50',
      includeTotal: false,
    });

    expect(nextPage.totalMatching).toBeNull();
    expect(prismaMock.lead.count).not.toHaveBeenCalled();
    expect(prismaMock.lead.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        take: 51,
        cursor: { id: 'lead_50' },
        skip: 1,
      }),
    );
  });

  it('selects only the columns required to export each keyset page', async () => {
    await repository.findQualifiedBatchForExport('camp_1', 'lead_500', 500);

    expect(prismaMock.lead.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          campaignId: 'camp_1',
          isQualified: true,
          id: { gt: 'lead_500' },
        }),
        take: 500,
        orderBy: { id: 'asc' },
        select: expect.objectContaining({
          id: true,
          titleFitReason: true,
          updatedAt: true,
        }),
      }),
    );
    expect(prismaMock.lead.findMany.mock.calls[0]?.[0]).not.toHaveProperty('select.rawData');
  });
});
