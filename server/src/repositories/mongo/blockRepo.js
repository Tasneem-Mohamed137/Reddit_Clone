import { isDuplicateKey } from './connection.js';
import { Block, DismissedSuggestion, newId } from './models.js';

export const blockRepo = {
  async block(blockerId, blockedId) {
    try {
      await Block.updateOne(
        { blockerId, blockedId },
        { $setOnInsert: { _id: newId(), createdAt: new Date() } },
        { upsert: true },
      );
    } catch (err) {
      if (!isDuplicateKey(err)) throw err;
    }
  },

  async unblock(blockerId, blockedId) {
    await Block.deleteOne({ blockerId, blockedId });
  },

  async isBlockedBetween(userA, userB) {
    return Boolean(
      await Block.exists({
        $or: [
          { blockerId: userA, blockedId: userB },
          { blockerId: userB, blockedId: userA },
        ],
      }),
    );
  },

  async isBlocked(blockerId, blockedId) {
    return Boolean(await Block.exists({ blockerId, blockedId }));
  },

  async listBlockedIds(blockerId) {
    return Block.find({ blockerId }).distinct('blockedId');
  },

  // Users who blocked me OR whom I blocked.
  async listMutuallyBlockedIds(userId) {
    const [blockedByMe, blockingMe] = await Promise.all([
      Block.find({ blockerId: userId }).distinct('blockedId'),
      Block.find({ blockedId: userId }).distinct('blockerId'),
    ]);
    return [...new Set([...blockedByMe, ...blockingMe])];
  },

  async dismissSuggestion(userId, dismissedUserId) {
    try {
      await DismissedSuggestion.updateOne(
        { userId, dismissedUserId },
        { $setOnInsert: { _id: newId(), createdAt: new Date() } },
        { upsert: true },
      );
    } catch (err) {
      if (!isDuplicateKey(err)) throw err;
    }
  },

  async listDismissedSuggestionIds(userId) {
    return DismissedSuggestion.find({ userId }).distinct('dismissedUserId');
  },
};
