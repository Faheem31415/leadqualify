import dotenv from 'dotenv';

dotenv.config({ path: '../.env' });

if (process.env.RUN_LARGE_DATASET_LOAD_TEST !== '1') {
  throw new Error('Set RUN_LARGE_DATASET_LOAD_TEST=1 to create and remove a temporary 100k-lead campaign.');
}

const rowArgument = process.argv.find((argument) => argument.startsWith('--rows='));
const rowsToCreate = Number(rowArgument?.split('=')[1] ?? 100_000);
if (!Number.isSafeInteger(rowsToCreate) || rowsToCreate < 1) {
  throw new Error('--rows must be a positive safe integer');
}

const { prisma } = await import('../src/lib/prisma.js');
const { leadRepository } = await import('../src/repositories/lead.repository.js');
const batchSize = 1_000;
let campaignId: string | undefined;
let peakRssBytes = process.memoryUsage().rss;
const memorySampler = setInterval(() => {
  peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);
}, 25);
memorySampler.unref();
const startedAt = performance.now();

try {
  const campaign = await prisma.campaign.create({
    data: {
      name: `Temporary 100k load test ${new Date().toISOString()}`,
      organizationId: 'load_test',
    },
    select: { id: true },
  });
  campaignId = campaign.id;

  for (let start = 0; start < rowsToCreate; start += batchSize) {
    const end = Math.min(start + batchSize, rowsToCreate);
    const data = Array.from({ length: end - start }, (_, offset) => {
      const index = start + offset + 1;
      const name = `Lead ${String(index).padStart(6, '0')}`;
      const company = `Example Company ${index % 1_000}`;
      return {
        campaignId: campaign.id,
        sourceRowNumber: index,
        rawData: { first_name: name, email: `lead${index}@example.test` },
        firstName: name,
        normalizedName: name,
        email: `lead${index}@example.test`,
        normalizedEmail: `lead${index}@example.test`,
        emailDomain: 'example.test',
        companyName: company,
        normalizedCompanyName: company,
        processingStatus: 'QUALIFIED' as const,
        isQualified: true,
      };
    });
    await prisma.lead.createMany({ data });
    peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);
  }

  let cursor: string | undefined;
  let listedRows = 0;
  let firstPage = true;
  do {
    const page = await leadRepository.listLeads({
      campaignId: campaign.id,
      limit: 500,
      sort: 'createdAt_desc',
      status: 'QUALIFIED',
      cursor,
      includeTotal: firstPage,
    });
    listedRows += page.items.length;
    cursor = page.nextCursor ?? undefined;
    if (firstPage && page.totalMatching !== rowsToCreate) {
      throw new Error(`Expected ${rowsToCreate} matches, found ${page.totalMatching}`);
    }
    firstPage = false;
    peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);
  } while (cursor);

  const searchStart = performance.now();
  const searchPage = await leadRepository.listLeads({
    campaignId: campaign.id,
    limit: 50,
    search: `Lead ${String(rowsToCreate).padStart(6, '0')}`,
    status: 'QUALIFIED',
    includeTotal: false,
  });
  const substringSearchMs = performance.now() - searchStart;
  if (searchPage.items.length !== 1) {
    throw new Error(`Expected one substring-search result, received ${searchPage.items.length}`);
  }

  let exportRows = 0;
  let exportCursor: string | null = null;
  do {
    const batch = await leadRepository.findQualifiedBatchForExport(campaign.id, exportCursor, 500);
    exportRows += batch.length;
    exportCursor = batch.at(-1)?.id ?? null;
    peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);
  } while (exportCursor);

  if (listedRows !== rowsToCreate || exportRows !== rowsToCreate) {
    throw new Error(`Pagination counts differ: listed=${listedRows}, exported=${exportRows}`);
  }

  console.log(JSON.stringify({
    rows: rowsToCreate,
    insertBatchSize: batchSize,
    listPageSize: 500,
    exportPageSize: 500,
    listedRows,
    exportRows,
    substringSearchMs: Math.round(substringSearchMs),
    elapsedMs: Math.round(performance.now() - startedAt),
    peakRssMiB: Math.round(peakRssBytes / 1024 / 1024),
    database: 'PostgreSQL connection from DATABASE_URL',
    note: 'Measures database inserts, list/search queries, and export-page reads; not the full Redis/S3/LLM worker pipeline.',
  }, null, 2));
} finally {
  clearInterval(memorySampler);
  try {
    if (campaignId) {
      await prisma.campaign.delete({ where: { id: campaignId } });
    }
  } finally {
    await prisma.$disconnect();
  }
}
