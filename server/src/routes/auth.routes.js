import { Router } from 'express';
import { authController } from '../controllers/auth.controller.js';
import { env } from '../config/env.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import {
  changePasswordSchema,
  emailBodySchema,
  googleCallbackSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  tokenBodySchema,
  usernameQuerySchema,
} from '../services/auth.service.js';

export const authRouter = Router();

// Slows down password guessing: at most AUTH_RATE_LIMIT_MAX register/login attempts per minute per IP.
const authLimit = rateLimit({ windowMs: 60_000, max: env.authRateLimitMax });
const sensitiveLimit = rateLimit({ windowMs: 60_000, max: Math.max(env.authRateLimitMax, 30) });

authRouter.post('/register', authLimit, validate(registerSchema), authController.register);
authRouter.post('/login', authLimit, validate(loginSchema), authController.login);
authRouter.post('/refresh', sensitiveLimit, authController.refresh);
authRouter.post('/logout', authController.logout);
authRouter.post('/logout-all', requireAuth, sensitiveLimit, authController.logoutAll);
authRouter.get('/me', requireAuth, authController.me);
authRouter.get('/username-available', validate(usernameQuerySchema, 'query'), authController.usernameAvailable);

authRouter.get('/verify-email', authLimit, authController.verifyEmail);
authRouter.post('/verify-email', authLimit, validate(tokenBodySchema), authController.verifyEmail);
authRouter.post('/resend-verification', requireAuth, authLimit, authController.resendVerification);

authRouter.post('/change-password', requireAuth, sensitiveLimit, validate(changePasswordSchema), authController.changePassword);
authRouter.post('/forgot-password', authLimit, validate(emailBodySchema), authController.forgotPassword);
authRouter.post('/reset-password', authLimit, validate(resetPasswordSchema), authController.resetPassword);

authRouter.get('/sessions', requireAuth, authController.sessions);
authRouter.delete('/sessions/:id', requireAuth, authController.revokeSession);
authRouter.get('/security-events', requireAuth, authController.securityEvents);
authRouter.get('/admin/security-logs', requireAuth, requireRole('admin'), authController.adminSecurityLogs);

authRouter.get('/oauth/google/url', authLimit, authController.googleOAuthUrl);
authRouter.post('/oauth/google/callback', authLimit, validate(googleCallbackSchema), authController.googleOAuthCallback);
