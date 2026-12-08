import { PassThrough } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { stringify } from 'csv-stringify';
import { Worker, type Job } from 'bullmq';
import type { DropReason, JobStage, LeadProcessingStatus, Prisma } from '@prisma/client';
import { createRequire } from 'node:module';
import { env } from '../lib/env.js';
import { logger } from '../lib/logger.js';
import { createRedisConnection } from '../lib/redis.js';
import { streamCsvInBatches, type ParsedLeadRow } from '../lib/csvStreamParser.js';
import {
  cleanCompanyName,
  cleanPersonName,
  doesEmailDomainMatchCompany,
  extractDomainFromUrlOrDomain,
  isPersonalEmail,
  validateEmail,
} from '../lib/leadCleaners.js';
import {
  QUEUE_NAMES,
  deadLetterQueue,
  enqueueStageJob,
  type StageJobPayload,
} from '../queues/qualification.queues.js';
import { campaignRepository } from '../repositories/campaign.repository.js';
import { exportRepository } from '../repositories/export.repository.js';
import { jobRepository } from '../repositories/job.repository.js';
import { leadRepository } from '../repositories/lead.repository.js';
import { llmService } from '../services/llm.service.js';
import { storageService } from '../services/storage.service.js';

const require = createRequire(import.meta.url);
// pdf-parse is CommonJS
const pdfParse = require('pdf-parse') as (dataBuffer: Buffer) => Promise<{ text: string }>;

export async function extractIcpPdfText(pdfBuffer: Buffer): Promise<string> {
  if (!pdfBuffer || pdfBuffer.length < 5) {
    throw new Error('The uploaded ICP PDF is empty. Upload a valid, text-readable PDF and try again.');
  }

  const header = pdfBuffer.subarray(0, 5).toString('ascii');
  if (header !== '%PDF-') {
    throw new Error('The uploaded file is not a valid PDF document. Upload a valid PDF and try again.');
  }

  let extractedText = '';
  try {
    const parsedPdf = await pdfParse(pdfBuffer);
    extractedText = parsedPdf.text?.replace(/\s+/g, ' ').trim() ?? '';
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('password') || msg.includes('encrypt')) {
      throw new Error(
        'The uploaded ICP PDF is encrypted or password-protected. Upload an unencrypted, text-readable PDF and try again.',
      );
    }
    throw new Error('Could not read the uploaded ICP PDF. Upload a valid, text-readable PDF and try again.');
  }

  if (extractedText.length < 30) {
    throw new Error(
      'The uploaded ICP PDF contains too little selectable text. Upload a text-readable PDF (scanned PDFs need OCR first).',
    );
  }

  return extractedText;
}

async function shouldStopProcessing(campaignId: string): Promise<boolean> {
  const campaign = await campaignRepository.findById(campaignId);
  if (!campaign) return true;
  return campaign.status === 'PAUSED' || campaign.status === 'CANCELLED';
}

/**
 * Keep each queue job to one LLM request (or fewer after company deduplication).
 * Previously a page could contain 1,000 leads and require ~40 LLM calls before
 * any checkpoint/counter was committed, making the UI appear frozen.
 *
 * The cap also protects deployments whose .env still sets LLM_PAGE_SIZE or
 * BATCH_SIZE_LLM=1000; a queue job will never wait on dozens of LLM calls.
 */
const MAX_LEADS_PER_QUALIFICATION_JOB = 25;

export function getLlmJobPageSize(): number {
  return Math.max(1, Math.min(env.LLM_PAGE_SIZE, env.BATCH_SIZE_LLM, MAX_LEADS_PER_QUALIFICATION_JOB));
}

