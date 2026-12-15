import { z } from 'zod';
import { blockRepo, communityRepo, userRepo } from '../repositories/index.js';
import { toCommunityDto } from './community.service.js';
import { toPublicUser } from './auth.service.js';
import { postService } from './post.service.js';

export const searchSchema = z.object({
  q: z.string().trim().min(1).max(50),
  type: z.enum(['communities', 'users', 'posts']).default('communities'),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export const searchService = {
  async search({ q, type, limit }, viewerId) {
    if (type === 'posts') return (await postService.search(q, limit, viewerId)).items;
    if (type === 'users') {
      const blockedSet = viewerId ? new Set(await blockRepo.listMutuallyBlockedIds(viewerId)) : null;
      const users = await userRepo.search(q, limit);
      return (blockedSet ? users.filter((u) => !blockedSet.has(u.id)) : users).map(toPublicUser);
    }
    return (await communityRepo.search(q, limit)).map(toCommunityDto);
  },
};
