import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env.js';
import { sessionRepo, userRepo } from '../repositories/index.js';
import { newId } from '../repositories/mongo/models.js';
import { AppError } from '../utils/AppError.js';
import { hashPassword, randomToken, sha256, verifyPassword } from '../utils/crypto.js';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../utils/token.js';
import { emailService } from './email.service.js';
import { securityLogService } from './securityLog.service.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60_000;
const VERIFY_TTL_MS = 24 * 60 * 60_000;
const RESET_TTL_MS = 60 * 60_000;
const REFRESH_TTL_MS = 30 * 24 * 60 * 60_000;
const PASSWORD_HISTORY_LIMIT = 5;

const WEAK_PASSWORDS = new Set(['password', 'password123', '12345678', 'qwerty123', 'letmein123', 'admin123']);

export const passwordSchema = z
  .string()
  .min(8, 'At least 8 characters')
  .max(72)
  .refine((p) => /[A-Z]/.test(p) && /[a-z]/.test(p) && /\d/.test(p), {
    message: 'Password must include uppercase, lowercase, and a number',
  })
  .refine((p) => !WEAK_PASSWORDS.has(p.toLowerCase()), {
    message: 'Password is too common',
  });

export const registerSchema = z.object({
  email: z.string().trim().email().max(254).transform((e) => e.toLowerCase()),
  username: z.string().trim().regex(/^[A-Za-z0-9_-]{3,20}$/, '3-20 characters: letters, numbers, _ or -'),
  password: passwordSchema,
});

export const loginSchema = z.object({
  identifier: z.string().trim().min(1),
  password: z.string().min(1),
});

export const usernameQuerySchema = z.object({ username: z.string().trim().min(1) });
export const tokenBodySchema = z.object({ token: z.string().trim().min(1) });
export const emailBodySchema = z.object({ email: z.string().trim().email().max(254).transform((e) => e.toLowerCase()) });
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema });
export const resetPasswordSchema = z.object({ token: z.string().trim().min(1), newPassword: passwordSchema });
export const googleCallbackSchema = z.object({
  code: z.string().trim().min(1),
  state: z.string().trim().min(1),
});

export const toPublicUser = (user) => ({
  id: user.id,
  username: user.username,
  displayName: user.displayName,
  bio: user.bio,
  avatarUrl: user.avatarUrl,
  birthDate: user.birthDate ?? null,
  karma: user.karma,
  isBot: Boolean(user.isBot),
  createdAt: user.createdAt,
});

export const toSelf = (user) => ({
  ...toPublicUser(user),
  email: user.email,
  role: user.role ?? 'user',
  emailVerified: Boolean(user.emailVerified),
  googleLinked: (user.oauthProviders ?? []).some((p) => p.provider === 'google'),
});

const ensureNotReusedPassword = async (user, newPassword) => {
  const candidates = [user.passwordHash, ...(user.passwordHistory ?? [])].filter(Boolean);
  for (const oldHash of candidates) {
    if (await verifyPassword(newPassword, oldHash)) {
      throw AppError.badRequest(
        `You cannot reuse any of your last ${PASSWORD_HISTORY_LIMIT} passwords`,
        'PASSWORD_REUSED',
      );
    }
  }
};

const issueSession = async (user, meta = {}, { logEvent = true } = {}) => {
  const sessionId = newId();
  const familyId = newId();
  const refreshToken = signRefreshToken(user.id, sessionId, user.tokenVersion ?? 0);
  await sessionRepo.create({
    id: sessionId,
    familyId,
    userId: user.id,
    tokenHash: sha256(refreshToken),
    userAgent: meta.userAgent ?? 'unknown',
    ip: meta.ip ?? 'unknown',
    expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
  });
  if (logEvent) {
    await securityLogService.record({
      event: 'session.created',
      userId: user.id,
      ip: meta.ip,
      userAgent: meta.userAgent,
      resourceId: sessionId,
    });
  }
  return {
    user: toSelf(user),
    token: signAccessToken(user.id, user.tokenVersion ?? 0),
    refreshToken,
  };
};

