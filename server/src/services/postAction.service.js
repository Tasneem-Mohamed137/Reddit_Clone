import { z } from 'zod';
import { postRepo, userPostRepo } from '../repositories/index.js';
import { AppError } from '../utils/AppError.js';
import { communityService, findCommunityOrThrow } from './community.service.js';
import { findPostOrThrow } from './post.service.js';

const MAX_PINNED = 2;

export const reportSchema = z.object({
  reason: z.enum(['spam', 'harassment', 'hate', 'violence', 'misinformation', 'other']),
});

const requireModerator = async (communityId, userId, message) => {
  if (!(await communityService.isModerator(communityId, userId))) throw AppError.forbidden(message);
};

// Per-user actions on a post (save, hide, report) and the moderator tools (pin, reports queue).
export const postActionService = {
  async save(userId, postId, saved) {
    await findPostOrThrow(postId);
    await userPostRepo.setSaved(userId, postId, saved);
    return { saved };
  },

  async hide(userId, postId, hidden) {
    await findPostOrThrow(postId);
    await userPostRepo.setHidden(userId, postId, hidden);
    return { hidden };
  },

  // Reporting the same post twice is accepted but counted once.
  async report(userId, postId, reason) {
    await findPostOrThrow(postId);
    await userPostRepo.report({ userId, postId, reason });
    return { reported: true };
  },

  async pin(userId, postId, pinned) {
    const post = await findPostOrThrow(postId);
    await requireModerator(post.communityId, userId, 'Only moderators can pin posts');
    if (pinned && !post.pinned && (await postRepo.countPinned(post.communityId)) >= MAX_PINNED) {
      throw AppError.badRequest(`A community can pin at most ${MAX_PINNED} posts`, 'TOO_MANY_PINNED');
    }
    await postRepo.setPinned(postId, pinned);
    return { pinned };
  },

  // The moderator queue: reported posts of one community. The reporters' identities are not exposed.
  async listReports(userId, communityName) {
    const community = await findCommunityOrThrow(communityName);
    await requireModerator(community.id, userId, 'Only moderators can see reports');
    const reportedIds = await userPostRepo.listReportedPostIds();
    if (reportedIds.length === 0) return [];

    const posts = (await postRepo.findByIds(reportedIds))
      .filter((p) => p.communityId === community.id)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    if (posts.length === 0) return [];

    const reports = await userPostRepo.listReportsFor(posts.map((p) => p.id));
    const reportsByPost = new Map();
    for (const r of reports) {
      if (!reportsByPost.has(r.postId)) reportsByPost.set(r.postId, []);
      reportsByPost.get(r.postId).push({ reason: r.reason, createdAt: r.createdAt });
    }

    return posts
      .filter((p) => reportsByPost.has(p.id))
      .map((p) => ({
        post: { id: p.id, title: p.title },
        reports: reportsByPost.get(p.id),
      }));
  },
};