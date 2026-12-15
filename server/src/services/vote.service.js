import { z } from 'zod';
import { commentRepo, communityRepo, notificationRepo, postRepo, voteRepo } from '../repositories/index.js';
import { AppError } from '../utils/AppError.js';
import { notificationService } from './notification.service.js';

const UPVOTE_MILESTONES = [10, 50, 100];

export const voteSchema = z.object({
  value: z.union([z.literal(1), z.literal(-1), z.literal(0)]), // 0 = remove vote
});

export const voteService = {
  // All the atomicity lives in voteRepo; the service only maps "missing target" to 404.
  async vote(userId, postId, value) {
    const post = await postRepo.findById(postId);
    if (!post) throw AppError.notFound('Post not found');
    if (await communityRepo.isBanned(post.communityId, userId)) {
      throw AppError.forbidden('You are banned from this community', 'BANNED_FROM_COMMUNITY');
    }

    const result = await voteRepo.setVote(userId, postId, value);
    if (!result) throw AppError.notFound('Post not found');

    if (value === 1 && UPVOTE_MILESTONES.includes(result.score)) {
      if (post.authorId !== userId) {
        const alreadySent = await notificationRepo.existsMilestone({
          userId: post.authorId,
          postId,
          milestone: result.score,
        });
        if (!alreadySent) {
          await notificationService.notify({
            userId: post.authorId,
            type: 'upvote_milestone',
            actorId: userId,
            postId,
            meta: { milestone: result.score },
          });
        }
      }
    }

    return result;
  },

  async voteComment(userId, commentId, value) {
    const comment = await commentRepo.findById(commentId);
    if (!comment) throw AppError.notFound('Comment not found');
    if (comment.deleted) throw AppError.badRequest('You cannot vote on a deleted comment', 'COMMENT_DELETED');
    const post = await postRepo.findById(comment.postId);
    if (post && (await communityRepo.isBanned(post.communityId, userId))) {
      throw AppError.forbidden('You are banned from this community', 'BANNED_FROM_COMMUNITY');
    }
    const result = await voteRepo.setCommentVote(userId, commentId, value);
    if (!result) throw AppError.notFound('Comment not found');
    return result;
  },
};
