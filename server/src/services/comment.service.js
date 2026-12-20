import { z } from 'zod';
import { blockRepo, commentRepo, communityRepo, userRepo, voteRepo } from '../repositories/index.js';
import { AppError } from '../utils/AppError.js';
import { communityService } from './community.service.js';
import { notificationService } from './notification.service.js';
import { findPostOrThrow } from './post.service.js';

export const createCommentSchema = z.object({ body: z.string().trim().min(1, 'Comment cannot be empty').max(10000) });
export const commentsQuerySchema = z.object({ sort: z.enum(['best', 'new', 'top']).default('best') });

const toCommentDto = (comment, authors, votes = {}) => {
  const author = comment.authorId ? authors.get(comment.authorId) : null;
  return {
    id: comment.id,
    postId: comment.postId,
    parentId: comment.parentId,
    body: comment.body,
    deleted: comment.deleted,
    edited: Boolean(comment.editedAt),
    createdAt: comment.createdAt,
    score: comment.deleted ? 0 : comment.score,
    userVote: votes[comment.id] ?? 0,
    author: author ? { username: author.username, displayName: author.displayName, avatarUrl: author.avatarUrl } : null,
  };
};

const hydrateOne = async (comment) => {
  const authors = new Map((await userRepo.findByIds([comment.authorId])).map((u) => [u.id, u]));
  return toCommentDto(comment, authors);
};

const findCommentOrThrow = async (id) => {
  const comment = await commentRepo.findById(id);
  if (!comment) throw AppError.notFound('Comment not found');
  return comment;
};

const addComment = async (userId, postId, parentId, body) => {
  const comment = await commentRepo.create({ postId, parentId, authorId: userId, body });
  return hydrateOne(comment);
};

export const commentService = {
  // Returns a FLAT list (with parentId) already ordered; the client nests it.
  //   new  = newest first
  //   top  = highest score first
  //   best = score plus a small bonus per direct reply (lively discussions rise)
  async listByPost(postId, sort, viewerId) {
    await findPostOrThrow(postId);
    const blockedSet = viewerId ? new Set(await blockRepo.listMutuallyBlockedIds(viewerId)) : null;
    const allComments = await commentRepo.listByPost(postId);
    let comments = allComments;
    if (blockedSet && blockedSet.size > 0) {
      const childrenByParent = new Map();
      for (const c of allComments) {
        if (!c.parentId) continue;
        if (!childrenByParent.has(c.parentId)) childrenByParent.set(c.parentId, []);
        childrenByParent.get(c.parentId).push(c);
      }
      const isBlocked = (c) => Boolean(c.authorId && blockedSet.has(c.authorId));
      const memo = new Map();
      const hasVisibleDescendant = (id) => {
        if (memo.has(id)) return memo.get(id);
        let found = false;
        for (const child of childrenByParent.get(id) ?? []) {
          if (!isBlocked(child) || hasVisibleDescendant(child.id)) {
            found = true;
            break;
          }
        }
        memo.set(id, found);
        return found;
      };
      // Drop blocked leaf comments, but keep blocked parents that have visible replies as placeholders
      // so the client does not orphan those replies into top-level comments.
      comments = allComments
        .filter((c) => !isBlocked(c) || hasVisibleDescendant(c.id))
        .map((c) =>
          isBlocked(c)
            ? { ...c, authorId: null, body: '[comment unavailable]', deleted: true, score: 0, editedAt: null }
            : c,
        );
    }

    const replyCount = new Map();
    for (const c of comments) if (c.parentId) replyCount.set(c.parentId, (replyCount.get(c.parentId) ?? 0) + 1);

    const byDate = (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt);
    const rank = (c) => c.score + 0.5 * (replyCount.get(c.id) ?? 0);
    const comparators = {
      new: (a, b) => byDate(b, a),
      top: (a, b) => b.score - a.score || byDate(a, b),
      best: (a, b) => rank(b) - rank(a) || byDate(a, b),
    };

    const authorIds = [...new Set(comments.map((c) => c.authorId).filter(Boolean))];
    const authors = new Map((await userRepo.findByIds(authorIds)).map((u) => [u.id, u]));
    const votes = viewerId ? await voteRepo.getUserCommentVotes(viewerId, comments.map((c) => c.id)) : {};
    return [...comments].sort(comparators[sort]).map((c) => toCommentDto(c, authors, votes));
  },

  async create(userId, postId, body) {
    const post = await findPostOrThrow(postId);
    if (await communityRepo.isBanned(post.communityId, userId)) {
      throw AppError.forbidden('You are banned from this community', 'BANNED_FROM_COMMUNITY');
    }
    const comment = await addComment(userId, postId, null, body);
    await notificationService.notify({ userId: post.authorId, type: 'post_comment', actorId: userId, postId, commentId: comment.id });
    await notificationService.notifyMentions({
      text: body,
      actorId: userId,
      postId,
      commentId: comment.id,
      excludeUserIds: [post.authorId],
    });
    return comment;
  },

  async reply(userId, parentId, body) {
    const parent = await findCommentOrThrow(parentId);
    if (parent.deleted) throw AppError.badRequest('You cannot reply to a deleted comment', 'COMMENT_DELETED');
    const post = await findPostOrThrow(parent.postId);
    if (await communityRepo.isBanned(post.communityId, userId)) {
      throw AppError.forbidden('You are banned from this community', 'BANNED_FROM_COMMUNITY');
    }
    const comment = await addComment(userId, parent.postId, parent.id, body);
    await notificationService.notify({ userId: parent.authorId, type: 'comment_reply', actorId: userId, postId: parent.postId, commentId: comment.id });
    await notificationService.notifyMentions({
      text: body,
      actorId: userId,
      postId: parent.postId,
      commentId: comment.id,
      excludeUserIds: [parent.authorId],
    });
    return comment;
  },

  async update(userId, id, body) {
    const comment = await findCommentOrThrow(id);
    if (comment.deleted) throw AppError.badRequest('This comment was deleted', 'COMMENT_DELETED');
    if (comment.authorId !== userId) throw AppError.forbidden('Only the author can edit this comment');
    return hydrateOne(await commentRepo.update(id, { body }));
  },

  async remove(userId, id) {
    const comment = await findCommentOrThrow(id);
    const post = await findPostOrThrow(comment.postId);
    const allowed = comment.authorId === userId || (await communityService.isModerator(post.communityId, userId));
    if (!allowed) throw AppError.forbidden('Only the author or a moderator can delete this comment');

    // Always blank the comment first so its replies keep their place in the thread...
    await commentRepo.softDelete(id);
    // ...then physically prune deleted comments that no longer have any replies.
    let current = comment;
    while (current && (await commentRepo.findById(current.id))?.deleted && !(await commentRepo.hasChildren(current.id))) {
      await commentRepo.remove(current.id);
      current = current.parentId ? await commentRepo.findById(current.parentId) : null;
    }
  },
};