const sendVerificationEmail = async (user) => {
  const rawToken = randomToken(32);
  await userRepo.updateSecurityById(user.id, {
    verificationTokenHash: sha256(rawToken),
    verificationTokenExpiresAt: new Date(Date.now() + VERIFY_TTL_MS),
  });
  const url = `${env.clientOrigin}/verify-email?token=${rawToken}`;
  await emailService.send({
    to: user.email,
    subject: 'Verify your Reddit Clone email',
    text: `Click to verify your email: ${url}`,
    url,
  });
  return rawToken;
};

export const authService = {
  async register({ email, username, password }, meta = {}) {
    if (username.toLowerCase() === 'snoo_ai') throw AppError.conflict('Username is already taken');
    if (await userRepo.findByEmail(email)) throw AppError.conflict('Email is already registered');
    if (await userRepo.usernameExists(username)) throw AppError.conflict('Username is already taken');

    const { passwordHash, passwordSalt } = await hashPassword(password);
    const user = await userRepo.create({ email, username, passwordHash, passwordSalt, emailVerified: false });
    await sendVerificationEmail(user);
    await securityLogService.record({ event: 'auth.register', userId: user.id, ip: meta.ip, userAgent: meta.userAgent });
    if (env.requireVerifiedEmail) {
      return { user: toSelf(user), token: null, refreshToken: null, requiresVerification: true };
    }
    return issueSession(user, meta);
  },

  async login({ identifier, password }, meta = {}) {
    const user = identifier.includes('@')
      ? await userRepo.findByEmail(identifier.toLowerCase())
      : await userRepo.findByUsername(identifier);

    // Bot/system accounts can never be logged into; return generic error so existence is not leaked.
    if (user?.isBot) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect username/email or password');
    }

    if (user?.lockUntil && new Date(user.lockUntil) > new Date()) {
      await securityLogService.record({
        event: 'auth.login_locked',
        userId: user.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        success: false,
      });
      throw new AppError(423, 'ACCOUNT_LOCKED', 'Account temporarily locked due to too many failed login attempts');
    }

    const valid = user && (await verifyPassword(password, user.passwordHash));
    if (!valid) {
      if (user) {
        const updated = await userRepo.recordFailedLogin(user.id, MAX_FAILED_ATTEMPTS, LOCK_DURATION_MS);
        const lockedNow = (updated?.failedLoginAttempts ?? 0) >= MAX_FAILED_ATTEMPTS;
        await securityLogService.record({
          event: lockedNow ? 'auth.account_locked' : 'auth.login_failed',
          userId: user.id,
          ip: meta.ip,
          userAgent: meta.userAgent,
          success: false,
        });
      }
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect username/email or password');
    }

    if (env.requireVerifiedEmail && !user.emailVerified) {
      await securityLogService.record({
        event: 'auth.login_unverified',
        userId: user.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        success: false,
      });
      throw AppError.forbidden('Please verify your email address before logging in. Check your inbox for the verification link.', 'EMAIL_NOT_VERIFIED');
    }

    if ((user.failedLoginAttempts ?? 0) > 0 || user.lockUntil) {
      await userRepo.updateSecurityById(user.id, { failedLoginAttempts: 0, lockUntil: null });
    }

    const suspiciousCheck = await securityLogService.detectSuspiciousLogin({
      userId: user.id,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    await securityLogService.record({
      event: 'auth.login',
      userId: user.id,
      ip: meta.ip,
      userAgent: meta.userAgent,
      suspicious: suspiciousCheck.suspicious,
      meta: suspiciousCheck.suspicious ? { reasons: suspiciousCheck.reasons } : null,
    });

    return issueSession(user, meta, { logEvent: false });
  },

  async refresh(rawRefreshToken, meta = {}) {
    if (!rawRefreshToken) throw AppError.unauthorized('Missing refresh token');
    let payload;
    try {
      payload = verifyRefreshToken(rawRefreshToken);
    } catch {
      throw AppError.unauthorized('Invalid refresh token');
    }

    const user = await userRepo.findById(payload.sub);
    if (!user || (payload.v ?? 0) !== (user.tokenVersion ?? 0)) {
      throw AppError.unauthorized('Session invalidated');
    }

    const newRefreshToken = signRefreshToken(user.id, payload.sid, user.tokenVersion ?? 0);
    const rotated = await sessionRepo.rotateAtomic(
      payload.sid,
      sha256(rawRefreshToken),
      sha256(newRefreshToken),
      new Date(Date.now() + REFRESH_TTL_MS),
    );

    if (!rotated) {
      const existing = await sessionRepo.findById(payload.sid);
      if (existing) {
        // Reuse or revoked-session refresh attempt: revoke the entire token family + invalidate access tokens.
        await sessionRepo.revokeFamily(existing.familyId);
        await userRepo.incrementTokenVersion(user.id);
        await securityLogService.record({
          event: 'session.reuse_detected',
          userId: user.id,
          ip: meta.ip,
          userAgent: meta.userAgent,
          resourceId: existing.id,
          success: false,
          suspicious: true,
        });
        throw AppError.unauthorized('Refresh token reuse detected');
      }
      throw AppError.unauthorized('Refresh session expired or revoked');
    }

    return {
      user: toSelf(user),
      token: signAccessToken(user.id, user.tokenVersion ?? 0),
      refreshToken: newRefreshToken,
    };
  },

  async logout(rawRefreshToken, meta = {}) {
    if (!rawRefreshToken) return;
    try {
      const payload = verifyRefreshToken(rawRefreshToken);
      await sessionRepo.revokeById(payload.sid, payload.sub);
      await securityLogService.record({
        event: 'auth.logout',
        userId: payload.sub,
        ip: meta.ip,
        userAgent: meta.userAgent,
        resourceId: payload.sid,
      });
    } catch {
      // Ignore malformed/expired token on logout
    }
  },

  async verifyEmail(rawToken, meta = {}) {
    const user = await userRepo.findByVerificationTokenHash(sha256(rawToken));
    if (!user) throw AppError.badRequest('Invalid or expired verification token', 'INVALID_VERIFICATION_TOKEN');
    const updated = await userRepo.updateSecurityById(user.id, {
      emailVerified: true,
      verificationTokenHash: null,
      verificationTokenExpiresAt: null,
    });
    await securityLogService.record({ event: 'auth.email_verified', userId: user.id, ip: meta.ip, userAgent: meta.userAgent });
    return { user: toSelf(updated) };
  },

  async resendVerification(userId, meta = {}) {
    const user = await userRepo.findById(userId);
    if (!user) throw AppError.unauthorized();
    if (user.isBot || user.emailVerified) return { alreadyVerified: true };
    await sendVerificationEmail(user);
    await securityLogService.record({ event: 'auth.verification_resent', userId: user.id, ip: meta.ip, userAgent: meta.userAgent });
    return { sent: true };
  },

  async changePassword(userId, { currentPassword, newPassword }, meta = {}) {
    const user = await userRepo.findById(userId);
    if (!user) throw AppError.unauthorized();
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect');
    }
    await ensureNotReusedPassword(user, newPassword);

    const { passwordHash, passwordSalt } = await hashPassword(newPassword);
    const nextHistory = [user.passwordHash, ...(user.passwordHistory ?? [])].slice(0, PASSWORD_HISTORY_LIMIT);
    await userRepo.updateSecurityById(user.id, { passwordHash, passwordSalt, passwordHistory: nextHistory });
    const updated = await userRepo.incrementTokenVersion(user.id);
    await sessionRepo.revokeAllForUser(user.id);
    await securityLogService.record({ event: 'auth.password_changed', userId: user.id, ip: meta.ip, userAgent: meta.userAgent });
    await emailService.send({
      to: user.email,
      subject: 'Your Reddit Clone password was changed',
      text: 'Your Reddit Clone account password was just changed. If this was not you, reset your password immediately.',
    });
    return issueSession(updated, meta);
  },

  async forgotPassword(email, meta = {}) {
    const user = await userRepo.findByEmail(email);
    if (user && !user.isBot) {
      const rawToken = randomToken(32);
      await userRepo.updateSecurityById(user.id, {
        resetTokenHash: sha256(rawToken),
        resetTokenExpiresAt: new Date(Date.now() + RESET_TTL_MS),
      });
      const url = `${env.clientOrigin}/reset-password?token=${rawToken}`;
      await emailService.send({
        to: user.email,
        subject: 'Reset your Reddit Clone password',
        text: `Click to reset your password: ${url}`,
        url,
      });
      await securityLogService.record({ event: 'auth.password_reset_requested', userId: user.id, ip: meta.ip, userAgent: meta.userAgent });
    }
    return { message: 'If that email exists, a reset link has been sent.' };
  },

  async resetPassword({ token, newPassword }, meta = {}) {
    const user = await userRepo.findByResetTokenHash(sha256(token));
    if (!user || user.isBot) throw AppError.badRequest('Invalid or expired reset token', 'INVALID_RESET_TOKEN');
    await ensureNotReusedPassword(user, newPassword);

    const { passwordHash, passwordSalt } = await hashPassword(newPassword);
    const nextHistory = [user.passwordHash, ...(user.passwordHistory ?? [])].slice(0, PASSWORD_HISTORY_LIMIT);
    await userRepo.updateSecurityById(user.id, {
      passwordHash,
      passwordSalt,
      passwordHistory: nextHistory,
      resetTokenHash: null,
      resetTokenExpiresAt: null,
      failedLoginAttempts: 0,
      lockUntil: null,
    });
    await userRepo.incrementTokenVersion(user.id);
    await sessionRepo.revokeAllForUser(user.id);
    await securityLogService.record({ event: 'auth.password_reset_completed', userId: user.id, ip: meta.ip, userAgent: meta.userAgent });
    return { reset: true };
  },

  async logoutAll(userId, meta = {}) {
    await userRepo.incrementTokenVersion(userId);
    await sessionRepo.revokeAllForUser(userId);
    await securityLogService.record({ event: 'auth.logout_all', userId, ip: meta.ip, userAgent: meta.userAgent });
  },

  async listSessions(userId) {
    const rows = await sessionRepo.listActiveForUser(userId);
    return rows.map((s) => ({
      id: s.id,
      userAgent: s.userAgent,
      browser: s.browser ?? 'Other',
      os: s.os ?? 'Other',
      device: s.device ?? 'Desktop',
      ip: s.ip,
      lastUsedAt: s.lastUsedAt,
      lastRefreshAt: s.lastRefreshAt ?? null,
      createdAt: s.createdAt,
    }));
  },

  async revokeSession(userId, sessionId, meta = {}) {
    const ok = await sessionRepo.revokeById(sessionId, userId);
    if (!ok) throw AppError.notFound('Session not found');
    await securityLogService.record({ event: 'session.revoked', userId, ip: meta.ip, userAgent: meta.userAgent, resourceId: sessionId });
  },

  getGoogleOAuthUrl() {
    if (!env.oauth.googleClientId) {
      throw new AppError(501, 'OAUTH_NOT_CONFIGURED', 'Google OAuth is not configured on this server');
    }
    const state = jwt.sign({ typ: 'oauth_state', provider: 'google' }, env.jwtSecret, { algorithm: 'HS256', expiresIn: '10m' });
    const redirectUri = `${env.clientOrigin}/oauth/google`;
    const params = new URLSearchParams({
      client_id: env.oauth.googleClientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  },

  async googleOAuthCallback({ code, state }, meta = {}) {
    let payload;
    try {
      payload = jwt.verify(state, env.jwtSecret, { algorithms: ['HS256'] });
    } catch {
      throw AppError.badRequest('Invalid or expired OAuth state', 'INVALID_OAUTH_STATE');
    }
    if (payload?.typ !== 'oauth_state' || payload?.provider !== 'google') {
      throw AppError.badRequest('Invalid OAuth state', 'INVALID_OAUTH_STATE');
    }
    if (!env.oauth.googleClientId || !env.oauth.googleClientSecret) {
      throw new AppError(501, 'OAUTH_NOT_CONFIGURED', 'Google OAuth is not configured on this server');
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: env.oauth.googleClientId,
        client_secret: env.oauth.googleClientSecret,
        redirect_uri: `${env.clientOrigin}/oauth/google`,
        grant_type: 'authorization_code',
      }).toString(),
    });
    if (!tokenRes.ok) {
      const errBody = await tokenRes.text().catch(() => '');
      console.error('[oauth] google token exchange failed:', tokenRes.status, errBody.slice(0, 300));
      throw new AppError(401, 'OAUTH_TOKEN_ERROR', 'Failed to exchange Google authorization code');
    }
    const tokenData = await tokenRes.json();
    if (!tokenData.access_token) {
      throw new AppError(401, 'OAUTH_TOKEN_ERROR', 'Google did not return an access token');
    }

    const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (!profileRes.ok) {
      const errBody = await profileRes.text().catch(() => '');
      console.error('[oauth] google userinfo failed:', profileRes.status, errBody.slice(0, 300));
      throw new AppError(401, 'OAUTH_PROFILE_ERROR', 'Failed to verify Google user identity');
    }
    const profile = await profileRes.json();
    if (!profile.sub || !profile.email) {
      throw new AppError(401, 'OAUTH_PROFILE_ERROR', 'Google account did not provide an email');
    }
    if (!profile.email_verified) {
      throw AppError.forbidden('Google email must be verified', 'EMAIL_NOT_VERIFIED');
    }

    const email = profile.email.toLowerCase();
    let user = (await userRepo.findByOAuth('google', profile.sub)) ?? (await userRepo.findByEmail(email));

    if (user?.isBot) {
      throw AppError.forbidden('Cannot link or sign in to a system bot account');
    }

    if (user) {
      const alreadyLinked = (user.oauthProviders ?? []).some(
        (p) => p.provider === 'google' && p.providerId === profile.sub,
      );
      const patch = {};
      if (!user.emailVerified) patch.emailVerified = true;
      if (!alreadyLinked) {
        patch.oauthProviders = [...(user.oauthProviders ?? []), { provider: 'google', providerId: profile.sub }];
      }
      if (Object.keys(patch).length > 0) user = await userRepo.updateSecurityById(user.id, patch);
    } else {
      const base = email.split('@')[0].replace(/[^A-Za-z0-9_-]/g, '').slice(0, 14) || 'user';
      const padded = base.length >= 3 ? base : `${base}user`.slice(0, 8);
      let username = padded;
      while (await userRepo.usernameExists(username)) {
        username = `${padded.slice(0, 14)}_${Math.floor(1000 + Math.random() * 9000)}`;
      }
      const { passwordHash, passwordSalt } = await hashPassword(randomToken(24));
      user = await userRepo.create({
        email,
        username,
        passwordHash,
        passwordSalt,
        emailVerified: true,
        oauthProviders: [{ provider: 'google', providerId: profile.sub }],
      });
      if (profile.name || profile.picture) {
        user = await userRepo.updateById(user.id, {
          ...(profile.name ? { displayName: String(profile.name).slice(0, 30) } : {}),
          ...(profile.picture ? { avatarUrl: String(profile.picture) } : {}),
        });
      }
    }

    await securityLogService.record({ event: 'auth.oauth_google', userId: user.id, ip: meta.ip, userAgent: meta.userAgent });
    return issueSession(user, meta, { logEvent: false });
  },

  async getSelf(userId) {
    const user = await userRepo.findById(userId);
    if (!user) throw AppError.unauthorized('Account no longer exists');
    return toSelf(user);
  },

  async isUsernameAvailable(username) {
    if (username.toLowerCase() === 'snoo_ai') return false;
    return !(await userRepo.usernameExists(username));
  },
};
