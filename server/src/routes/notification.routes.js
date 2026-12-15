import { Router } from 'express';
import { notificationController } from '../controllers/notification.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { notificationsQuerySchema } from '../services/notification.service.js';

export const notificationRouter = Router();

notificationRouter.use(requireAuth);
notificationRouter.get('/', validate(notificationsQuerySchema, 'query'), notificationController.list);
notificationRouter.get('/unread-count', notificationController.unreadCount);
notificationRouter.post('/read-all', notificationController.readAll);
notificationRouter.post('/:id/read', notificationController.markRead);
notificationRouter.delete('/:id', notificationController.remove);
