import { securityLogRepo, sessionRepo } from '../repositories/index.js';
import { parseUserAgent } from '../repositories/mongo/sessionRepo.js';
import { notificationService } from './notification.service.js';

const SENSITIVE_KEY_RE = /password|token|secret|backup|hash|salt|cookie/i;

const sanitizeMeta = (meta) => {
  if (!meta || typeof meta !== 'object') return null;
  const clean = {};
  for (const [key, val] of Object.entries(meta)) {
    if (SENSITIVE_KEY_RE.test(key)) continue;
    clean[key] = typeof val === 'object' && val !== null ? sanitizeMeta(val) : val;
  }
  return clean;
};

export const securityLogService = {
  async record({ event, userId = null, ip = 'unknown', userAgent = 'unknown', resourceId = null, success = true, suspicious = false, meta = null }) {
    try {
      return await securityLogRepo.create({
        event,
        userId,
        ip,
        userAgent,
        resourceId,
        success,
        suspicious,
        meta: sanitizeMeta(meta),
      });
    } catch (err) {
      console.error('[security-log] failed to write log:', err.message);
      return null;
    }
  },

  async detectSuspiciousLogin({ userId, ip, userAgent }) {
    const existing = await sessionRepo.listActiveForUser(userId);
    if (existing.length === 0) return { suspicious: false, reasons: [] };

    const { browser, os } = parseUserAgent(userAgent);
    const knownIp = existing.some((s) => s.ip === ip);
    const knownDevice = existing.some((s) => s.browser === browser && s.os === os);

    const reasons = [];
    if (!knownIp) reasons.push('new_ip');
    if (!knownDevice) reasons.push('new_device');

    const suspicious = reasons.length > 0;
    if (suspicious) {
      await notificationService.notify({
        userId,
        type: 'security_alert',
        actorId: userId,
        meta: { reasons, browser, os },
      });
    }
    return { suspicious, reasons, browser, os };
  },

  listForUser(userId, limit = 25) {
    return securityLogRepo.listForUser(userId, limit);
  },

  listAll({ event = null, limit = 50 } = {}) {
    return securityLogRepo.listAll({ event, limit });
  },
};
