import { z } from 'zod';
import { communityRepo, notificationRepo, postRepo, userRepo } from '../repositories/index.js';
import { publish } from '../realtime/hub.js';
import { AppError } from '../utils/AppError.js';
import { toPublicUser } from './auth.service.js';

const NO_POST_REQUIRED_TYPES = new Set(['follow', 'post_removed', 'security_alert']);
const FILTER_TYPES = {
  all: null,
  unread: null,
  comments: ['post_comment', 'comment_reply'],
  follows: ['follow'],
  mentions: ['mention'],
};

export const notificationsQuerySchema = z.object({
  before: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  filter: z.enum(['all', 'unread', 'comments', 'follows', 'mentions']).default('all'),
});

export const notificationService = {
  // Called by other services when something happens. Nobody is notified about their own actions.
  async notify({ userId, type, actorId, postId = null, commentId = null, meta = null }) {
    if (!userId || (userId === actorId && type !== 'security_alert')) return;
    await notificationRepo.create({ userId, type, actorId, postId, commentId, meta });
    publish([userId], { type: 'notification' }); // the client refetches its counter
  },

  async notifyMentions({ text, actorId, postId, commentId = null, excludeUserIds = [] }) {
    if (!text) return;
    const matches = [...new Set([...text.matchAll(/(?:^|\s)@([a-zA-Z0-9_]{2,30})\b/g)].map((m) => m[1].toLowerCase()))].slice(0, 5);
    if (matches.length === 0) return;

    const excluded = new Set([actorId, ...excludeUserIds]);
    const users = await Promise.all(matches.map((u) => userRepo.findByUsername(u)));
    for (const user of users) {
      if (!user || excluded.has(user.id)) continue;
      excluded.add(user.id);
      await this.notify({ userId: user.id, type: 'mention', actorId, postId, commentId });
    }
  },

  unreadCount(userId) {
    return notificationRepo.countUnread(userId);
  },

  async list(userId, { before = null, limit = 20, filter = 'all' } = {}) {
    const { items: rows, hasMore } = await notificationRepo.listForUser(userId, {
      before,
      limit,
      unreadOnly: filter === 'unread',
      types: FILTER_TYPES[filter] ?? null,
    });

    const actors = new Map(
      (await userRepo.findByIds([...new Set(rows.map((n) => n.actorId))])).map((u) => [u.id, u]),
    );
    const posts = new Map(
      (await postRepo.findByIds([...new Set(rows.map((n) => n.postId).filter(Boolean))])).map((p) => [p.id, p]),
    );
    const communities = new Map(
      (await communityRepo.findByIds([...new Set([...posts.values()].map((p) => p.communityId))])).map((c) => [c.id, c]),
    );

    const items = rows
      // Hide notifications whose post or community was deleted in the meantime (except types that don't need the live post).
      .filter((n) => {
        if (!actors.has(n.actorId)) return false;
        if (NO_POST_REQUIRED_TYPES.has(n.type)) return true;
        const post = posts.get(n.postId);
        return Boolean(post && communities.has(post.communityId));
      })
      .map((n) => {
        const post = posts.get(n.postId);
        const community = post ? communities.get(post.communityId) : null;
        return {
          id: n.id,
          type: n.type,
          read: Boolean(n.readAt),
          commentId: n.commentId ?? null,
          meta: n.meta ?? null,
          createdAt: n.createdAt,
          actor: toPublicUser(actors.get(n.actorId)),
          post: post && community ? { id: post.id, title: post.title, communityName: community.name } : null,
        };
      });

    return {
      items,
      nextBefore: hasMore && rows.length > 0 ? rows[rows.length - 1].createdAt : null,
    };
  },

  async markRead(userId, id) {
    const updated = await notificationRepo.markRead(id, userId);
    if (!updated) throw AppError.notFound('Notification not found');
  },

  async remove(userId, id) {
    const removed = await notificationRepo.remove(id, userId);
    if (!removed) throw AppError.notFound('Notification not found');
  },

  markAllRead(userId) {
    return notificationRepo.markAllRead(userId);
  },
};