async function handleJobFailure(job: Job<StageJobPayload> | undefined, err: Error): Promise<void> {
  if (!job) return;
  const { campaignId, stage, batchNumber } = job.data;
  const isFinalAttempt = job.attemptsMade >= (job.opts.attempts ?? 4);

  logger.error(
    { err, campaignId, stage, batchNumber, attempt: job.attemptsMade, isFinalAttempt },
    'Worker job failed',
  );

  try {
    await jobRepository.upsertJob({
      campaignId,
      stage,
      batchNumber,
      status: 'FAILED',
      errorMessage: err.message,
    });

    if (isFinalAttempt) {
      if (stage === 'EXPORT' && job.data.exportId) {
        await exportRepository.updateStatus(job.data.exportId, {
          status: 'failed',
          errorMessage: err.message,
        });
      } else {
        await campaignRepository.update(campaignId, {
          status: 'FAILED',
          lastFailedStage: stage,
          errorMessage: err.message,
        });
      }

      await campaignRepository.logEvent({
        campaignId,
        stage,
        eventType: 'JOB_DEAD_LETTERED',
        message: `Stage ${stage} batch ${batchNumber} failed permanently: ${err.message}`,
      });

      await deadLetterQueue.add('dead-letter', {
        ...job.data,
        failedReason: err.message,
      });
    }
  } catch (handlerErr) {
    logger.error(
      { err: handlerErr, campaignId, stage, batchNumber },
      'Failed to persist worker failure metadata',
    );
  }
}

export async function processImportBatchRows(
  campaignId: string,
  rows: ParsedLeadRow[],
  batchContext: { batchNumber: number; cursor: string },
): Promise<{
  totalRows: number;
  blankEmailCount: number;
  malformedEmailCount: number;
  duplicateEmailCount: number;
  csvParseErrorCount: number;
  personalEmailDropCount: number;
  domainMismatchDropCount: number;
  remainingCount: number;
}> {
  const toInsert: Prisma.LeadCreateManyInput[] = rows.map((row) => {
    let processingStatus: LeadProcessingStatus = 'PREPROCESSED';
    let dropReason: DropReason | null = null;
    let normalizedEmail: string | null = null;
    let emailDomain: string | null = null;
    const companyDomain = extractDomainFromUrlOrDomain(row.companyDomain);
    const normalizedCompanyName = row.companyName ? cleanCompanyName(row.companyName) : null;

    if (row.parseError) {
      processingStatus = 'DROPPED';
      dropReason = 'CSV_PARSE_ERROR';
    } else {
      const emailCheck = validateEmail(row.email);
      if (!emailCheck.valid) {
        processingStatus = 'DROPPED';
        dropReason = emailCheck.reason;
      } else {
        normalizedEmail = emailCheck.normalizedEmail;
        emailDomain = emailCheck.emailDomain;

        if (isPersonalEmail(emailDomain, companyDomain)) {
          processingStatus = 'DROPPED';
          dropReason = 'PERSONAL_EMAIL';
        } else if (
          !doesEmailDomainMatchCompany({
            emailDomain,
            companyDomain,
            companyName: normalizedCompanyName || row.companyName,
          })
        ) {
          processingStatus = 'DROPPED';
          dropReason = 'DOMAIN_MISMATCH';
        }
      }
    }

    const fullName = [row.firstName, row.lastName].filter(Boolean).join(' ').trim();
    return {
      campaignId,
      sourceRowNumber: row.sourceRowNumber,
      rawData: row.rawData,
      firstName: row.firstName,
      lastName: row.lastName,
      normalizedName: fullName || null,
      email: row.email,
      normalizedEmail,
      emailDomain,
      companyName: row.companyName,
      normalizedCompanyName,
      companyDomain,
      jobTitle: row.jobTitle,
      companyDescription: row.companyDescription,
      industry: row.industry,
      employeeCount: row.employeeCount,
      location: row.location,
      processingStatus,
      dropReason,
    };
  });

  return campaignRepository.persistImportBatch(
    campaignId,
    batchContext.batchNumber,
    toInsert,
    batchContext.cursor,
  );
}

