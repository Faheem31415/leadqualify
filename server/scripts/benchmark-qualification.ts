import { createReadStream, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { env } from '../src/lib/env.js';
import { prisma } from '../src/lib/prisma.js';
import { redis } from '../src/lib/redis.js';
import { streamCsvInBatches } from '../src/lib/csvStreamParser.js';
import { cleanCompanyName, cleanPersonName, doesEmailDomainMatchCompany, isPersonalEmail } from '../src/lib/leadCleaners.js';
import { campaignRepository } from '../src/repositories/campaign.repository.js';
import { leadRepository } from '../src/repositories/lead.repository.js';
import { processImportBatchRows } from '../src/workers/qualification.workers.js';
import { llmService } from '../src/services/llm.service.js';
import { importQueue, generatePromptsQueue, companyFitQueue, titleFitQueue, postProcessingQueue, exportQueue, deadLetterQueue } from '../src/queues/qualification.queues.js';

const ROW_COUNT = 50_000;

function elapsedMs(start: number): number {
  return performance.now() - start;
}

async function main(): Promise<void> {
  await redis.ping();
  await prisma.$queryRaw`SELECT 1`;

  const csvPath = path.join(tmpdir(), `leadqual-benchmark-${process.pid}.csv`);
  const csv = [
    'first_name,last_name,email,company_name,company_domain,job_title,company_description,industry,employee_count,location',
  ];
  for (let i = 1; i <= ROW_COUNT; i += 1) {
    const company = `Benchmark SaaS ${i % 500}`;
    const title = i % 4 === 0 ? 'CEO' : i % 4 === 1 ? 'VP Sales' : i % 4 === 2 ? 'Director of Marketing' : 'Intern';
    csv.push(
      `Lead${i},Benchmark,lead${i}@benchmark${i % 500}.example,${company},benchmark${i % 500}.example,${title},B2B SaaS software platform,Software,50-200,United States`,
    );
  }
  await fs.writeFile(csvPath, csv.join('\n') + '\n');

  const campaign = await campaignRepository.create(`50k benchmark ${Date.now()}`);
  let peakRss = process.memoryUsage().rss;
  let timer = setInterval(() => {
    peakRss = Math.max(peakRss, process.memoryUsage().rss);
  }, 250);

  const stages: Record<string, number> = {};
  try {
    await campaignRepository.update(campaign.id, { csvFileUrl: `file://${csvPath}` });

    let start = performance.now();
    const stream = createReadStream(csvPath, { encoding: 'utf8' });
    const importSummary = await streamCsvInBatches(
      stream,
      env.BATCH_SIZE_IMPORT,
      async (rows, batchNumber) => {
        await processImportBatchRows(campaign.id, rows, {
          batchNumber,
          cursor: String(rows.at(-1)?.sourceRowNumber ?? batchNumber),
        });
      },
    );
    stages.import = elapsedMs(start);

    start = performance.now();
    const promptStart = performance.now();
    const prompts = await llmService.generateQualificationPrompts(
      'Target B2B SaaS companies with 10+ employees in the United States.',
    );
    await campaignRepository.update(campaign.id, {
      extractedIcpText: 'Target B2B SaaS companies with 10+ employees in the United States.',
      companyFitPrompt: prompts.companyFitPrompt,
      titleFitPrompt: prompts.titleFitPrompt,
    });
    stages.promptGeneration = elapsedMs(promptStart);

    let afterId: string | null = null;
    let batchNumber = 1;
    let companyProcessed = 0;
    start = performance.now();
    while (true) {
      const ids = await leadRepository.findCompanyFitIds(campaign.id, afterId, env.LLM_PAGE_SIZE);
      if (ids.length === 0) break;
      const leads = await leadRepository.findCompanyFitByIds(campaign.id, ids);
      const decisions = await llmService.evaluateCompanyFitBatch({
        icpText: 'Target B2B SaaS companies with 10+ employees in the United States.',
        companyFitPrompt: prompts.companyFitPrompt,
        leads: leads.map((lead) => ({
          leadId: lead.id,
          companyName: lead.companyName ?? '',
          companyDescription: lead.companyDescription ?? '',
          industry: lead.industry ?? '',
          employeeCount: lead.employeeCount ?? '',
          location: lead.location ?? '',
        })),
      });
      const decisionMap = new Map(decisions.map((decision) => [decision.leadId, decision]));
      const updates = leads.map((lead) => {
        const decision = decisionMap.get(lead.id) ?? { decision: 'no_fit' as const, reason: 'No decision' };
        return {
          id: lead.id,
          decision: decision.decision,
          reason: decision.reason,
          processingStatus: decision.decision === 'fit' ? 'COMPANY_FIT_PASSED' as const : 'COMPANY_FIT_REJECTED' as const,
          dropReason: decision.decision === 'fit' ? null : 'COMPANY_NO_FIT' as const,
        };
      });
      await campaignRepository.persistStageBatch({
        campaignId: campaign.id,
        stage: 'COMPANY_FIT',
        batchNumber,
        cursor: ids.at(-1)!,
        updates,
        increments: {
          companyFitCount: updates.filter((update) => update.decision === 'fit').length,
          companyNoFitCount: updates.filter((update) => update.decision === 'no_fit').length,
        },
      });
      companyProcessed += leads.length;
      afterId = ids.at(-1)!;
      batchNumber += 1;
    }
    stages.companyFit = elapsedMs(start);

    afterId = null;
    batchNumber = 1;
    let titleProcessed = 0;
    start = performance.now();
    while (true) {
      const ids = await leadRepository.findTitleFitIds(campaign.id, afterId, env.LLM_PAGE_SIZE);
      if (ids.length === 0) break;
      const leads = await leadRepository.findTitleFitByIds(campaign.id, ids);
      const decisions = await llmService.evaluateTitleFitBatch({
        icpText: 'Target B2B SaaS companies with 10+ employees in the United States.',
        titleFitPrompt: prompts.titleFitPrompt,
        leads: leads.map((lead) => ({
          leadId: lead.id,
          jobTitle: lead.jobTitle ?? '',
          companyName: lead.companyName ?? '',
          industry: lead.industry ?? '',
        })),
      });
      const decisionMap = new Map(decisions.map((decision) => [decision.leadId, decision]));
      const updates = leads.map((lead) => {
        const decision = decisionMap.get(lead.id) ?? { decision: 'no_fit' as const, reason: 'No decision' };
        return {
          id: lead.id,
          decision: decision.decision,
          reason: decision.reason,
          processingStatus: decision.decision === 'fit' ? 'TITLE_FIT_PASSED' as const : 'TITLE_FIT_REJECTED' as const,
          dropReason: decision.decision === 'fit' ? null : 'TITLE_NO_FIT' as const,
        };
      });
      await campaignRepository.persistStageBatch({
        campaignId: campaign.id,
        stage: 'TITLE_FIT',
        batchNumber,
        cursor: ids.at(-1)!,
        updates,
        increments: {
          titleFitCount: updates.filter((update) => update.decision === 'fit').length,
          titleNoFitCount: updates.filter((update) => update.decision === 'no_fit').length,
        },
      });
      titleProcessed += leads.length;
      afterId = ids.at(-1)!;
      batchNumber += 1;
    }
    stages.titleFit = elapsedMs(start);

    afterId = null;
    batchNumber = 1;
    let postProcessed = 0;
    start = performance.now();
    while (true) {
      const leads = await leadRepository.findBatchForPostProcessing(campaign.id, afterId, env.BATCH_SIZE_POST_PROCESS);
      if (leads.length === 0) break;
      let qualified = 0;
      let personalDrops = 0;
      let mismatchDrops = 0;
      const updates = leads.map((lead) => {
        const cleanedName = cleanPersonName([lead.firstName, lead.lastName].filter(Boolean).join(' ') || lead.normalizedName || '');
        const cleanedCompany = cleanCompanyName(lead.companyName);
        let dropReason: 'PERSONAL_EMAIL' | 'DOMAIN_MISMATCH' | null = null;
        let isQualified = true;
        if (isPersonalEmail(lead.emailDomain ?? '', lead.companyDomain)) {
          dropReason = 'PERSONAL_EMAIL';
          isQualified = false;
          personalDrops += 1;
        } else if (!doesEmailDomainMatchCompany({
          emailDomain: lead.emailDomain ?? '',
          companyDomain: lead.companyDomain,
          companyName: cleanedCompany || lead.companyName,
        })) {
          dropReason = 'DOMAIN_MISMATCH';
          isQualified = false;
          mismatchDrops += 1;
        } else {
          qualified += 1;
        }
        return {
          id: lead.id,
          normalizedName: cleanedName,
          normalizedCompanyName: cleanedCompany,
          processingStatus: isQualified ? 'QUALIFIED' as const : 'DROPPED' as const,
          dropReason,
          isQualified,
        };
      });
      await campaignRepository.persistStageBatch({
        campaignId: campaign.id,
        stage: 'POST_PROCESSING',
        batchNumber,
        cursor: leads.at(-1)!.id,
        updates,
        increments: {
          personalEmailDropCount: personalDrops,
          domainMismatchDropCount: mismatchDrops,
          finalQualifiedCount: qualified,
        },
      });
      postProcessed += leads.length;
      afterId = leads.at(-1)!.id;
      batchNumber += 1;
    }
    stages.postProcessing = elapsedMs(start);

    const report = {
      benchmark: '50k lead qualification',
      database: 'real PostgreSQL',
      redis: 'real Redis',
      providerMode: env.LLM_PROVIDER,
      providerOrder: env.LLM_PROVIDER_ORDER,
      providerModels: [
        env.LLM_GROQ_MODEL,
        env.LLM_GEMINI_MODEL,
        env.LLM_NVIDIA_MODEL,
        env.LLM_CLOUDFLARE_MODEL,
      ].filter(Boolean),
      csvRows: importSummary.totalRows,
      companyFitLeadsProcessed: companyProcessed,
      titleFitLeadsProcessed: titleProcessed,
      postProcessingLeadsProcessed: postProcessed,
      apiRequests: env.LLM_PROVIDER === 'mock' ? 0 : null,
      estimatedTotalTokens: env.LLM_PROVIDER === 'mock' ? 0 : null,
      modelSwitches: env.LLM_PROVIDER === 'mock' ? 0 : null,
      rateLimitErrors: env.LLM_PROVIDER === 'mock' ? 0 : null,
      retries: env.LLM_PROVIDER === 'mock' ? 0 : null,
      stagesMs: Object.fromEntries(
        Object.entries(stages).map(([stage, ms]) => [stage, Math.round(ms)]),
      ),
      totalRuntimeMs: Math.round(Object.values(stages).reduce((sum, ms) => sum + ms, 0)),
      overallLeadsPerSecond: Number((ROW_COUNT / (Object.values(stages).reduce((sum, ms) => sum + ms, 0) / 1000)).toFixed(2)),
      peakRamMiB: Number((peakRss / 1024 / 1024).toFixed(1)),
      slaUnder10Minutes: Object.values(stages).reduce((sum, ms) => sum + ms, 0) < 10 * 60 * 1000,
    };
    console.log(JSON.stringify(report, null, 2));
  } finally {
    clearInterval(timer);
    await campaignRepository.delete(campaign.id);
    await fs.rm(csvPath, { force: true });
    await Promise.allSettled([
      importQueue.close(),
      generatePromptsQueue.close(),
      companyFitQueue.close(),
      titleFitQueue.close(),
      postProcessingQueue.close(),
      exportQueue.close(),
      deadLetterQueue.close(),
    ]);
    await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
