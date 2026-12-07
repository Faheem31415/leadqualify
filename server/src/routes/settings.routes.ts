import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { validateRequest } from '../middleware/validate.js';
import {
  clearProviderTelemetry,
  getLlmSettingsOverview,
  testConfiguredProvider,
} from '../services/llm.service.js';

const asyncHandler =
  (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

const testProviderBodySchema = z.object({
  providerId: z.string().trim().min(1).max(64),
});

const resetCooldownBodySchema = z.object({
  providerId: z.string().trim().min(1).max(64).optional(),
});

export const settingsRouter = Router();

settingsRouter.get(
  '/llm',
  asyncHandler(async (_req, res) => {
    const overview = await getLlmSettingsOverview();
    res.json({ data: overview });
  }),
);

settingsRouter.post(
  '/llm/test',
  validateRequest({ body: testProviderBodySchema }),
  asyncHandler(async (req, res) => {
    const result = await testConfiguredProvider(String(req.body.providerId));
    res.json({ data: result });
  }),
);

settingsRouter.post(
  '/llm/reset',
  validateRequest({ body: resetCooldownBodySchema }),
  asyncHandler(async (req, res) => {
    await clearProviderTelemetry(
      typeof req.body.providerId === 'string' ? req.body.providerId : undefined,
    );
    res.json({ data: { cleared: true } });
  }),
);
