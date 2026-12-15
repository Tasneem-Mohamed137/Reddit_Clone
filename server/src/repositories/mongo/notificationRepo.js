import { Notification } from './models.js';
import { toRecord, toRecords } from './record.js';

export const notificationRepo = {
  async create({ userId, type, actorId, postId = null, commentId = null, meta = null }) {
    return toRecord(await Notification.create({ userId, type, actorId, postId, commentId, meta }));
  },

  async existsMilestone({ userId, postId, milestone }) {
    return Boolean(await Notification.exists({ userId, type: 'upvote_milestone', postId, 'meta.milestone': milestone }));
  },

  async existsFollow({ userId, actorId }) {
    return Boolean(await Notification.exists({ userId, type: 'follow', actorId }));
  },

  // Newest first; _id breaks ties between notifications created in the same millisecond.
  async listForUser(userId, { before = null, limit = 20, unreadOnly = false, types = null } = {}) {
    const filter = { userId };
    if (unreadOnly) filter.readAt = null;
    if (types?.length) filter.type = { $in: types };
    if (before) filter.createdAt = { $lt: new Date(before) };
    const docs = await Notification.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
    return {
      items: toRecords(docs.slice(0, limit)),
      hasMore: docs.length > limit,
    };
  },

  async countUnread(userId) {
    return Notification.countDocuments({ userId, readAt: null });
  },

  async markRead(id, userId) {
    const res = await Notification.findOneAndUpdate(
      { _id: id, userId },
      { $set: { readAt: new Date() } },
      { new: true },
    ).lean();
    return toRecord(res);
  },

  async remove(id, userId) {
    const res = await Notification.deleteOne({ _id: id, userId });
    return res.deletedCount > 0;
  },

  // One updateMany instead of a loop: a single round trip, whatever the number of notifications.
  async markAllRead(userId) {
    await Notification.updateMany({ userId, readAt: null }, { $set: { readAt: new Date() } });
  },
};
