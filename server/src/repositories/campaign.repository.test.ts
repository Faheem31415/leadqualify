import { beforeEach, describe, expect, it, vi } from 'vitest';

const transactionMock = vi.hoisted(() => vi.fn());

vi.mock('../lib/prisma.js', () => ({
  prisma: {
    $transaction: transactionMock,
  },
}));

import type { Prisma } from '@prisma/client';
import { campaignRepository } from './campaign.repository.js';

function makeTransactionClient() {
  return {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'camp_1' }]),
    $executeRaw: vi.fn().mockResolvedValue(1),
    campaign: { update: vi.fn().mockResolvedValue({}) },
    lead: {
      findMany: vi.fn().mockResolvedValue([]),
      createMany: vi.fn().mockImplementation(async ({ data }: { data: unknown[] }) => ({ count: data.length })),
    },
    campaignJob: {
      findUnique: vi.fn().mockResolvedValue({ status: 'RUNNING' }),
      upsert: vi.fn().mockResolvedValue({}),
    },
  };
}

function importLead(
  sourceRowNumber: number,
  email: string | null,
  normalizedEmail: string | null,
  processingStatus: 'PREPROCESSED' | 'DROPPED' = 'PREPROCESSED',
  dropReason: 'BLANK_EMAIL' | 'INVALID_EMAIL' | 'CSV_PARSE_ERROR' | null = null,
): Prisma.LeadCreateManyInput {
  return {
    campaignId: 'camp_1',
    sourceRowNumber,
    rawData: { email: email ?? '' },
    firstName: null,
    lastName: null,
    normalizedName: null,
    email,
    normalizedEmail,
    emailDomain: null,
    companyName: null,
    normalizedCompanyName: null,
    companyDomain: null,
    jobTitle: null,
    companyDescription: null,
    industry: null,
    employeeCount: null,
    location: null,
    processingStatus,
    dropReason,
  };
}