async function handleImportJob(job: Job<StageJobPayload>): Promise<void> {
  const { campaignId } = job.data;
  const campaign = await campaignRepository.findById(campaignId);
  if (!campaign || !campaign.csvFileUrl) {
    throw new Error('Campaign or CSV file URL not found');
  }
  if (await shouldStopProcessing(campaignId)) return;

  const key = storageService.extractKeyFromUrl(campaign.csvFileUrl);
  const stream = await storageService.getObjectStream(key);
  let stoppedEarly = false;
  const startTime = Date.now();

  const summary = await streamCsvInBatches(stream, env.BATCH_SIZE_IMPORT, async (batchRows, batchNumber) => {
    if (await shouldStopProcessing(campaignId)) {
      stoppedEarly = true;
      stream.destroy();
      return;
    }

    if (await jobRepository.isBatchCompleted(campaignId, 'IMPORT', batchNumber)) return;

    await jobRepository.upsertJob({
      campaignId,
      stage: 'IMPORT',
      batchNumber,
      status: 'RUNNING',
      incrementAttempt: true,
    });

    await processImportBatchRows(campaignId, batchRows, {
      batchNumber,
      cursor: String(batchRows[batchRows.length - 1]?.sourceRowNumber ?? batchNumber),
    });
  });

  if (stoppedEarly || (await shouldStopProcessing(campaignId))) {
    return;
  }

  if (summary.totalRows === 0) {
    throw new Error('The uploaded CSV file contains no lead rows.');
  }

  const elapsedMs = Date.now() - startTime;
  logger.info({ campaignId, totalRows: summary.totalRows, elapsedMs }, 'Import and preprocessing completed');

  await campaignRepository.logEvent({
    campaignId,
    stage: 'IMPORT',
    eventType: 'STAGE_COMPLETED',
    message: `Completed streaming CSV import and email preprocessing for ${summary.totalRows} leads in ${(elapsedMs / 1000).toFixed(2)}s`,
  });

  await enqueueStageJob({
    campaignId,
    stage: 'GENERATE_PROMPTS',
    batchNumber: 1,
  });
}

async function handleGeneratePromptsJob(job: Job<StageJobPayload>): Promise<void> {
  const { campaignId } = job.data;
  const campaign = await campaignRepository.findById(campaignId);
  if (!campaign || !campaign.icpFileUrl) {
    throw new Error('Campaign or ICP PDF file URL not found');
  }
  if (await shouldStopProcessing(campaignId)) return;

  await jobRepository.upsertJob({
    campaignId,
    stage: 'GENERATE_PROMPTS',
    batchNumber: 1,
    status: 'RUNNING',
    incrementAttempt: true,
  });

  const pdfKey = storageService.extractKeyFromUrl(campaign.icpFileUrl);
  const pdfBuffer = await storageService.getObjectBuffer(pdfKey);

  let extractedText = '';
  try {
    extractedText = await extractIcpPdfText(pdfBuffer);
  } catch (err) {
    logger.error({ err, campaignId }, 'ICP PDF text extraction failed');
    throw err;
  }

  const prompts = await llmService.generateQualificationPrompts(extractedText);

  await campaignRepository.update(campaignId, {
    extractedIcpText: extractedText,
    companyFitPrompt: prompts.companyFitPrompt,
    titleFitPrompt: prompts.titleFitPrompt,
    status: 'AWAITING_PROMPT_REVIEW',
    currentStage: 'GENERATE_PROMPTS',
  });

  await jobRepository.upsertJob({
    campaignId,
    stage: 'GENERATE_PROMPTS',
    batchNumber: 1,
    status: 'COMPLETED',
  });

  await campaignRepository.logEvent({
    campaignId,
    stage: 'GENERATE_PROMPTS',
    eventType: 'PROMPTS_GENERATED',
    message: 'Extracted ICP text and generated company-fit & title-fit prompts. Ready for review.',
  });
}

