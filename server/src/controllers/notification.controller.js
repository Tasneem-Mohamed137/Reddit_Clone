import { notificationService } from '../services/notification.service.js';

export const notificationController = {
  async list(req, res) {
    const [{ items, nextBefore }, unreadCount] = await Promise.all([
      notificationService.list(req.userId, req.query),
      notificationService.unreadCount(req.userId),
    ]);
    res.json({ items, unreadCount, nextBefore });
  },
  async unreadCount(req, res) {
    res.json({ count: await notificationService.unreadCount(req.userId) });
  },
  async markRead(req, res) {
    await notificationService.markRead(req.userId, req.params.id);
    res.status(204).end();
  },
  async remove(req, res) {
    await notificationService.remove(req.userId, req.params.id);
    res.status(204).end();
  },
  async readAll(req, res) {
    await notificationService.markAllRead(req.userId);
    res.status(204).end();
  },
};