describe('replay-safe campaign stage and import batches', () => {
  beforeEach(() => {
    transactionMock.mockReset();
  });


  it('does not update leads or counters when a stage batch is already completed', async () => {
    const tx = makeTransactionClient();
    tx.campaignJob.findUnique.mockResolvedValue({ status: 'COMPLETED' });
    transactionMock.mockImplementation(async (callback: (tx: unknown) => unknown) => callback(tx));

    const applied = await campaignRepository.persistStageBatch({
      campaignId: 'camp_1',
      stage: 'POST_PROCESSING',
      batchNumber: 7,
      cursor: 'lead_7',
      updates: [{
        id: 'lead_1',
        normalizedName: 'Alice',
        normalizedCompanyName: 'Acme',
        processingStatus: 'QUALIFIED',
        dropReason: null,
        isQualified: true,
      }],
      increments: { finalQualifiedCount: 1 },
    });

    expect(applied).toBe(false);
    expect(tx.$executeRaw).not.toHaveBeenCalled();
    expect(tx.campaign.update).not.toHaveBeenCalled();
    expect(tx.campaignJob.upsert).not.toHaveBeenCalled();
  });

  it('persists import rows, duplicate statuses, counters, and checkpoint atomically', async () => {
    const tx = makeTransactionClient();
    tx.lead.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ normalizedEmail: 'prior@acme.com' }]);
    transactionMock.mockImplementation(async (callback: (tx: unknown) => unknown) => callback(tx));

    const result = await campaignRepository.persistImportBatch(
      'camp_1',
      1,
      [
        importLead(1, 'prior@acme.com', 'prior@acme.com'),
        importLead(2, 'new@acme.com', 'new@acme.com'),
        importLead(3, 'NEW@ACME.COM', 'new@acme.com'),
        importLead(4, '', null, 'DROPPED', 'BLANK_EMAIL'),
        importLead(5, 'not-an-email', null, 'DROPPED', 'INVALID_EMAIL'),
        importLead(6, null, null, 'DROPPED', 'CSV_PARSE_ERROR'),
      ],
      '6',
    );

    expect(result).toEqual({
      totalRows: 6,
      blankEmailCount: 1,
      malformedEmailCount: 1,
      duplicateEmailCount: 2,
      csvParseErrorCount: 1,
      personalEmailDropCount: 0,
      domainMismatchDropCount: 0,
      remainingCount: 1,
    });
    const inserted = tx.lead.createMany.mock.calls[0]?.[0].data;
    expect(inserted).toHaveLength(6);
    expect(inserted[0]).toMatchObject({ processingStatus: 'DROPPED', dropReason: 'DUPLICATE_EMAIL' });
    expect(inserted[1]).toMatchObject({ processingStatus: 'PREPROCESSED', dropReason: null });
    expect(inserted[2]).toMatchObject({ processingStatus: 'DROPPED', dropReason: 'DUPLICATE_EMAIL' });
    expect(tx.campaign.update).toHaveBeenCalledWith({
      where: { id: 'camp_1' },
      data: expect.objectContaining({
        totalImported: { increment: 6 },
        duplicateEmailCount: { increment: 2 },
        remainingAfterPreprocessing: { increment: 1 },
      }),
    });
    expect(tx.campaignJob.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ status: 'COMPLETED', cursor: '6' }),
      update: expect.objectContaining({ status: 'COMPLETED', cursor: '6' }),
    }));
  });

  it('skips counter and checkpoint writes when lead insertion fails', async () => {
    const tx = makeTransactionClient();
    tx.lead.createMany.mockRejectedValue(new Error('database unavailable'));
    transactionMock.mockImplementation(async (callback: (tx: unknown) => unknown) => callback(tx));

    await expect(campaignRepository.persistImportBatch(
      'camp_1',
      1,
      [importLead(1, 'alice@acme.com', 'alice@acme.com')],
      '1',
    )).rejects.toThrow('database unavailable');

    expect(tx.campaign.update).not.toHaveBeenCalled();
    expect(tx.campaignJob.upsert).not.toHaveBeenCalled();
  });

  it('updates stage leads with one bulk statement and rejects incomplete ownership matches', async () => {
    const tx = makeTransactionClient();
    tx.lead.findMany.mockResolvedValueOnce([{ id: 'lead_1' }, { id: 'lead_2' }]);
    tx.$executeRaw.mockResolvedValueOnce(2);
    transactionMock.mockImplementation(async (callback: (tx: unknown) => unknown) => callback(tx));

    await campaignRepository.persistStageBatch({
      campaignId: 'camp_1',
      stage: 'COMPANY_FIT',
      batchNumber: 1,
      cursor: 'lead_2',
      updates: [
        { id: 'lead_1', decision: 'fit', reason: 'match', processingStatus: 'COMPANY_FIT_PASSED', dropReason: null },
        { id: 'lead_2', decision: 'no_fit', reason: 'miss', processingStatus: 'COMPANY_FIT_REJECTED', dropReason: 'COMPANY_NO_FIT' },
      ],
      increments: { companyFitCount: 1, companyNoFitCount: 1 },
    });

    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.campaign.update).toHaveBeenCalledTimes(1);

    const incompleteTx = makeTransactionClient();
    incompleteTx.lead.findMany.mockResolvedValueOnce([{ id: 'lead_1' }, { id: 'lead_2' }]);
    incompleteTx.$executeRaw.mockResolvedValueOnce(1);
    transactionMock.mockImplementation(async (callback: (tx: unknown) => unknown) => callback(incompleteTx));

    await expect(campaignRepository.persistStageBatch({
      campaignId: 'camp_1',
      stage: 'COMPANY_FIT',
      batchNumber: 2,
      cursor: 'lead_2',
      updates: [
        { id: 'lead_1', decision: 'fit', reason: 'match', processingStatus: 'COMPANY_FIT_PASSED', dropReason: null },
        { id: 'lead_2', decision: 'no_fit', reason: 'miss', processingStatus: 'COMPANY_FIT_REJECTED', dropReason: 'COMPANY_NO_FIT' },
      ],
      increments: { companyFitCount: 1, companyNoFitCount: 1 },
    })).rejects.toThrow(/Expected to update 2 leads/);
    expect(incompleteTx.campaign.update).not.toHaveBeenCalled();
    expect(incompleteTx.campaignJob.upsert).not.toHaveBeenCalled();
  });

  it('increments only counters for leads that have not already completed the stage', async () => {
    const tx = makeTransactionClient();
    // Another retried/overlapping batch already committed lead_1; only lead_2 is eligible.
    tx.lead.findMany.mockResolvedValueOnce([{ id: 'lead_2' }]);
    tx.$executeRaw.mockResolvedValueOnce(1);
    transactionMock.mockImplementation(async (callback: (tx: unknown) => unknown) => callback(tx));

    await campaignRepository.persistStageBatch({
      campaignId: 'camp_1',
      stage: 'COMPANY_FIT',
      batchNumber: 8,
      cursor: 'lead_2',
      updates: [
        { id: 'lead_1', decision: 'fit', reason: 'match', processingStatus: 'COMPANY_FIT_PASSED', dropReason: null },
        { id: 'lead_2', decision: 'no_fit', reason: 'miss', processingStatus: 'COMPANY_FIT_REJECTED', dropReason: 'COMPANY_NO_FIT' },
      ],
      // Values supplied by the worker are intentionally ignored; repository derives
      // counters from the rows it actually updates while holding the campaign lock.
      increments: { companyFitCount: 1, companyNoFitCount: 1 },
    });

    expect(tx.campaign.update).toHaveBeenCalledTimes(1);
    const campaignUpdate = tx.campaign.update.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(campaignUpdate.data).toMatchObject({
      companyNoFitCount: { increment: 1 },
    });
    expect(campaignUpdate.data).not.toHaveProperty('companyFitCount');
  });

  it('counts only newly processed leads for post-processing progress', async () => {
    const tx = makeTransactionClient();
    tx.lead.findMany.mockResolvedValueOnce([{ id: 'lead_1' }, { id: 'lead_2' }]);
    tx.$executeRaw.mockResolvedValueOnce(2);
    transactionMock.mockImplementation(async (callback: (tx: unknown) => unknown) => callback(tx));

    await campaignRepository.persistStageBatch({
      campaignId: 'camp_1',
      stage: 'POST_PROCESSING',
      batchNumber: 1,
      cursor: 'lead_2',
      updates: [
        {
          id: 'lead_1',
          normalizedName: 'Alice',
          normalizedCompanyName: 'Acme',
          processingStatus: 'QUALIFIED',
          dropReason: null,
          isQualified: true,
        },
        {
          id: 'lead_2',
          normalizedName: 'Bob',
          normalizedCompanyName: 'Globex',
          processingStatus: 'DROPPED',
          dropReason: 'DOMAIN_MISMATCH',
          isQualified: false,
        },
      ],
      increments: { finalQualifiedCount: 1, domainMismatchDropCount: 1 },
    });

    const campaignUpdate = tx.campaign.update.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(campaignUpdate.data).toMatchObject({
      postProcessingProcessedCount: { increment: 2 },
      finalQualifiedCount: { increment: 1 },
      domainMismatchDropCount: { increment: 1 },
    });
  });

});
