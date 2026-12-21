import { authService } from '../services/auth.service.js';
import { securityLogService } from '../services/securityLog.service.js';
import { COOKIE_NAME, cookieOptions, REFRESH_COOKIE_NAME, refreshCookieOptions } from '../utils/token.js';

const normalizeIp = (raw) => {
  const ip = String(raw ?? '').trim().replace(/^::ffff:/i, '');
  if (!ip) return 'unknown';
  if (ip === '::1' || ip === '127.0.0.1') return 'Local device';
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip)) return 'Proxied connection';
  return ip;
};

const reqMeta = (req) => {
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
  return {
    userAgent: req.headers['user-agent'] ?? 'unknown',
    ip: normalizeIp(forwarded || req.ip),
  };
};

const setAuthCookies = (res, { token, refreshToken }) => {
  if (token) res.cookie(COOKIE_NAME, token, cookieOptions);
  if (refreshToken) res.cookie(REFRESH_COOKIE_NAME, refreshToken, refreshCookieOptions);
};

export const authController = {
  async register(req, res) {
    const result = await authService.register(req.body, reqMeta(req));
    setAuthCookies(res, result);
    res.status(201).json({
      user: result.user,
      ...(result.requiresVerification ? { requiresVerification: true } : {}),
    });
  },

  async login(req, res) {
    const result = await authService.login(req.body, reqMeta(req));
    setAuthCookies(res, result);
    res.json({ user: result.user });
  },

  async refresh(req, res) {
    const result = await authService.refresh(req.cookies?.[REFRESH_COOKIE_NAME], reqMeta(req));
    setAuthCookies(res, result);
    res.json({ user: result.user });
  },

  async logout(req, res) {
    await authService.logout(req.cookies?.[REFRESH_COOKIE_NAME], reqMeta(req));
    res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: undefined });
    res.clearCookie(REFRESH_COOKIE_NAME, { ...refreshCookieOptions, maxAge: undefined });
    res.status(204).end();
  },

  async logoutAll(req, res) {
    await authService.logoutAll(req.userId, reqMeta(req));
    res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: undefined });
    res.clearCookie(REFRESH_COOKIE_NAME, { ...refreshCookieOptions, maxAge: undefined });
    res.status(204).end();
  },

  async me(req, res) {
    res.json({ user: await authService.getSelf(req.userId) });
  },

  async usernameAvailable(req, res) {
    res.json({ available: await authService.isUsernameAvailable(req.query.username) });
  },

  async verifyEmail(req, res) {
    const token = req.body?.token ?? req.query?.token;
    res.json(await authService.verifyEmail(token, reqMeta(req)));
  },

  async resendVerification(req, res) {
    res.json(await authService.resendVerification(req.userId, reqMeta(req)));
  },

  async changePassword(req, res) {
    const result = await authService.changePassword(req.userId, req.body, reqMeta(req));
    setAuthCookies(res, result);
    res.json({ user: result.user });
  },

  async forgotPassword(req, res) {
    res.json(await authService.forgotPassword(req.body.email, reqMeta(req)));
  },

  async resetPassword(req, res) {
    res.json(await authService.resetPassword(req.body, reqMeta(req)));
  },

  async sessions(req, res) {
    res.json({ items: await authService.listSessions(req.userId) });
  },

  async revokeSession(req, res) {
    await authService.revokeSession(req.userId, req.params.id, reqMeta(req));
    res.status(204).end();
  },

  googleOAuthUrl(_req, res) {
    res.json({ url: authService.getGoogleOAuthUrl() });
  },

  async googleOAuthCallback(req, res) {
    const result = await authService.googleOAuthCallback(req.body, reqMeta(req));
    setAuthCookies(res, result);
    res.json({ user: result.user });
  },

  async securityEvents(req, res) {
    res.json({ items: await securityLogService.listForUser(req.userId) });
  },

  async adminSecurityLogs(req, res) {
    res.json({ items: await securityLogService.listAll({ event: req.query.event, limit: Number(req.query.limit) || 50 }) });
  },
};