async function scheduleLlmBatches(campaignId: string, stage: 'COMPANY_FIT' | 'TITLE_FIT'): Promise<void> {
  const campaign = await campaignRepository.findById(campaignId);
  if (!campaign || await shouldStopProcessing(campaignId)) return;

  await jobRepository.upsertJob({ campaignId, stage, batchNumber: 0, status: 'RUNNING', incrementAttempt: true });
  let afterId: string | null = null;
  let batchNumber = (await jobRepository.findHighestBatchNumber(campaignId, stage)) + 1;
  let scheduled = 0;
  const pageSize = getLlmJobPageSize();

  while (!(await shouldStopProcessing(campaignId))) {
    const leadIds: string[] = stage === 'COMPANY_FIT'
      ? await leadRepository.findCompanyFitIds(campaignId, afterId, pageSize)
      : await leadRepository.findTitleFitIds(campaignId, afterId, pageSize);
    if (leadIds.length === 0) break;

    const cursor: string = leadIds[leadIds.length - 1]!;
    await jobRepository.upsertJob({ campaignId, stage, batchNumber, status: 'PENDING', cursor });
    await enqueueStageJob({ campaignId, stage, batchNumber, cursor, leadIds });
    afterId = cursor;
    batchNumber += 1;
    scheduled += 1;
  }

  await jobRepository.upsertJob({ campaignId, stage, batchNumber: 0, status: 'COMPLETED' });
  await campaignRepository.update(campaignId, {
    currentStage: stage,
    currentBatch: 0,
    totalBatches: scheduled,
  });

  logger.info(
    { campaignId, stage, pageSize, scheduledBatches: scheduled },
    'Scheduled bounded qualification batches',
  );
  await campaignRepository.logEvent({
    campaignId,
    stage,
    eventType: 'BATCHES_SCHEDULED',
    message: `Scheduled ${scheduled} ${stage.toLowerCase()} batches of up to ${pageSize} leads`,
    metadata: { scheduledBatches: scheduled, pageSize },
  });

  // advance-on-empty: with no pending leads no batch will complete, so nothing else would advance the campaign
  if (scheduled === 0) {
    if (stage === 'COMPANY_FIT') await maybeAdvanceCompanyFit(campaignId);
    else if (stage === 'TITLE_FIT') await maybeAdvanceTitleFit(campaignId);
  }
}

async function maybeAdvanceCompanyFit(campaignId: string): Promise<void> {
  if (await jobRepository.hasIncompleteBatches(campaignId, 'COMPANY_FIT')) return;
  const campaign = await campaignRepository.findById(campaignId);
  if (!campaign) return;
  const advanced = await campaignRepository.transitionStatus(campaignId, 'COMPANY_FIT', {
    status: 'TITLE_FIT', currentStage: 'TITLE_FIT', currentBatch: 0, totalBatches: 0,
  });
  if (!advanced) return;
  await campaignRepository.logEvent({
    campaignId, stage: 'COMPANY_FIT', eventType: 'STAGE_COMPLETED',
    message: 'Completed company-fit qualification stage. Scheduling title-fit batches.',
  });
  await enqueueStageJob({ campaignId, stage: 'TITLE_FIT', batchNumber: 0 });
}

async function maybeAdvanceTitleFit(campaignId: string): Promise<void> {
  if (await jobRepository.hasIncompleteBatches(campaignId, 'TITLE_FIT')) return;
  const advanced = await campaignRepository.transitionStatus(campaignId, 'TITLE_FIT', {
    status: 'POST_PROCESSING', currentStage: 'POST_PROCESSING', currentBatch: 0, totalBatches: 0,
  });
  if (!advanced) return;
  await campaignRepository.logEvent({
    campaignId, stage: 'TITLE_FIT', eventType: 'STAGE_COMPLETED',
    message: 'Completed title-fit qualification stage. Starting deterministic data cleanup.',
  });
  await enqueueStageJob({ campaignId, stage: 'POST_PROCESSING', batchNumber: 1, cursor: null });
}

