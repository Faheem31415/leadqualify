import { describe, expect, it, vi } from 'vitest';
import type { ParsedLeadRow } from '../lib/csvStreamParser.js';
import { env } from '../lib/env.js';

const persistImportBatchMock = vi.hoisted(() => vi.fn());

vi.mock('../repositories/campaign.repository.js', () => ({
  campaignRepository: {
    persistImportBatch: persistImportBatchMock,
  },
}));

vi.mock('../repositories/lead.repository.js', () => ({
  leadRepository: {},
}));

import { extractIcpPdfText, getLlmJobPageSize, processImportBatchRows } from './qualification.workers.js';

describe('ICP PDF extraction validation', () => {
  it('rejects empty buffers', async () => {
    await expect(extractIcpPdfText(Buffer.alloc(0))).rejects.toThrow(/empty/i);
  });

  it('rejects non-PDF files', async () => {
    await expect(extractIcpPdfText(Buffer.from('not a pdf document'))).rejects.toThrow(/not a valid PDF/i);
  });

  it('rejects PDFs with insufficient selectable text', async () => {
    const minimalPdf = Buffer.from(
      '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF',
      'utf8',
    );
    await expect(extractIcpPdfText(minimalPdf)).rejects.toThrow(
      /Could not read|too little selectable text/i,
    );
  });
});

describe('Import batch idempotency & crash recovery', () => {
  it('passes a bounded batch to the transactional repository and returns its committed counters', async () => {
    const expectedStats = {
      totalRows: 2,
      blankEmailCount: 0,
      malformedEmailCount: 0,
      duplicateEmailCount: 1,
      csvParseErrorCount: 0,
      personalEmailDropCount: 0,
      domainMismatchDropCount: 0,
      remainingCount: 1,
    };
    persistImportBatchMock.mockResolvedValueOnce(expectedStats);

    const rows: ParsedLeadRow[] = [
      {
        sourceRowNumber: 1,
        rawData: {},
        firstName: 'Alice',
        lastName: 'One',
        email: 'alice@acme.com',
        companyName: 'Acme',
        companyDomain: 'acme.com',
        jobTitle: 'VP Sales',
        companyDescription: null,
        industry: 'SaaS',
        employeeCount: '100',
        location: 'US',
      },
      {
        sourceRowNumber: 2,
        rawData: {},
        firstName: 'Bob',
        lastName: 'Two',
        email: 'ALICE@ACME.COM',
        companyName: 'Acme',
        companyDomain: 'acme.com',
        jobTitle: 'CTO',
        companyDescription: null,
        industry: 'SaaS',
        employeeCount: '100',
        location: 'US',
      },
    ];

    const stats = await processImportBatchRows('camp_crash_1', rows, {
      batchNumber: 1,
      cursor: '2',
    });

    expect(stats).toEqual(expectedStats);
    expect(persistImportBatchMock).toHaveBeenCalledTimes(1);
    expect(persistImportBatchMock).toHaveBeenCalledWith(
      'camp_crash_1',
      1,
      expect.arrayContaining([
        expect.objectContaining({ sourceRowNumber: 1, normalizedEmail: 'alice@acme.com' }),
        expect.objectContaining({ sourceRowNumber: 2, normalizedEmail: 'alice@acme.com' }),
      ]),
      '2',
    );
  });

  it('drops personal emails and domain mismatches during import preprocessing before LLM stages', async () => {
    persistImportBatchMock.mockResolvedValueOnce({
      totalRows: 3,
      blankEmailCount: 0,
      malformedEmailCount: 0,
      duplicateEmailCount: 0,
      csvParseErrorCount: 0,
      personalEmailDropCount: 1,
      domainMismatchDropCount: 1,
      remainingCount: 1,
    });

    const rows: ParsedLeadRow[] = [
      {
        sourceRowNumber: 1,
        rawData: {},
        firstName: 'Alice',
        lastName: 'One',
        email: 'alice@gmail.com',
        companyName: 'Acme',
        companyDomain: 'acme.com',
        jobTitle: 'VP Sales',
        companyDescription: null,
        industry: 'SaaS',
        employeeCount: '100',
        location: 'US',
      },
      {
        sourceRowNumber: 2,
        rawData: {},
        firstName: 'Bob',
        lastName: 'Two',
        email: 'bob@otherco.com',
        companyName: 'Acme',
        companyDomain: 'acme.com',
        jobTitle: 'CTO',
        companyDescription: null,
        industry: 'SaaS',
        employeeCount: '100',
        location: 'US',
      },
      {
        sourceRowNumber: 3,
        rawData: {},
        firstName: 'Carol',
        lastName: 'Three',
        email: 'carol@acme.com',
        companyName: 'Acme',
        companyDomain: 'acme.com',
        jobTitle: 'CMO',
        companyDescription: null,
        industry: 'SaaS',
        employeeCount: '100',
        location: 'US',
      },
    ];

    await processImportBatchRows('camp_pre_1', rows, { batchNumber: 1, cursor: '3' });

    expect(persistImportBatchMock).toHaveBeenCalledWith(
      'camp_pre_1',
      1,
      [
        expect.objectContaining({ sourceRowNumber: 1, processingStatus: 'DROPPED', dropReason: 'PERSONAL_EMAIL' }),
        expect.objectContaining({ sourceRowNumber: 2, processingStatus: 'DROPPED', dropReason: 'DOMAIN_MISMATCH' }),
        expect.objectContaining({ sourceRowNumber: 3, processingStatus: 'PREPROCESSED', dropReason: null }),
      ],
      '3',
    );
  });
});


describe('LLM queue batch sizing', () => {
  it('caps a stale large LLM_PAGE_SIZE to one provider request worth of leads', () => {
    const previousPageSize = env.LLM_PAGE_SIZE;
    const previousBatchSize = env.BATCH_SIZE_LLM;
    try {
      env.LLM_PAGE_SIZE = 1000;
      env.BATCH_SIZE_LLM = 1000;
      expect(getLlmJobPageSize()).toBe(25);
    } finally {
      env.LLM_PAGE_SIZE = previousPageSize;
      env.BATCH_SIZE_LLM = previousBatchSize;
    }
  });
});