import { z } from 'zod';

export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;

export const registerBodySchema = z.object({
  email: z.string().trim().email('Valid email address is required').max(254),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  name: z.string().trim().min(1).max(100).optional(),
});

export const loginBodySchema = z.object({
  email: z.string().trim().email('Valid email address is required').max(254),
  password: z.string().min(1, 'Password is required').max(128),
});

export const refreshBodySchema = z.object({
  refreshToken: z.string().min(32).max(512),
});

export const logoutBodySchema = z.object({
  refreshToken: z.string().min(32).max(512).optional(),
});

export const passwordResetRequestBodySchema = z.object({
  email: z.string().trim().email('Valid email address is required').max(254),
});

export const passwordResetBodySchema = z.object({
  token: z.string().min(32).max(512),
  password: z.string().min(12, 'Password must be at least 12 characters').max(128),
});

export const campaignIdParamsSchema = z.object({
  campaignId: z.string().min(1),
});

export const createCampaignBodySchema = z.object({
  name: z.string().trim().min(2, 'Campaign name must be at least 2 characters').max(120),
});

export const updateCampaignBodySchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  csvFileUrl: z.string().min(1).optional(),
  icpFileUrl: z.string().min(1).optional(),
});

export const listCampaignsQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(12),
  search: z.string().trim().optional(),
  status: z
    .enum([
      'DRAFT',
      'UPLOADING',
      'PREPROCESSING',
      'AWAITING_PROMPT_REVIEW',
      'COMPANY_FIT',
      'TITLE_FIT',
      'POST_PROCESSING',
      'COMPLETED',
      'PAUSED',
      'FAILED',
      'CANCELLED',
    ])
    .optional(),
});

export const presignUploadBodySchema = z.object({
  fileType: z.enum(['csv', 'icp_pdf']),
  fileName: z.string().min(1).max(255),
  contentType: z.string().min(1).max(150),
  fileSizeBytes: z.number().int().positive().max(MAX_UPLOAD_BYTES),
});

export const startImportBodySchema = z.object({
  csvFileKey: z.string().min(1),
  icpFileKey: z.string().min(1),
});

export const updatePromptsBodySchema = z.object({
  companyFitPrompt: z.string().trim().min(20, 'Company-fit prompt must be at least 20 characters'),
  titleFitPrompt: z.string().trim().min(20, 'Title-fit prompt must be at least 20 characters'),
});

export const leadStatusFilterSchema = z.enum([
  'ALL',
  'QUALIFIED',
  'DROPPED',
  'COMPANY_FIT_PASSED',
  'COMPANY_FIT_REJECTED',
  'TITLE_FIT_PASSED',
  'TITLE_FIT_REJECTED',
  'PREPROCESSED',
]);

export const requestExportBodySchema = z
  .object({
    status: leadStatusFilterSchema.default('QUALIFIED'),
    search: z.string().trim().optional(),
  })
  .default({ status: 'QUALIFIED' });

export const listLeadsQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  search: z.string().trim().optional(),
  includeTotal: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
  status: leadStatusFilterSchema.default('ALL'),
  sort: z
    .enum([
      'createdAt_desc',
      'createdAt_asc',
      'updatedAt_desc',
      'name_asc',
      'company_asc',
    ])
    .default('updatedAt_desc'),
});
