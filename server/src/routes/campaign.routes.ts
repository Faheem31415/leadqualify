import { Router, type NextFunction, type Request, type Response } from 'express';
import { campaignController } from '../controllers/campaign.controller.js';
import { validateRequest } from '../middleware/validate.js';
import {
  campaignIdParamsSchema,
  createCampaignBodySchema,
  listCampaignsQuerySchema,
  listLeadsQuerySchema,
  presignUploadBodySchema,
  requestExportBodySchema,
  startImportBodySchema,
  updateCampaignBodySchema,
  updatePromptsBodySchema,
} from '../validators/api.schemas.js';

const asyncHandler =
  (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

export const campaignRouter = Router();

campaignRouter.post(
  '/',
  validateRequest({ body: createCampaignBodySchema }),
  asyncHandler((req, res) => campaignController.create(req, res)),
);

campaignRouter.get(
  '/',
  validateRequest({ query: listCampaignsQuerySchema }),
  asyncHandler((req, res) => campaignController.list(req, res)),
);

campaignRouter.get(
  '/:campaignId',
  validateRequest({ params: campaignIdParamsSchema }),
  asyncHandler((req, res) => campaignController.getById(req, res)),
);

campaignRouter.patch(
  '/:campaignId',
  validateRequest({ params: campaignIdParamsSchema, body: updateCampaignBodySchema }),
  asyncHandler((req, res) => campaignController.update(req, res)),
);

campaignRouter.post(
  '/:campaignId/uploads/presign',
  validateRequest({ params: campaignIdParamsSchema, body: presignUploadBodySchema }),
  asyncHandler((req, res) => campaignController.presignUpload(req, res)),
);

campaignRouter.post(
  '/:campaignId/import',
  validateRequest({ params: campaignIdParamsSchema, body: startImportBodySchema }),
  asyncHandler((req, res) => campaignController.startImport(req, res)),
);

campaignRouter.get(
  '/:campaignId/progress',
  validateRequest({ params: campaignIdParamsSchema }),
  asyncHandler((req, res) => campaignController.getProgress(req, res)),
);

campaignRouter.patch(
  '/:campaignId/prompts',
  validateRequest({ params: campaignIdParamsSchema, body: updatePromptsBodySchema }),
  asyncHandler((req, res) => campaignController.savePrompts(req, res)),
);

campaignRouter.post(
  '/:campaignId/start',
  validateRequest({ params: campaignIdParamsSchema }),
  asyncHandler((req, res) => campaignController.start(req, res)),
);

campaignRouter.post(
  '/:campaignId/pause',
  validateRequest({ params: campaignIdParamsSchema }),
  asyncHandler((req, res) => campaignController.pause(req, res)),
);

campaignRouter.post(
  '/:campaignId/resume',
  validateRequest({ params: campaignIdParamsSchema }),
  asyncHandler((req, res) => campaignController.resume(req, res)),
);

campaignRouter.post(
  '/:campaignId/retry',
  validateRequest({ params: campaignIdParamsSchema }),
  asyncHandler((req, res) => campaignController.retry(req, res)),
);

campaignRouter.post(
  '/:campaignId/cancel',
  validateRequest({ params: campaignIdParamsSchema }),
  asyncHandler((req, res) => campaignController.cancel(req, res)),
);

campaignRouter.delete(
  '/:campaignId',
  validateRequest({ params: campaignIdParamsSchema }),
  asyncHandler((req, res) => campaignController.delete(req, res)),
);

campaignRouter.get(
  '/:campaignId/leads',
  validateRequest({ params: campaignIdParamsSchema, query: listLeadsQuerySchema }),
  asyncHandler((req, res) => campaignController.listLeads(req, res)),
);

campaignRouter.post(
  '/:campaignId/exports',
  validateRequest({ params: campaignIdParamsSchema, body: requestExportBodySchema }),
  asyncHandler((req, res) => campaignController.requestExport(req, res)),
);

campaignRouter.get(
  '/:campaignId/exports',
  validateRequest({ params: campaignIdParamsSchema }),
  asyncHandler((req, res) => campaignController.listExports(req, res)),
);

campaignRouter.get(
  '/:campaignId/summary',
  validateRequest({ params: campaignIdParamsSchema }),
  asyncHandler((req, res) => campaignController.getSummary(req, res)),
);
