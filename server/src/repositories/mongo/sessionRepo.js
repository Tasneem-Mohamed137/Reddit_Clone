import { newId, RefreshToken } from './models.js';
import { toRecord, toRecords } from './record.js';

export const parseUserAgent = (ua = '') => {
  const s = String(ua);
  const browser = /Edg\//i.test(s)
    ? 'Edge'
    : /Chrome\//i.test(s)
      ? 'Chrome'
      : /Firefox\//i.test(s)
        ? 'Firefox'
        : /Safari\//i.test(s)
          ? 'Safari'
          : 'Other';
  const os = /Windows/i.test(s)
    ? 'Windows'
    : /Mac OS/i.test(s)
      ? 'macOS'
      : /Android/i.test(s)
        ? 'Android'
        : /iPhone|iPad/i.test(s)
          ? 'iOS'
          : /Linux/i.test(s)
            ? 'Linux'
            : 'Other';
  const device = /Mobile|Android|iPhone|iPad/i.test(s) ? 'Mobile' : 'Desktop';
  return { browser, os, device };
};

export const sessionRepo = {
  async create({ id, userId, familyId = newId(), tokenHash, userAgent = 'unknown', ip = 'unknown', expiresAt }) {
    const parsed = parseUserAgent(userAgent);
    const doc = await RefreshToken.create({
      ...(id ? { _id: id } : {}),
      userId,
      familyId,
      tokenHash,
      userAgent: String(userAgent).slice(0, 200),
      ...parsed,
      ip: String(ip).slice(0, 64),
      expiresAt,
    });
    return toRecord(doc);
  },

  async findById(id) {
    return toRecord(await RefreshToken.findById(id).lean());
  },

  // Atomic rotation: only succeeds if session is active, unrevoked, unexpired, AND matches expectedHash.
  async rotateAtomic(id, expectedHash, newTokenHash, newExpiresAt) {
    const now = new Date();
    return toRecord(
      await RefreshToken.findOneAndUpdate(
        { _id: id, tokenHash: expectedHash, revokedAt: null, expiresAt: { $gt: now } },
        { $set: { tokenHash: newTokenHash, expiresAt: newExpiresAt, lastUsedAt: now, lastRefreshAt: now } },
        { new: true },
      ).lean(),
    );
  },

  async listActiveForUser(userId) {
    return toRecords(
      await RefreshToken.find({ userId, revokedAt: null, expiresAt: { $gt: new Date() } })
        .sort({ lastUsedAt: -1 })
        .lean(),
    );
  },

  async revokeById(id, userId) {
    const res = await RefreshToken.updateOne({ _id: id, userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
    return res.modifiedCount > 0;
  },

  async revokeFamily(familyId) {
    await RefreshToken.updateMany({ familyId, revokedAt: null }, { $set: { revokedAt: new Date() } });
  },

  async revokeAllForUser(userId) {
    await RefreshToken.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
  },
};