async function handleCompanyFitJob(job: Job<StageJobPayload>): Promise<void> {
  const startedAt = Date.now();
  const { campaignId, batchNumber, cursor, leadIds } = job.data;
  if (await shouldStopProcessing(campaignId)) {
    if (batchNumber > 0) await jobRepository.upsertJob({ campaignId, stage: 'COMPANY_FIT', batchNumber, status: 'CANCELLED' });
    return;
  }
  if (batchNumber === 0) {
    await scheduleLlmBatches(campaignId, 'COMPANY_FIT');
    await maybeAdvanceCompanyFit(campaignId);
    return;
  }
  if (await jobRepository.isBatchCompleted(campaignId, 'COMPANY_FIT', batchNumber)) return;

  const campaign = await campaignRepository.findById(campaignId);
  if (!campaign || !campaign.companyFitPrompt) throw new Error('Campaign or companyFitPrompt missing');
  await jobRepository.upsertJob({ campaignId, stage: 'COMPANY_FIT', batchNumber, status: 'RUNNING', cursor: cursor ?? null, incrementAttempt: true });
  const leads = leadIds
    ? await leadRepository.findCompanyFitByIds(campaignId, leadIds)
    : await leadRepository.findBatchForCompanyFit(campaignId, cursor ?? null, getLlmJobPageSize());

  if (leads.length === 0) {
    await campaignRepository.persistStageBatch({
      campaignId, stage: 'COMPANY_FIT', batchNumber, cursor: cursor ?? '', updates: [],
      increments: { companyFitCount: 0, companyNoFitCount: 0 },
    });
    logger.info(
      { campaignId, batchNumber, assignedLeadCount: leadIds?.length ?? 0 },
      'Company Fit batch contained no remaining eligible leads',
    );
    await maybeAdvanceCompanyFit(campaignId);
    return;
  }

  logger.info(
    { campaignId, batchNumber, leadCount: leads.length, assignedLeadCount: leadIds?.length ?? leads.length },
    'Starting Company Fit batch',
  );

  const decisions = await llmService.evaluateCompanyFitBatch({
    icpText: campaign.extractedIcpText ?? '',
    companyFitPrompt: campaign.companyFitPrompt,
    leads: leads.map((l) => ({
      leadId: l.id,
      companyName: l.companyName ?? '',
      companyDescription: l.companyDescription ?? '',
      industry: l.industry ?? '',
      employeeCount: l.employeeCount ?? '',
      location: l.location ?? '',
    })),
  });

  const decisionMap = new Map(decisions.map((d) => [d.leadId, d]));
  if (decisionMap.size !== leads.length || leads.some((lead) => !decisionMap.has(lead.id))) {
    throw new Error(
      `Qualification batch ${batchNumber} returned ${decisionMap.size} decisions for ${leads.length} leads; refusing to silently mark missing decisions as no-fit`,
    );
  }
  let fitCount = 0;
  let noFitCount = 0;

  const updates = leads.map((lead) => {
    const res = decisionMap.get(lead.id)!;
    if (res.decision === 'fit') fitCount += 1;
    else noFitCount += 1;

    return {
      id: lead.id,
      decision: res.decision,
      reason: res.reason,
      processingStatus: (res.decision === 'fit'
        ? 'COMPANY_FIT_PASSED'
        : 'COMPANY_FIT_REJECTED') as LeadProcessingStatus,
      dropReason: (res.decision === 'fit' ? null : 'COMPANY_NO_FIT') as DropReason | null,
    };
  });

  const nextCursor = leads[leads.length - 1]?.id ?? null;
  await campaignRepository.persistStageBatch({
    campaignId,
    stage: 'COMPANY_FIT',
    batchNumber,
    cursor: nextCursor ?? '',
    updates: updates.map((update) => ({
      id: update.id,
      decision: update.decision,
      reason: update.reason,
      processingStatus: update.processingStatus,
      dropReason: update.dropReason,
    })),
    increments: {
      companyFitCount: fitCount,
      companyNoFitCount: noFitCount,
    },
  });

  logger.info(
    { campaignId, batchNumber, leadCount: leads.length, fitCount, noFitCount, elapsedMs: Date.now() - startedAt },
    'Company Fit batch checkpoint committed',
  );
  await maybeAdvanceCompanyFit(campaignId);
}

