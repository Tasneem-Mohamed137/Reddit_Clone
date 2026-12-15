import { chatService } from '../services/chat.service.js';

export const chatController = {
  async list(req, res) {
    res.json({ items: await chatService.list(req.userId) });
  },
  async open(req, res) {
    res.json({ chat: await chatService.open(req.userId, req.body.usernames, req.body.name) });
  },
  async openAi(req, res) {
    res.json({ chat: await chatService.openAiChat(req.userId) });
  },
  async messages(req, res) {
    res.json(await chatService.messages(req.userId, req.params.id, req.query));
  },
  async send(req, res) {
    res.status(201).json({ message: await chatService.send(req.userId, req.params.id, req.body) });
  },
  async editMessage(req, res) {
    res.json({ message: await chatService.editMessage(req.userId, req.params.id, req.params.msgId, req.body.body) });
  },
  async deleteMessage(req, res) {
    res.json({ message: await chatService.deleteMessage(req.userId, req.params.id, req.params.msgId) });
  },
  async rename(req, res) {
    res.json({ chat: await chatService.rename(req.userId, req.params.id, req.body.name) });
  },
  async addMembers(req, res) {
    res.json({ chat: await chatService.addMembers(req.userId, req.params.id, req.body.usernames) });
  },
  async leave(req, res) {
    await chatService.leave(req.userId, req.params.id);
    res.status(204).end();
  },
  async markRead(req, res) {
    await chatService.markRead(req.userId, req.params.id);
    res.status(204).end();
  },
};
