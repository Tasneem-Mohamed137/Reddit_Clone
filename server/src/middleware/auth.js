import { env } from '../config/env.js';
import { userRepo } from '../repositories/index.js';
import { AppError } from '../utils/AppError.js';
import { COOKIE_NAME, verifyAccessToken } from '../utils/token.js';

const readPayload = (req) => {
  const token = req.cookies?.[COOKIE_NAME];
  if (!token) return null;
  try {
    return verifyAccessToken(token);
  } catch {
    return null;
  }
};

export const requireAuth = async (req, _res, next) => {
  const payload = readPayload(req);
  if (!payload?.sub) return next(AppError.unauthorized());
  const user = await userRepo.findById(payload.sub);
  if (!user) return next(AppError.unauthorized('Account no longer exists'));
  if ((payload.v ?? 0) !== (user.tokenVersion ?? 0)) {
    return next(AppError.unauthorized('Session has been invalidated'));
  }
  req.userId = user.id;
  req.user = user;
  next();
};

export const optionalAuth = async (req, _res, next) => {
  const payload = readPayload(req);
  if (payload?.sub) {
    const user = await userRepo.findById(payload.sub);
    if (user && (payload.v ?? 0) === (user.tokenVersion ?? 0)) {
      req.userId = user.id;
      req.user = user;
    }
  }
  next();
};

export const requireVerifiedEmail = (req, _res, next) => {
  if (!req.user) return next(AppError.unauthorized());
  if (!req.user.emailVerified) {
    return next(AppError.forbidden('Please verify your email address first', 'EMAIL_NOT_VERIFIED'));
  }
  next();
};

export const requireRole = (...roles) => (req, _res, next) => {
  if (!req.user) return next(AppError.unauthorized());
  if (!roles.includes(req.user.role ?? 'user')) {
    return next(AppError.forbidden('Insufficient permissions'));
  }
  next();
};

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const requireSameOrigin = (req, _res, next) => {
  if (!MUTATING.has(req.method)) return next();
  if (req.headers.origin && req.headers.origin !== env.clientOrigin) {
    return next(AppError.forbidden('Cross-origin request blocked', 'CSRF_ORIGIN_MISMATCH'));
  }
  if (!req.headers.origin && req.headers.referer) {
    try {
      if (new URL(req.headers.referer).origin !== env.clientOrigin) {
        return next(AppError.forbidden('Cross-origin referer blocked', 'CSRF_ORIGIN_MISMATCH'));
      }
    } catch {
      return next(AppError.forbidden('Invalid referer header', 'CSRF_ORIGIN_MISMATCH'));
    }
  }
  next();
};
