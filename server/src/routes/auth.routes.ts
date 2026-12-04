import { Router, type NextFunction, type Request, type Response } from 'express';
import { authController } from '../controllers/auth.controller.js';
import { authMiddleware } from '../middleware/auth.js';
import { validateRequest } from '../middleware/validate.js';
import {
  loginBodySchema,
  logoutBodySchema,
  passwordResetBodySchema,
  passwordResetRequestBodySchema,
  refreshBodySchema,
  registerBodySchema,
} from '../validators/api.schemas.js';

const asyncHandler =
  (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

export const authRouter = Router();

authRouter.post(
  '/register',
  validateRequest({ body: registerBodySchema }),
  asyncHandler((req, res) => authController.register(req, res)),
);

authRouter.post(
  '/login',
  validateRequest({ body: loginBodySchema }),
  asyncHandler((req, res) => authController.login(req, res)),
);

authRouter.get(
  '/me',
  authMiddleware,
  asyncHandler((req, res) => authController.me(req, res)),
);

authRouter.post(
  '/refresh',
  validateRequest({ body: refreshBodySchema }),
  asyncHandler((req, res) => authController.refresh(req, res)),
);

authRouter.post(
  '/logout',
  authMiddleware,
  validateRequest({ body: logoutBodySchema }),
  asyncHandler((req, res) => authController.logout(req, res)),
);

authRouter.post(
  '/password-reset/request',
  validateRequest({ body: passwordResetRequestBodySchema }),
  asyncHandler((req, res) => authController.requestPasswordReset(req, res)),
);

authRouter.post(
  '/password-reset',
  validateRequest({ body: passwordResetBodySchema }),
  asyncHandler((req, res) => authController.resetPassword(req, res)),
);
