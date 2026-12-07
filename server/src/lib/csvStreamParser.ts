import { parse } from 'csv-parse';
import { Readable } from 'node:stream';

export const MAX_CSV_RECORD_BYTES = 1024 * 1024;

export interface ParsedLeadRow {
  sourceRowNumber: number;
  rawData: Record<string, string>;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  companyName: string | null;
  companyDomain: string | null;
  jobTitle: string | null;
  companyDescription: string | null;
  industry: string | null;
  employeeCount: string | null;
  location: string | null;
  parseError?: string;
}

async function* boundedChunks(stream: Readable, chunkSize = 4096): AsyncGenerator<Buffer> {
  for await (const chunk of stream) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      yield bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
    }
  }
}

function pickField(row: Record<string, string>, candidates: string[]): string | null {
  const entries = Object.entries(row);
  for (const candidate of candidates) {
    const normalizedCandidate = candidate.toLowerCase().replace(/[\s_-]+/g, '');
    for (const [key, val] of entries) {
      const normalizedKey = key.trim().toLowerCase().replace(/[\s_-]+/g, '');
      if (normalizedKey === normalizedCandidate) {
        const trimmed = val?.trim();
        if (trimmed) return trimmed;
      }
    }
  }
  return null;
}

const EMAIL_HEADER_CANDIDATES = [
  'email',
  'email_address',
  'work_email',
  'business_email',
  'corporate_email',
  'contact_email',
  'lead_email',
  'person_email',
  'primary_email',
  'direct_email',
  'e-mail',
  'e-mail_address',
  'email_1',
  'emails',
  'mail',
  'email_id',
  'business_mail',
  'work_mail',
  'corporate_mail',
  'contact_mail',
  'lead_mail',
  'person_mail',
  'primary_mail',
  'direct_mail',
  'mail_address',
];

const EMAIL_VALUE_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const EMAIL_HEADER_EXCLUDED = [
  'status',
  'verified',
  'verification',
  'confidence',
  'type',
  'score',
  'bounce',
  'domain',
  'source',
  'mailing',
  'voicemail',
  'snailmail',
  'provider',
  'format',
  'pattern',
  'result',
  'state',
  'valid',
  'catchall',
  'deliverable',
  'flag',
  'host',
  'server',
  'mx',
  'sent',
  'open',
  'click',
  'unsubscribe',
];

function findMatchingHeaders(row: Record<string, string>, candidates: string[]): string[] {
  const entries = Object.keys(row);
  const matched: string[] = [];
  for (const candidate of candidates) {
    const normalizedCandidate = candidate.toLowerCase().replace(/[\s_-]+/g, '');
    for (const key of entries) {
      const normalizedKey = key.trim().toLowerCase().replace(/[\s_-]+/g, '');
      if (normalizedKey === normalizedCandidate && !matched.includes(key)) {
        matched.push(key);
      }
    }
  }
  return matched;
}

function pickEmailField(row: Record<string, string>): string | null {
  const candidateKeys = findMatchingHeaders(row, EMAIL_HEADER_CANDIDATES);

  // 1. Prefer an email-shaped value from known email headers
  for (const key of candidateKeys) {
    const trimmed = row[key]?.trim();
    if (trimmed && EMAIL_VALUE_REGEX.test(trimmed)) return trimmed;
  }

  // 2. Prefer an email-shaped value from any header mentioning "email" or "mail" (excluding metadata)
  for (const [key, val] of Object.entries(row)) {
    const normalizedKey = key.trim().toLowerCase().replace(/[\s_-]+/g, '');
    if (!normalizedKey.includes('email') && !normalizedKey.includes('mail')) continue;
    if (EMAIL_HEADER_EXCLUDED.some((suffix) => normalizedKey.includes(suffix))) continue;
    const trimmed = val?.trim();
    if (trimmed && EMAIL_VALUE_REGEX.test(trimmed)) return trimmed;
  }

  // 3. Dynamic value fallback: scan any non-excluded cell in the row for an email address
  for (const [key, val] of Object.entries(row)) {
    const normalizedKey = key.trim().toLowerCase().replace(/[\s_-]+/g, '');
    if (EMAIL_HEADER_EXCLUDED.some((suffix) => normalizedKey.includes(suffix))) continue;
    const trimmed = val?.trim();
    if (trimmed && EMAIL_VALUE_REGEX.test(trimmed)) {
      return trimmed;
    }
  }

  // 4. Fallback to raw non-empty value from known email headers (e.g. genuinely malformed email)
  for (const key of candidateKeys) {
    const trimmed = row[key]?.trim();
    if (trimmed) return trimmed;
  }

  return null;
}

