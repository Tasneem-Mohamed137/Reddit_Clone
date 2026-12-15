import { socialService } from '../services/social.service.js';

export const socialController = {
  async follow(req, res) {
    res.json(await socialService.follow(req.userId, req.params.username));
  },
  async unfollow(req, res) {
    res.json(await socialService.unfollow(req.userId, req.params.username));
  },
  async suggestions(req, res) {
    res.json({ items: await socialService.suggestions(req.userId, req.query.limit) });
  },
  async following(req, res) {
    res.json({ items: await socialService.listConnections(req.userId, 'following') });
  },
  async followers(req, res) {
    res.json({ items: await socialService.listConnections(req.userId, 'followers') });
  },
  async userFollowing(req, res) {
    res.json({ items: await socialService.listPublicConnections(req.params.username, 'following') });
  },
  async userFollowers(req, res) {
    res.json({ items: await socialService.listPublicConnections(req.params.username, 'followers') });
  },
  async block(req, res) {
    res.json(await socialService.block(req.userId, req.params.username));
  },
  async unblock(req, res) {
    res.json(await socialService.unblock(req.userId, req.params.username));
  },
  async blocked(req, res) {
    res.json({ items: await socialService.listBlocked(req.userId) });
  },
  async dismissSuggestion(req, res) {
    res.json(await socialService.dismissSuggestion(req.userId, req.params.username));
  },
};