async function handleTitleFitJob(job: Job<StageJobPayload>): Promise<void> {
  const { campaignId, batchNumber, cursor, leadIds } = job.data;
  if (await shouldStopProcessing(campaignId)) {
    if (batchNumber > 0) await jobRepository.upsertJob({ campaignId, stage: 'TITLE_FIT', batchNumber, status: 'CANCELLED' });
    return;
  }
  if (batchNumber === 0) {
    await scheduleLlmBatches(campaignId, 'TITLE_FIT');
    await maybeAdvanceTitleFit(campaignId);
    return;
  }
  if (await jobRepository.isBatchCompleted(campaignId, 'TITLE_FIT', batchNumber)) return;

  const campaign = await campaignRepository.findById(campaignId);
  if (!campaign || !campaign.titleFitPrompt) throw new Error('Campaign or titleFitPrompt missing');
  await jobRepository.upsertJob({ campaignId, stage: 'TITLE_FIT', batchNumber, status: 'RUNNING', cursor: cursor ?? null, incrementAttempt: true });
  const leads = leadIds
    ? await leadRepository.findTitleFitByIds(campaignId, leadIds)
    : await leadRepository.findBatchForTitleFit(campaignId, cursor ?? null, getLlmJobPageSize());

  if (leads.length === 0) {
    await campaignRepository.persistStageBatch({
      campaignId, stage: 'TITLE_FIT', batchNumber, cursor: cursor ?? '', updates: [],
      increments: { titleFitCount: 0, titleNoFitCount: 0 },
    });
    await maybeAdvanceTitleFit(campaignId);
    return;
  }

  const decisions = await llmService.evaluateTitleFitBatch({
    icpText: campaign.extractedIcpText ?? '',
    titleFitPrompt: campaign.titleFitPrompt,
    leads: leads.map((l) => ({
      leadId: l.id,
      jobTitle: l.jobTitle ?? '',
      companyName: l.companyName ?? '',
      industry: l.industry ?? '',
    })),
  });

  const decisionMap = new Map(decisions.map((d) => [d.leadId, d]));
  if (decisionMap.size !== leads.length || leads.some((lead) => !decisionMap.has(lead.id))) {
    throw new Error(
      `Qualification batch ${batchNumber} returned ${decisionMap.size} decisions for ${leads.length} leads; refusing to silently mark missing decisions as no-fit`,
    );
  }
  let fitCount = 0;
  let noFitCount = 0;

  const updates = leads.map((lead) => {
    const res = decisionMap.get(lead.id)!;
    if (res.decision === 'fit') fitCount += 1;
    else noFitCount += 1;

    return {
      id: lead.id,
      decision: res.decision,
      reason: res.reason,
      processingStatus: (res.decision === 'fit'
        ? 'TITLE_FIT_PASSED'
        : 'TITLE_FIT_REJECTED') as LeadProcessingStatus,
      dropReason: (res.decision === 'fit' ? null : 'TITLE_NO_FIT') as DropReason | null,
    };
  });

  const nextCursor = leads[leads.length - 1]?.id ?? null;
  await campaignRepository.persistStageBatch({
    campaignId,
    stage: 'TITLE_FIT',
    batchNumber,
    cursor: nextCursor ?? '',
    updates: updates.map((update) => ({
      id: update.id,
      decision: update.decision,
      reason: update.reason,
      processingStatus: update.processingStatus,
      dropReason: update.dropReason,
    })),
    increments: {
      titleFitCount: fitCount,
      titleNoFitCount: noFitCount,
    },
  });

  await maybeAdvanceTitleFit(campaignId);
}

