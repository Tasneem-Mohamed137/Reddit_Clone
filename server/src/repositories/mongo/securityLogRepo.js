import { SecurityLog } from './models.js';
import { toRecord, toRecords } from './record.js';

export const securityLogRepo = {
  async create({ event, userId = null, ip = 'unknown', userAgent = 'unknown', resourceId = null, success = true, suspicious = false, meta = null }) {
    return toRecord(
      await SecurityLog.create({
        event,
        userId,
        ip: String(ip).slice(0, 64),
        userAgent: String(userAgent).slice(0, 200),
        resourceId,
        success,
        suspicious,
        meta,
      }),
    );
  },

  async listForUser(userId, limit = 30) {
    return toRecords(await SecurityLog.find({ userId }).sort({ createdAt: -1 }).limit(limit).lean());
  },

  async listAll({ event = null, limit = 50 } = {}) {
    const filter = event ? { event } : {};
    return toRecords(await SecurityLog.find(filter).sort({ createdAt: -1 }).limit(limit).lean());
  },
};
