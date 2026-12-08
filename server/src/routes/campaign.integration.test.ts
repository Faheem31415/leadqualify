import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Campaign, CampaignJob, User } from '@prisma/client';

const mockUsers = new Map<string, User>();
const mockCampaigns = new Map<string, Campaign>();
const mockCheckpoints = new Map<string, CampaignJob>();
const mockSessions = new Map<string, { userId: string; user: User }>();
const mockStorageObjectSizes = new Map<string, number>();
const enqueuedJobs: Array<{ campaignId: string; stage: string; batchNumber: number; cursor?: string | null }> = [];

vi.mock('../repositories/user.repository.js', () => ({
  userRepository: {
    findByEmail: vi.fn(async (email: string) => {
      const normalized = email.trim().toLowerCase();
      return Array.from(mockUsers.values()).find((u) => u.email === normalized) ?? null;
    }),
    findById: vi.fn(async (id: string) => mockUsers.get(id) ?? null),
    create: vi.fn(async (params: {
      email: string;
      passwordHash: string;
      name?: string;
      organizationId: string;
      role?: 'admin' | 'member';
    }) => {
      const id = `usr_${mockUsers.size + 1}`;
      const user: User = {
        id,
        email: params.email.trim().toLowerCase(),
        passwordHash: params.passwordHash,
        name: params.name ?? null,
        role: params.role ?? 'admin',
        organizationId: params.organizationId,
        tokenVersion: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockUsers.set(id, user);
      return user;
    }),
    updatePassword: vi.fn(async () => null),
    revokeSessions: vi.fn(async () => {}),
    findActiveSession: vi.fn(async (tokenHash: string) => mockSessions.get(tokenHash) ?? null),
    createSession: vi.fn(async (params: { userId: string; tokenHash: string; refreshHash: string; expiresAt: Date }) => {
      const user = mockUsers.get(params.userId);
      if (user) mockSessions.set(params.tokenHash, { userId: params.userId, user });
    }),
    findActiveSessionByRefresh: vi.fn(async () => null),
    revokeSession: vi.fn(async () => {}),
    createPasswordResetToken: vi.fn(async () => {}),
    findActivePasswordResetToken: vi.fn(async () => null),
    consumePasswordResetToken: vi.fn(async () => {}),
  },
}));

vi.mock('../repositories/campaign.repository.js', () => ({
  campaignRepository: {
    create: vi.fn(async (name: string, organizationId = 'org_default', userId?: string) => {
      const id = `camp_${mockCampaigns.size + 1}`;
      const campaign: Campaign = {
        id,
        organizationId,
        userId: userId ?? null,
        name,
        status: 'DRAFT',
        csvFileUrl: null,
        icpFileUrl: null,
        extractedIcpText: null,
        companyFitPrompt: null,
        titleFitPrompt: null,
        promptVersion: 0,
        totalImported: 0,
        blankEmailCount: 0,
        malformedEmailCount: 0,
        duplicateEmailCount: 0,
        csvParseErrorCount: 0,
        remainingAfterPreprocessing: 0,
        companyFitCount: 0,
        companyNoFitCount: 0,
        titleFitCount: 0,
        titleNoFitCount: 0,
        personalEmailDropCount: 0,
        domainMismatchDropCount: 0,
        postProcessingProcessedCount: 0,
        finalQualifiedCount: 0,
        currentStage: null,
        currentBatch: 0,
        totalBatches: 0,
        lastFailedStage: null,
        errorMessage: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        startedAt: null,
        completedAt: null,
      };
      mockCampaigns.set(id, campaign);
      return campaign;
    }),
    findById: vi.fn(async (id: string) => mockCampaigns.get(id) ?? null),
    update: vi.fn(async (id: string, data: Record<string, unknown>) => {
      const existing = mockCampaigns.get(id);
      if (!existing) throw new Error('Not found');
      const next = { ...existing, ...data, updatedAt: new Date() } as Campaign;
      if (typeof (data.promptVersion as { increment?: number })?.increment === 'number') {
        next.promptVersion = existing.promptVersion + 1;
      }
      mockCampaigns.set(id, next);
      return next;
    }),
    delete: vi.fn(async (id: string) => {
      mockCampaigns.delete(id);
    }),
    list: vi.fn(async (filters: { organizationId: string }) => ({
      items: Array.from(mockCampaigns.values()).filter((c) => c.organizationId === filters.organizationId),
      nextCursor: null,
    })),
    logEvent: vi.fn(async () => {}),
    getRecentEvents: vi.fn(async () => []),
  },
}));

vi.mock('../repositories/job.repository.js', () => ({
  jobRepository: {
    findLastCompletedCheckpoint: vi.fn(async (campaignId: string, stage: string) => {
      return mockCheckpoints.get(`${campaignId}:${stage}`) ?? null;
    }),
    listByCampaign: vi.fn(async () => []),
    cancelPendingBatches: vi.fn(async () => {}),
  },
}));

vi.mock('../queues/qualification.queues.js', () => ({
  enqueueStageJob: vi.fn(async (payload: { campaignId: string; stage: string; batchNumber: number; cursor?: string | null }) => {
    enqueuedJobs.push(payload);
  }),
}));

vi.mock('../services/storage.service.js', () => ({
  storageService: {
    getPresignedUploadUrl: vi.fn(async (key: string) => `https://storage.local/upload/${key}`),
    getPresignedDownloadUrl: vi.fn(async (key: string) => `https://storage.local/download/${key}`),
    getObjectSize: vi.fn(async (key: string) => mockStorageObjectSizes.get(key) ?? 1024),
  },
}));

import { createApp } from '../app.js';
import { MAX_UPLOAD_BYTES } from '../validators/api.schemas.js';

describe('Campaign lifecycle, pause/resume, retry & recovery API integration', () => {
  const app = createApp();

  beforeEach(async () => {
    const { env } = await import('../lib/env.js');
    env.AUTH_REQUIRED = false;
    mockUsers.clear();
    mockCampaigns.clear();
    mockCheckpoints.clear();
    mockStorageObjectSizes.clear();
    enqueuedJobs.length = 0;
  });

  it('creates campaign, validates inputs, saves prompts, starts, pauses, resumes from checkpoint, and retries failed stage', async () => {
    // 1. Validation error on short name
    const badRes = await request(app).post('/api/campaigns').send({ name: 'A' });
    expect(badRes.status).toBe(400);

    // 2. Create campaign
    const createRes = await request(app).post('/api/campaigns').send({ name: 'Q1 Outbound SaaS' });
    expect(createRes.status).toBe(201);
    const campaignId = createRes.body.data.id as string;

    // 3. Presign upload
    const presignRes = await request(app)
      .post(`/api/campaigns/${campaignId}/uploads/presign`)
      .send({ fileType: 'csv', fileName: 'leads.csv', contentType: 'text/csv', fileSizeBytes: 1024 });
    expect(presignRes.status).toBe(200);
    expect(presignRes.body.data.uploadUrl).toContain('https://storage.local/upload/');

    // 4. Start import
    const csvKey = presignRes.body.data.fileKey as string;
    const pdfPresignRes = await request(app)
      .post(`/api/campaigns/${campaignId}/uploads/presign`)
      .send({ fileType: 'icp_pdf', fileName: 'icp.pdf', contentType: 'application/pdf', fileSizeBytes: 1024 });
    expect(pdfPresignRes.status).toBe(200);
    const icpKey = pdfPresignRes.body.data.fileKey as string;

    const importRes = await request(app)
      .post(`/api/campaigns/${campaignId}/import`)
      .send({ csvFileKey: csvKey, icpFileKey: icpKey });
    expect(importRes.status).toBe(202);
    expect(enqueuedJobs[0]).toMatchObject({ campaignId, stage: 'IMPORT', batchNumber: 1 });

    // Simulate preprocessing finished -> AWAITING_PROMPT_REVIEW
    const camp = mockCampaigns.get(campaignId)!;
    mockCampaigns.set(campaignId, {
      ...camp,
      status: 'AWAITING_PROMPT_REVIEW',
      remainingAfterPreprocessing: 150,
    });

    // 5. Cannot start before saving prompts
    const earlyStartRes = await request(app).post(`/api/campaigns/${campaignId}/start`);
    expect(earlyStartRes.status).toBe(400);

    // 6. Save prompts
    const promptRes = await request(app)
      .patch(`/api/campaigns/${campaignId}/prompts`)
      .send({
        companyFitPrompt: 'Evaluate B2B SaaS companies with 20+ employees in North America.',
        titleFitPrompt: 'Evaluate VP, Director, or Head of Sales / Revenue Operations.',
      });
    expect(promptRes.status).toBe(200);
    expect(promptRes.body.data.promptVersion).toBe(1);

    // 7. Start qualification
    const startRes = await request(app).post(`/api/campaigns/${campaignId}/start`);
    expect(startRes.status).toBe(202);
    expect(startRes.body.data.status).toBe('COMPANY_FIT');
    const promptEditRes = await request(app)
      .patch(`/api/campaigns/${campaignId}/prompts`)
      .send({
        companyFitPrompt: 'Evaluate B2B SaaS companies with 20+ employees in North America.',
        titleFitPrompt: 'Evaluate VP, Director, or Head of Sales / Revenue Operations.',
      });
    expect(promptEditRes.status).toBe(409);

    // 8. Pause campaign & simulate batch 4 checkpoint completed
    const pauseRes = await request(app).post(`/api/campaigns/${campaignId}/pause`);
    expect(pauseRes.status).toBe(200);
    expect(pauseRes.body.data.status).toBe('PAUSED');
    const restartRes = await request(app).post(`/api/campaigns/${campaignId}/start`);
    expect(restartRes.status).toBe(409);
    expect(mockCampaigns.get(campaignId)?.status).toBe('PAUSED');

    mockCheckpoints.set(`${campaignId}:COMPANY_FIT`, {
      id: 'job_4',
      campaignId,
      stage: 'COMPANY_FIT',
      batchNumber: 4,
      status: 'COMPLETED',
      attemptCount: 1,
      cursor: 'lead_cursor_200',
      startedAt: new Date(),
      completedAt: new Date(),
      errorMessage: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // 9. Resume by asking the coordinator to schedule only unfinished work.
    const resumeRes = await request(app).post(`/api/campaigns/${campaignId}/resume`);
    expect(resumeRes.status).toBe(202);
    expect(resumeRes.body.data.status).toBe('COMPANY_FIT');
    const lastJob = enqueuedJobs[enqueuedJobs.length - 1];
    expect(lastJob).toMatchObject({
      campaignId,
      stage: 'COMPANY_FIT',
      batchNumber: 0,
    });

    // 10. Simulate failure and retry from failed stage
    mockCampaigns.set(campaignId, {
      ...mockCampaigns.get(campaignId)!,
      status: 'FAILED',
      lastFailedStage: 'TITLE_FIT',
      currentStage: 'TITLE_FIT',
    });
    const retryRes = await request(app).post(`/api/campaigns/${campaignId}/retry`);
    expect(retryRes.status).toBe(202);
    expect(retryRes.body.data.status).toBe('TITLE_FIT');
  });

  it('reports post-processing progress without counting import-time domain drops', async () => {
    const createRes = await request(app).post('/api/campaigns').send({ name: 'Progress test' });
    const campaignId = createRes.body.data.id as string;
    mockCampaigns.set(campaignId, {
      ...mockCampaigns.get(campaignId)!,
      status: 'POST_PROCESSING',
      currentStage: 'POST_PROCESSING',
      totalImported: 2977,
      remainingAfterPreprocessing: 2564,
      titleFitCount: 5,
      domainMismatchDropCount: 413,
      postProcessingProcessedCount: 3,
      finalQualifiedCount: 3,
    });

    const response = await request(app).get(`/api/campaigns/${campaignId}/progress`);

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      processedLeads: 3,
      totalLeadsForStage: 5,
    });
  });

  it('enforces registration, login, JWT auth, and organization-level data isolation', async () => {
    const { env } = await import('../lib/env.js');
    const prevSecret = env.JWT_SECRET;
    const prevAuthRequired = env.AUTH_REQUIRED;
    env.JWT_SECRET = 'test-secret-with-at-least-32-characters-long';
    env.AUTH_REQUIRED = true;

    try {
      // Unauthenticated request rejected
      const unauthRes = await request(app).get('/api/campaigns');
      expect(unauthRes.status).toBe(401);

      // Register Org A user
      const regA = await request(app).post('/api/auth/register').send({
        email: 'alice@orga.com',
        password: 'Password123!',
        name: 'Alice',
      });
      expect(regA.status).toBe(201);
      const tokenA = regA.body.data.token as string;
      expect(tokenA).toBeTruthy();

      // Duplicate email rejected
      const dupRes = await request(app).post('/api/auth/register').send({
        email: 'alice@orga.com',
        password: 'Password123!',
      });
      expect(dupRes.status).toBe(409);

      // Login works
      const loginA = await request(app).post('/api/auth/login').send({
        email: 'alice@orga.com',
        password: 'Password123!',
      });
      expect(loginA.status).toBe(200);

      // Register Org B user
      const regB = await request(app).post('/api/auth/register').send({
        email: 'bob@orgb.com',
        password: 'Password123!',
        name: 'Bob',
      });
      expect(regB.status).toBe(201);
      const tokenB = regB.body.data.token as string;

      // Alice creates a campaign
      const createA = await request(app)
        .post('/api/campaigns')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ name: 'Org A Secret Campaign' });
      expect(createA.status).toBe(201);
      const campAId = createA.body.data.id as string;

      // Bob cannot see Alice's campaign in list
      const listB = await request(app)
        .get('/api/campaigns')
        .set('Authorization', `Bearer ${tokenB}`);
      expect(listB.status).toBe(200);
      expect(listB.body.data).toHaveLength(0);

      // Bob cannot access, update, presign, or export Alice's campaign
      const getB = await request(app)
        .get(`/api/campaigns/${campAId}`)
        .set('Authorization', `Bearer ${tokenB}`);
      expect(getB.status).toBe(403);

      const exportB = await request(app)
        .post(`/api/campaigns/${campAId}/exports`)
        .set('Authorization', `Bearer ${tokenB}`);
      expect(exportB.status).toBe(403);
    } finally {
      env.JWT_SECRET = prevSecret;
      env.AUTH_REQUIRED = prevAuthRequired;
    }
  });

  it('validates upload file types, prevents cross-campaign file key reuse, and allows corrected PDF retry', async () => {
    const createRes = await request(app).post('/api/campaigns').send({ name: 'Upload Validation' });
    const campaignId = createRes.body.data.id as string;

    // Invalid CSV extension
    const badCsv = await request(app)
      .post(`/api/campaigns/${campaignId}/uploads/presign`)
      .send({ fileType: 'csv', fileName: 'leads.exe', contentType: 'text/csv' });
    expect(badCsv.status).toBe(400);

    // Invalid PDF content type
    const badPdf = await request(app)
      .post(`/api/campaigns/${campaignId}/uploads/presign`)
      .send({ fileType: 'icp_pdf', fileName: 'icp.pdf', contentType: 'text/plain' });
    expect(badPdf.status).toBe(400);

    // Cross-campaign key reuse blocked
    const crossKey = await request(app)
      .post(`/api/campaigns/${campaignId}/import`)
      .send({ csvFileKey: 'campaigns/other_camp/csv/leads.csv', icpFileKey: `campaigns/${campaignId}/icp_pdf/icp.pdf` });
    expect(crossKey.status).toBe(403);

    // Failed PDF extraction -> presign replacement PDF keeps FAILED status so retry works
    mockCampaigns.set(campaignId, {
      ...mockCampaigns.get(campaignId)!,
      status: 'FAILED',
      lastFailedStage: 'GENERATE_PROMPTS',
      currentStage: 'GENERATE_PROMPTS',
      errorMessage: 'Corrupted PDF',
    });

    const replacePdf = await request(app)
      .post(`/api/campaigns/${campaignId}/uploads/presign`)
      .send({
        fileType: 'icp_pdf',
        fileName: 'fixed-icp.pdf',
        contentType: 'application/pdf',
        fileSizeBytes: 1024,
      });
    expect(replacePdf.status).toBe(200);
    expect(mockCampaigns.get(campaignId)!.status).toBe('FAILED');

    const retryPdf = await request(app).post(`/api/campaigns/${campaignId}/retry`);
    expect(retryPdf.status).toBe(202);
    expect(enqueuedJobs[enqueuedJobs.length - 1]).toMatchObject({
      campaignId,
      stage: 'GENERATE_PROMPTS',
      batchNumber: 1,
    });

    // Cancel and delete campaign
    const cancelRes = await request(app).post(`/api/campaigns/${campaignId}/cancel`);
    expect(cancelRes.status).toBe(200);
    const deleteRes = await request(app).delete(`/api/campaigns/${campaignId}`);
    expect(deleteRes.status).toBe(200);
    expect(mockCampaigns.has(campaignId)).toBe(false);
  });

  it('requires declared upload sizes and rejects oversized stored objects before queueing import', async () => {
    const createRes = await request(app).post('/api/campaigns').send({ name: 'Upload Size Limit' });
    const campaignId = createRes.body.data.id as string;

    const missingSize = await request(app)
      .post(`/api/campaigns/${campaignId}/uploads/presign`)
      .send({ fileType: 'csv', fileName: 'leads.csv', contentType: 'text/csv' });
    expect(missingSize.status).toBe(400);

    const tooLarge = await request(app)
      .post(`/api/campaigns/${campaignId}/uploads/presign`)
      .send({
        fileType: 'csv',
        fileName: 'leads.csv',
        contentType: 'text/csv',
        fileSizeBytes: MAX_UPLOAD_BYTES + 1,
      });
    expect(tooLarge.status).toBe(400);

    const csvPresign = await request(app)
      .post(`/api/campaigns/${campaignId}/uploads/presign`)
      .send({
        fileType: 'csv',
        fileName: 'leads.csv',
        contentType: 'text/csv',
        fileSizeBytes: 1024,
      });
    const pdfPresign = await request(app)
      .post(`/api/campaigns/${campaignId}/uploads/presign`)
      .send({
        fileType: 'icp_pdf',
        fileName: 'icp.pdf',
        contentType: 'application/pdf',
        fileSizeBytes: 1024,
      });
    const csvKey = csvPresign.body.data.fileKey as string;
    const pdfKey = pdfPresign.body.data.fileKey as string;
    mockStorageObjectSizes.set(csvKey, MAX_UPLOAD_BYTES + 1);

    const importRes = await request(app)
      .post(`/api/campaigns/${campaignId}/import`)
      .send({ csvFileKey: csvKey, icpFileKey: pdfKey });

    expect(importRes.status).toBe(400);
    expect(enqueuedJobs).toHaveLength(0);
  });
});