async function handlePostProcessingJob(job: Job<StageJobPayload>): Promise<void> {
  const { campaignId, batchNumber, cursor } = job.data;
  if (await shouldStopProcessing(campaignId)) return;

  if (await jobRepository.isBatchCompleted(campaignId, 'POST_PROCESSING', batchNumber)) {
    const completed = await jobRepository.findLastCompletedCheckpoint(campaignId, 'POST_PROCESSING');
    if (completed && !(await shouldStopProcessing(campaignId))) {
      await enqueueStageJob({
        campaignId,
        stage: 'POST_PROCESSING',
        batchNumber: completed.batchNumber + 1,
        cursor: completed.cursor,
      });
    }
    return;
  }

  await jobRepository.upsertJob({
    campaignId,
    stage: 'POST_PROCESSING',
    batchNumber,
    status: 'RUNNING',
    cursor: cursor ?? null,
    incrementAttempt: true,
  });

  const leads = await leadRepository.findBatchForPostProcessing(
    campaignId,
    cursor ?? null,
    env.BATCH_SIZE_POST_PROCESS,
  );

  if (leads.length === 0) {
    await jobRepository.upsertJob({
      campaignId,
      stage: 'POST_PROCESSING',
      batchNumber,
      status: 'COMPLETED',
      cursor: cursor ?? null,
    });

    await campaignRepository.update(campaignId, {
      status: 'COMPLETED',
      currentStage: 'POST_PROCESSING',
      completedAt: new Date(),
    });

    await campaignRepository.logEvent({
      campaignId,
      stage: 'POST_PROCESSING',
      eventType: 'CAMPAIGN_COMPLETED',
      message: 'Campaign qualification and deterministic data cleanup completed.',
    });
    return;
  }

  let personalEmailDrops = 0;
  let domainMismatchDrops = 0;
  let qualifiedCount = 0;

  const updates = leads.map((lead) => {
    const emailDomain = lead.emailDomain ?? '';
    const rawFullName = [lead.firstName, lead.lastName].filter(Boolean).join(' ') || lead.normalizedName || '';
    const cleanedName = cleanPersonName(rawFullName);
    const cleanedCompany = cleanCompanyName(lead.companyName);

    let dropReason: DropReason | null = null;
    let processingStatus: LeadProcessingStatus = 'QUALIFIED';
    let isQualified = true;

    if (isPersonalEmail(emailDomain, lead.companyDomain)) {
      dropReason = 'PERSONAL_EMAIL';
      processingStatus = 'DROPPED';
      isQualified = false;
      personalEmailDrops += 1;
    } else if (
      !doesEmailDomainMatchCompany({
        emailDomain,
        companyDomain: lead.companyDomain,
        companyName: cleanedCompany || lead.companyName,
      })
    ) {
      dropReason = 'DOMAIN_MISMATCH';
      processingStatus = 'DROPPED';
      isQualified = false;
      domainMismatchDrops += 1;
    } else {
      qualifiedCount += 1;
    }

    return {
      id: lead.id,
      normalizedName: cleanedName,
      normalizedCompanyName: cleanedCompany,
      processingStatus,
      dropReason,
      isQualified,
    };
  });

  const nextCursor = leads[leads.length - 1]?.id ?? null;
  await campaignRepository.persistStageBatch({
    campaignId,
    stage: 'POST_PROCESSING',
    batchNumber,
    cursor: nextCursor ?? '',
    updates: updates.map((update) => ({
      id: update.id,
      normalizedName: update.normalizedName,
      normalizedCompanyName: update.normalizedCompanyName,
      processingStatus: update.processingStatus,
      dropReason: update.dropReason,
      isQualified: update.isQualified,
    })),
    increments: {
      personalEmailDropCount: personalEmailDrops,
      domainMismatchDropCount: domainMismatchDrops,
      finalQualifiedCount: qualifiedCount,
    },
  });

  if (await shouldStopProcessing(campaignId)) return;

  await enqueueStageJob({
    campaignId,
    stage: 'POST_PROCESSING',
    batchNumber: batchNumber + 1,
    cursor: nextCursor,
  });
}

