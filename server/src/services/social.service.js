import { z } from 'zod';
import { blockRepo, communityRepo, followRepo, notificationRepo, userRepo } from '../repositories/index.js';
import { isUserOnline } from '../realtime/hub.js';
import { AppError } from '../utils/AppError.js';
import { AI_BOT_USERNAME } from './aiAgent.service.js';
import { toPublicUser } from './auth.service.js';
import { notificationService } from './notification.service.js';

export const suggestionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(30).default(8),
});

const findUserOrThrow = async (username) => {
  const user = await userRepo.findByUsername(username);
  if (!user) throw AppError.notFound('User not found');
  return user;
};

const followState = async (viewerId, targetId) => ({
  isFollowing: await followRepo.isFollowing(viewerId, targetId),
  followerCount: await followRepo.countFollowers(targetId),
});

const withPresence = (user) => ({
  ...toPublicUser(user),
  online: user.username === AI_BOT_USERNAME || isUserOnline(user.id),
});

export const socialService = {
  async follow(viewerId, username) {
    const target = await findUserOrThrow(username);
    if (target.isBot) throw AppError.badRequest('Bot accounts cannot be followed', 'BOT_NOT_FOLLOWABLE');
    if (target.id === viewerId) throw AppError.badRequest('You cannot follow yourself', 'CANNOT_FOLLOW_SELF');
    if (await blockRepo.isBlockedBetween(viewerId, target.id)) {
      throw AppError.forbidden('You cannot follow this user');
    }
    const alreadyFollowing = await followRepo.isFollowing(viewerId, target.id);
    await followRepo.follow(viewerId, target.id); // idempotent
    // Only notify once per (follower, followee) pair, so unfollow + re-follow cannot spam someone.
    if (!alreadyFollowing && !(await notificationRepo.existsFollow({ userId: target.id, actorId: viewerId }))) {
      await notificationService.notify({ userId: target.id, type: 'follow', actorId: viewerId });
    }
    return followState(viewerId, target.id);
  },

  async unfollow(viewerId, username) {
    const target = await findUserOrThrow(username);
    await followRepo.unfollow(viewerId, target.id);
    return followState(viewerId, target.id);
  },

  // kind = 'following' (people I follow) or 'followers' (people who follow me)
  async listConnections(userId, kind) {
    const ids = kind === 'following' ? await followRepo.listFollowingIds(userId) : await followRepo.listFollowerIds(userId);
    const users = (await userRepo.findByIds(ids)).filter((u) => !u.isBot);
    return users.sort((a, b) => a.username.localeCompare(b.username)).map(withPresence);
  },

  async listPublicConnections(username, kind) {
    const target = await findUserOrThrow(username);
    if (target.isBot) throw AppError.notFound('User not found');
    return this.listConnections(target.id, kind);
  },

  async block(viewerId, username) {
    const target = await findUserOrThrow(username);
    if (target.isBot) throw AppError.badRequest('Bot accounts cannot be blocked', 'BOT_NOT_BLOCKABLE');
    if (target.id === viewerId) throw AppError.badRequest('You cannot block yourself', 'CANNOT_BLOCK_SELF');
    await blockRepo.block(viewerId, target.id);
    await Promise.all([
      followRepo.unfollow(viewerId, target.id),
      followRepo.unfollow(target.id, viewerId),
    ]);
    return { blocked: true };
  },

  async unblock(viewerId, username) {
    const target = await findUserOrThrow(username);
    await blockRepo.unblock(viewerId, target.id);
    return { blocked: false };
  },

  async listBlocked(viewerId) {
    const ids = await blockRepo.listBlockedIds(viewerId);
    const users = await userRepo.findByIds(ids);
    return users.sort((a, b) => a.username.localeCompare(b.username)).map(toPublicUser);
  },

  async dismissSuggestion(viewerId, username) {
    const target = await findUserOrThrow(username);
    if (target.id === viewerId) return { dismissed: true };
    await blockRepo.dismissSuggestion(viewerId, target.id);
    return { dismissed: true };
  },

  // "People you may know". Ranked by two MongoDB aggregation signals, then filled with newest members:
  //   1. people followed by the people I follow (weight 3 per mutual follow)
  //   2. members of the communities I joined (weight 1 per shared community)
  async suggestions(userId, limit) {
    const [followingIds, blockedIds, dismissedIds, botIds, mine] = await Promise.all([
      followRepo.listFollowingIds(userId),
      blockRepo.listMutuallyBlockedIds(userId),
      blockRepo.listDismissedSuggestionIds(userId),
      userRepo.listBotIds(),
      communityRepo.listJoinedBy(userId),
    ]);
    const exclude = [...new Set([userId, ...followingIds, ...blockedIds, ...dismissedIds, ...botIds])];

    const [mutualCounts, sharedCounts] = await Promise.all([
      followRepo.countMutualFollows(followingIds, exclude),
      communityRepo.countSharedCommunities(mine.map((c) => c.id), exclude),
    ]);

    const score = (id) => (mutualCounts[id] ?? 0) * 3 + (sharedCounts[id] ?? 0);
    const rankedIds = [...new Set([...Object.keys(mutualCounts), ...Object.keys(sharedCounts)])]
      .sort((a, b) => score(b) - score(a))
      .slice(0, limit);

    const byId = new Map((await userRepo.findByIds(rankedIds)).map((u) => [u.id, u]));
    const ranked = rankedIds.map((id) => byId.get(id)).filter(Boolean);
    const filler =
      ranked.length < limit ? await userRepo.listExcluding([...exclude, ...rankedIds], limit - ranked.length) : [];

    return [...ranked, ...filler].map((u) => ({
      ...withPresence(u),
      mutualFollows: mutualCounts[u.id] ?? 0,
      sharedCommunities: sharedCounts[u.id] ?? 0,
    }));
  },
};
