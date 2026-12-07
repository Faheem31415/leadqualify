import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { MAX_CSV_RECORD_BYTES, streamCsvInBatches, type ParsedLeadRow } from './csvStreamParser.js';

describe('CSV streaming parser', () => {
  it('continues processing valid rows after encountering malformed CSV rows', async () => {
    const csvContent = [
      'first_name,last_name,email,company,job_title',
      'Alice,Smith,alice@acme.com,Acme Inc,VP Sales',
      'Broken,Row,extra@col.com,BadCo,CTO,EXTRA_UNEXPECTED_COLUMN',
      'Bob,Jones,bob@globex.io,Globex LLC,Director of Revenue',
    ].join('\n');

    const batches: ParsedLeadRow[][] = [];
    const result = await streamCsvInBatches(Readable.from([csvContent]), 2, async (rows) => {
      batches.push(rows);
    });

    expect(result.totalRows).toBe(3);
    expect(result.parseErrors).toBe(1);
    const allRows = batches.flat();
    expect(allRows).toHaveLength(3);
    expect(allRows[0]?.email).toBe('alice@acme.com');
    expect(allRows[1]?.parseError).toBeDefined();
    expect(allRows[2]?.email).toBe('bob@globex.io');
  });

  it('maps alternative email headers and falls back when primary email column is blank', async () => {
    const csvContent = [
      'First Name,Email,Business Email,Prospect Email,Company Industry,Company Employee Count,Company Location',
      'Alice,,alice@acme.com,,SaaS,120,US',
      'Bob,,,bob@globex.io,Consulting,80,UK',
    ].join('\n');

    const batches: ParsedLeadRow[][] = [];
    await streamCsvInBatches(Readable.from([csvContent]), 10, async (rows) => {
      batches.push(rows);
    });

    const rows = batches.flat();
    expect(rows).toHaveLength(2);
    expect(rows[0]?.email).toBe('alice@acme.com');
    expect(rows[0]?.industry).toBe('SaaS');
    expect(rows[0]?.employeeCount).toBe('120');
    expect(rows[0]?.location).toBe('US');
    expect(rows[1]?.email).toBe('bob@globex.io');
  });

  it('dynamically detects emails from arbitrary column names like Business Mail or Contact Info', async () => {
    const csvContent = [
      'Full Name,Business Mail,Contact Info,Mailing Address,Company',
      'Alice Smith,alice@acme.com,,123 Main St,Acme Inc',
      'Bob Jones,,bob@globex.io,456 Oak Ave,Globex LLC',
    ].join('\n');

    const batches: ParsedLeadRow[][] = [];
    await streamCsvInBatches(Readable.from([csvContent]), 10, async (rows) => {
      batches.push(rows);
    });

    const rows = batches.flat();
    expect(rows).toHaveLength(2);
    expect(rows[0]?.email).toBe('alice@acme.com');
    expect(rows[1]?.email).toBe('bob@globex.io');
  });

  it('skips non-email placeholder or metadata values like Email Provider when another column has the real email', async () => {
    const csvContent = [
      'Full Name,Email,Email Provider,Work Mail',
      'Alice Smith,N/A,Google,alice@acme.com',
      'Bob Jones,not-an-email,Microsoft,',
    ].join('\n');

    const batches: ParsedLeadRow[][] = [];
    await streamCsvInBatches(Readable.from([csvContent]), 10, async (rows) => {
      batches.push(rows);
    });

    const rows = batches.flat();
    expect(rows).toHaveLength(2);
    expect(rows[0]?.email).toBe('alice@acme.com');
    expect(rows[1]?.email).toBe('not-an-email');
  });

  it('flushes malformed rows in configured-size batches and preserves their row numbers', async () => {
    const records = Array.from({ length: 1_003 }, (_, index) =>
      `Lead ${index},lead${index}@example.com,extra`,
    );
    const input = ['name,email', ...records].join('\n');
    const batchSizes: number[] = [];
    const sourceRowNumbers: number[] = [];

    const result = await streamCsvInBatches(
      Readable.from([input]),
      37,
      async (rows) => {
        batchSizes.push(rows.length);
        sourceRowNumbers.push(...rows.map((row) => row.sourceRowNumber));
      },
    );

    expect(result.totalRows).toBe(1_003);
    expect(result.parseErrors).toBe(1_003);
    expect(Math.max(...batchSizes)).toBeLessThanOrEqual(37);
    expect(sourceRowNumbers).toEqual(Array.from({ length: 1_003 }, (_, index) => index + 1));
  });

  it('bounds parser memory for an oversized unterminated quoted record', async () => {
    const input = [
      'name,email',
      'Alice,alice@example.com',
      `"${'x'.repeat(MAX_CSV_RECORD_BYTES + 1)}`,
    ].join('\n');
    const batches: ParsedLeadRow[][] = [];

    const result = await streamCsvInBatches(Readable.from([input]), 1, async (rows) => {
      batches.push(rows);
    });

    expect(result.parseErrors).toBe(1);
    expect(result.totalRows).toBe(2);
    expect(batches.every((batch) => batch.length <= 1)).toBe(true);
    expect(batches.flat().map((row) => row.sourceRowNumber)).toEqual([1, 2]);
    expect(batches.flat()[1]?.parseError).toContain('Quote Not Closed');
  });
});