async function handleExportJob(job: Job<StageJobPayload>): Promise<void> {
  const { campaignId, exportId, exportFilters } = job.data;
  if (!exportId) {
    throw new Error('exportId is required for EXPORT job');
  }

  await exportRepository.updateStatus(exportId, { status: 'generating' });

  const csvStream = stringify({
    header: true,
    columns: [
      'Name',
      'Email',
      'Company',
      'Job Title',
      'Industry',
      'Employee Count',
      'Location',
      'Status',
      'Drop Reason',
      'Company Fit',
      'Company Fit Reason',
      'Title Fit',
      'Title Fit Reason',
      'Updated At',
    ],
  });

  const passThrough = new PassThrough();
  const fileKey = `campaigns/${campaignId}/exports/${exportId}.csv`;
  const pipelinePromise = pipeline(csvStream, passThrough);
  const uploadPromise = storageService.uploadStreamMultipart(fileKey, passThrough, 'text/csv');
  void uploadPromise.catch((error: unknown) => passThrough.destroy(error as Error));

  let cursor: string | null = null;
  let totalRows = 0;
  const pageSize = 500;

  try {
    while (true) {
      const batch = await leadRepository.findQualifiedBatchForExport(
        campaignId,
        cursor,
        pageSize,
        exportFilters,
      );
      if (batch.length === 0) break;

      for (const lead of batch) {
        if (!csvStream.write([
          lead.normalizedName ?? [lead.firstName, lead.lastName].filter(Boolean).join(' '),
          lead.normalizedEmail ?? lead.email ?? '',
          lead.normalizedCompanyName ?? lead.companyName ?? '',
          lead.jobTitle ?? '',
          lead.industry ?? '',
          lead.employeeCount ?? '',
          lead.location ?? '',
          lead.processingStatus,
          lead.dropReason ?? '',
          lead.companyFitDecision ?? '',
          lead.companyFitReason ?? '',
          lead.titleFitDecision ?? '',
          lead.titleFitReason ?? '',
          lead.updatedAt.toISOString(),
        ])) {
          await new Promise<void>((resolve) => csvStream.once('drain', resolve));
        }
        totalRows += 1;
      }

      cursor = batch[batch.length - 1]?.id ?? null;
      if (batch.length < pageSize) break;
    }

    csvStream.end();
    await Promise.all([pipelinePromise, uploadPromise]);
  } catch (err) {
    csvStream.destroy(err as Error);
    passThrough.destroy(err as Error);
    await Promise.allSettled([pipelinePromise, uploadPromise]);
    throw err;
  }

  const expiresInSeconds = 3600;
  const signedUrl = await storageService.getPresignedDownloadUrl(fileKey, expiresInSeconds);
  const expiresAt = new Date(Date.now() + expiresInSeconds * 1000);

  await exportRepository.updateStatus(exportId, {
    status: 'ready',
    fileKey,
    fileUrl: signedUrl,
    rowCount: totalRows,
    expiresAt,
  });

  const filterLabel = exportFilters?.status && exportFilters.status !== 'QUALIFIED'
    ? exportFilters.status.toLowerCase().replace(/_/g, ' ')
    : 'qualified';
  await campaignRepository.logEvent({
    campaignId,
    stage: 'EXPORT',
    eventType: 'EXPORT_READY',
    message: `Generated CSV export with ${totalRows} ${filterLabel} leads`,
  });
}

export function startWorkers() {
  const connection = createRedisConnection('workers');

  const workers = [
    new Worker<StageJobPayload>(QUEUE_NAMES.IMPORT, handleImportJob, {
      connection,
      concurrency: 2,
    }),
    new Worker<StageJobPayload>(QUEUE_NAMES.GENERATE_PROMPTS, handleGeneratePromptsJob, {
      connection,
      concurrency: 2,
    }),
    new Worker<StageJobPayload>(QUEUE_NAMES.COMPANY_FIT, handleCompanyFitJob, {
      connection,
      concurrency: env.WORKER_CONCURRENCY_LLM,
    }),
    new Worker<StageJobPayload>(QUEUE_NAMES.TITLE_FIT, handleTitleFitJob, {
      connection,
      concurrency: env.WORKER_CONCURRENCY_LLM,
    }),
    new Worker<StageJobPayload>(QUEUE_NAMES.POST_PROCESSING, handlePostProcessingJob, {
      connection,
      concurrency: 3,
    }),
    new Worker<StageJobPayload>(QUEUE_NAMES.EXPORT, handleExportJob, {
      connection,
      concurrency: 2,
    }),
  ];

  for (const worker of workers) {
    worker.on('active', (job) => {
      logger.info(
        { queue: worker.name, jobId: job.id, ...job.data },
        'Qualification queue job started',
      );
    });
    worker.on('completed', (job) => {
      logger.info(
        { queue: worker.name, jobId: job.id, ...job.data },
        'Qualification queue job completed',
      );
    });
    worker.on('failed', (job, err) => {
      void handleJobFailure(job, err);
    });
    worker.on('error', (err) => {
      logger.error({ err, queue: worker.name }, 'BullMQ worker error');
    });
  }

  logger.info('All BullMQ qualification workers started');
  return workers;
}