export function mapCsvRecordToLead(
  rowNumber: number,
  record: Record<string, string>,
): ParsedLeadRow {
  const fullName = pickField(record, ['name', 'full_name', 'fullname', 'contact_name']);
  let firstName = pickField(record, ['first_name', 'firstname', 'first', 'given_name']);
  let lastName = pickField(record, ['last_name', 'lastname', 'last', 'surname', 'family_name']);

  if (!firstName && fullName) {
    const parts = fullName.split(/\s+/);
    firstName = parts[0] ?? null;
    if (!lastName && parts.length > 1) {
      lastName = parts.slice(1).join(' ');
    }
  }

  return {
    sourceRowNumber: rowNumber,
    rawData: record,
    firstName,
    lastName,
    email: pickEmailField(record),
    companyName: pickField(record, ['company', 'company_name', 'organization', 'account_name', 'org']),
    companyDomain: pickField(record, ['company_domain', 'domain', 'website', 'company_website', 'url']),
    jobTitle: pickField(record, ['job_title', 'title', 'role', 'position']),
    companyDescription: pickField(record, ['company_description', 'description', 'about', 'summary']),
    industry: pickField(record, ['industry', 'company_industry', 'sector', 'vertical']),
    employeeCount: pickField(record, ['employee_count', 'company_employee_count', 'employees', 'headcount', 'company_size', 'size']),
    location: pickField(record, ['location', 'company_location', 'country', 'city', 'region', 'hq']),
  };
}

/**
 * Streams a CSV from a Readable stream, yielding batches of rows.
 * Continues past malformed CSV rows and records them as parse errors.
 */
export async function streamCsvInBatches(
  stream: Readable,
  batchSize: number,
  onBatch: (rows: ParsedLeadRow[], batchNumber: number) => Promise<void>,
): Promise<{ totalRows: number; parseErrors: number }> {
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new Error('CSV batch size must be a positive integer');
  }

  let headers: string[] | null = null;
  let rowNumber = 0;
  let batchNumber = 0;
  let parseErrors = 0;
  let buffer: ParsedLeadRow[] = [];
  let flushPromise: Promise<void> | null = null;
  let flushError: unknown;

  const input = Readable.from(boundedChunks(stream), { objectMode: false, highWaterMark: 4096 });
  const parser = parse({
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
    relax_quotes: true,
    skip_records_with_error: true,
    trim: true,
    max_record_size: MAX_CSV_RECORD_BYTES,
  });
  input.pipe(parser);

  const flushFullBatches = (): void => {
    if (flushPromise || buffer.length < batchSize) return;
    parser.pause();
    input.pause();
    const currentFlush = (async () => {
      while (buffer.length >= batchSize) {
        const batch = buffer.splice(0, batchSize);
        await onBatch(batch, ++batchNumber);
      }
    })();
    flushPromise = currentFlush;

    const finishFlush = () => {
      if (flushPromise !== currentFlush) return;
      flushPromise = null;
      if (flushError !== undefined) return;
      if (buffer.length >= batchSize) {
        flushFullBatches();
      } else {
        parser.resume();
        input.resume();
      }
    };

    void currentFlush.then(
      finishFlush,
      (error: unknown) => {
        flushError = error;
        parser.destroy(error instanceof Error ? error : new Error(String(error)));
        input.destroy(error instanceof Error ? error : new Error(String(error)));
        finishFlush();
      },
    );
  };

  parser.on('skip', (err: Error) => {
    rowNumber += 1;
    parseErrors += 1;
    buffer.push({
      sourceRowNumber: rowNumber,
      rawData: { rawError: err.message },
      firstName: null,
      lastName: null,
      email: null,
      companyName: null,
      companyDomain: null,
      jobTitle: null,
      companyDescription: null,
      industry: null,
      employeeCount: null,
      location: null,
      parseError: err.message,
    });
    flushFullBatches();
  });

  parser.on('data', (rawRecord: string[]) => {
    const cells = rawRecord as string[];
    if (!headers) {
      headers = cells.map((h, idx) => h.trim() || `column_${idx + 1}`);
      return;
    }

    rowNumber += 1;
    const recordObj: Record<string, string> = {};
    for (let i = 0; i < headers.length; i += 1) {
      const key = headers[i] ?? `column_${i + 1}`;
      recordObj[key] = cells[i] ?? '';
    }

    if (cells.length > headers.length) {
      parseErrors += 1;
      buffer.push({
        ...mapCsvRecordToLead(rowNumber, recordObj),
        parseError: `Column count mismatch: expected ${headers.length}, got ${cells.length}`,
      });
    } else {
      buffer.push(mapCsvRecordToLead(rowNumber, recordObj));
    }

    flushFullBatches();
  });

  input.on('error', (error: Error) => parser.destroy(error));
  await new Promise<void>((resolve, reject) => {
    parser.once('end', resolve);
    parser.once('error', reject);
  });
  while (flushPromise) await flushPromise;
  if (flushError !== undefined) throw flushError;
  while (buffer.length > 0) {
    await onBatch(buffer.splice(0, batchSize), ++batchNumber);
  }

  return { totalRows: rowNumber, parseErrors };
}
