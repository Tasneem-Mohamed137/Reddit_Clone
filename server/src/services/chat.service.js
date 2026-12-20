import { z } from 'zod';
import { blockRepo, chatRepo, userRepo } from '../repositories/index.js';
import { isUserOnline, publish } from '../realtime/hub.js';
import { AppError } from '../utils/AppError.js';
import { mediaUrlSchema } from '../utils/mediaUrl.js';
import { toPublicUser } from './auth.service.js';
import { AI_BOT_USERNAME, aiAgentService, ensureAiBotUser } from './aiAgent.service.js';

const MAX_OTHER_PARTICIPANTS = 7; // 8 total including creator (matches CreateChat.jsx MAX_PEOPLE = 7)

export const createChatSchema = z.object({
  usernames: z.array(z.string().trim().min(1)).min(1).max(MAX_OTHER_PARTICIPANTS),
  name: z.string().trim().max(60).optional(),
});

export const sendMessageSchema = z
  .object({
    body: z.string().trim().max(2000).optional().default(''),
    mediaUrls: z.array(mediaUrlSchema).max(4).optional().default([]),
  })
  .refine((v) => v.body.length > 0 || v.mediaUrls.length > 0, {
    message: 'Message cannot be empty',
  });

export const updateMessageSchema = z.object({
  body: z.string().trim().min(1, 'Message cannot be empty').max(2000),
});

export const renameChatSchema = z.object({
  name: z.string().trim().max(60).nullable(),
});

export const addMembersSchema = z.object({
  usernames: z.array(z.string().trim().min(1)).min(1).max(MAX_OTHER_PARTICIPANTS),
});

export const messagesQuerySchema = z.object({
  before: z.string().datetime().optional(), // createdAt of the oldest message already loaded
  limit: z.coerce.number().int().min(1).max(50).default(30),
});

const toMessageDto = (m) => ({
  id: m.id,
  chatId: m.chatId,
  senderId: m.senderId,
  body: m.deleted ? '' : m.body,
  mediaUrls: m.deleted ? [] : (m.mediaUrls ?? []),
  editedAt: m.editedAt ?? null,
  deleted: Boolean(m.deleted),
  createdAt: m.createdAt,
});

// Non-members get 404 (not 403), so nobody can probe which chat ids exist.
const findChatForMember = async (chatId, userId) => {
  const chat = await chatRepo.findById(chatId);
  if (!chat || !chat.participantIds.includes(userId)) throw AppError.notFound('Chat not found');
  return chat;
};

const hydrate = async (chats, viewerId) => {
  if (chats.length === 0) return [];
  const users = new Map(
    (await userRepo.findByIds([...new Set(chats.flatMap((c) => c.participantIds))])).map((u) => [
      u.id,
      { ...toPublicUser(u), online: u.username === AI_BOT_USERNAME || isUserOnline(u.id) },
    ]),
  );
  const lastMessages = await chatRepo.lastMessages(chats.map((c) => c.id));
  const unread = await chatRepo.unreadCounts(viewerId);

  return chats.map((chat) => ({
    id: chat.id,
    name: chat.name ?? null,
    participants: chat.participantIds.map((id) => users.get(id)).filter(Boolean),
    isGroup: chat.participantIds.length > 2,
    lastMessage: lastMessages[chat.id] ? toMessageDto(lastMessages[chat.id]) : null,
    unreadCount: unread[chat.id] ?? 0,
    readAt: chat.readAt ?? {},
    updatedAt: chat.lastMessageAt ?? chat.createdAt,
  }));
};

const triggerAiReply = async (chat, bot, requesterId) => {
  const others = chat.participantIds.filter((id) => id !== bot.id);
  try {
    publish(others, { type: 'chat.typing', chatId: chat.id, userId: bot.id, isTyping: true });
    const { items } = await chatRepo.listMessages(chat.id, { limit: 10 });
    const history = items.map((m) => ({
      body: m.body,
      deleted: m.deleted,
      isBot: m.senderId === bot.id,
    }));
    const replyBody = await aiAgentService.reply(history, {
      viewerId: requesterId,
      onChunk: (chunk) => {
        publish(others, { type: 'chat.stream_chunk', chatId: chat.id, userId: bot.id, chunk });
      },
    });
    const botMsg = toMessageDto(await chatRepo.addMessage({ chatId: chat.id, senderId: bot.id, body: replyBody }));
    publish(chat.participantIds, { type: 'chat.message', chatId: chat.id, message: botMsg });
  } catch (err) {
    console.error('[ai-agent] failed to reply in chat:', err);
  } finally {
    publish(others, { type: 'chat.typing', chatId: chat.id, userId: bot.id, isTyping: false });
  }
};

export const chatService = {
  // A chat nobody wrote in yet is only visible to the person who opened it.
  async list(userId) {
    const chats = (await chatRepo.listForUser(userId)).filter((c) => c.lastMessageAt || c.creatorId === userId);
    return hydrate(chats, userId);
  },

  // Opens the chat with these people, creating it if it does not exist yet.
  async open(userId, usernames, name = null) {
    const unique = [...new Set(usernames.map((u) => u.toLowerCase()))];
    const users = await Promise.all(unique.map((u) => userRepo.findByUsername(u)));
    const missing = unique.filter((_, i) => !users[i]);
    if (missing.length > 0) throw AppError.notFound(`User not found: ${missing.join(', ')}`);
    if (users.some((u) => u.id === userId)) throw AppError.badRequest('You cannot chat with yourself', 'CANNOT_CHAT_SELF');

    if (users.length === 1 && (await blockRepo.isBlockedBetween(userId, users[0].id))) {
      throw AppError.forbidden('You cannot message this user');
    }

    const participantIds = [userId, ...users.map((u) => u.id)];
    const chat =
      (await chatRepo.findByParticipants(participantIds)) ??
      (await chatRepo.create({ participantIds, creatorId: userId, name: participantIds.length > 2 ? name : null }));
    return (await hydrate([chat], userId))[0];
  },

  async openAiChat(userId) {
    const bot = await ensureAiBotUser();
    return this.open(userId, [bot.username]);
  },

  // Newest page first; `nextBefore` is the cursor for the next (older) page, or null.
  async messages(userId, chatId, { before, limit }) {
    await findChatForMember(chatId, userId);
    const { items, hasMore } = await chatRepo.listMessages(chatId, { before, limit });
    return { items: items.map(toMessageDto), nextBefore: hasMore ? items[0].createdAt : null };
  },

  // Writes go over REST (validated, rate limited); the WebSocket only PUSHES the result to everyone in the chat.
  async send(userId, chatId, { body = '', mediaUrls = [] }) {
    const chat = await findChatForMember(chatId, userId);
    if (chat.participantIds.length === 2) {
      const otherId = chat.participantIds.find((id) => id !== userId);
      if (otherId && (await blockRepo.isBlockedBetween(userId, otherId))) {
        throw AppError.forbidden('You cannot message this user');
      }
    }

    const message = toMessageDto(await chatRepo.addMessage({ chatId, senderId: userId, body, mediaUrls }));
    publish(chat.participantIds, { type: 'chat.message', chatId, message });

    const bot = await userRepo.findByUsername(AI_BOT_USERNAME);
    if (bot && userId !== bot.id && chat.participantIds.includes(bot.id)) {
      triggerAiReply(chat, bot, userId);
    }

    return message;
  },

  async editMessage(userId, chatId, msgId, body) {
    const chat = await findChatForMember(chatId, userId);
    const msg = await chatRepo.findMessageById(msgId);
    if (!msg || msg.chatId !== chatId) throw AppError.notFound('Message not found');
    if (msg.senderId !== userId) throw AppError.forbidden('Only the sender can edit this message');
    if (msg.deleted) throw AppError.badRequest('Cannot edit a deleted message', 'MESSAGE_DELETED');

    const updated = toMessageDto(await chatRepo.updateMessage(msgId, body));
    publish(chat.participantIds, { type: 'chat.message_updated', chatId, message: updated });
    return updated;
  },

  async deleteMessage(userId, chatId, msgId) {
    const chat = await findChatForMember(chatId, userId);
    const msg = await chatRepo.findMessageById(msgId);
    if (!msg || msg.chatId !== chatId) throw AppError.notFound('Message not found');
    if (msg.senderId !== userId) throw AppError.forbidden('Only the sender can delete this message');

    const deleted = toMessageDto(await chatRepo.softDeleteMessage(msgId));
    publish(chat.participantIds, { type: 'chat.message_deleted', chatId, message: deleted });
    return deleted;
  },

  async rename(userId, chatId, name) {
    const chat = await findChatForMember(chatId, userId);
    if (chat.participantIds.length <= 2) throw AppError.badRequest('Only group chats can be renamed', 'NOT_A_GROUP');
    const updated = await chatRepo.renameChat(chatId, name || null);
    const hydrated = (await hydrate([updated], userId))[0];
    // Omit viewer-specific unreadCount from the shared broadcast event.
    const { unreadCount: _ignored, ...sharedChat } = hydrated;
    publish(updated.participantIds, { type: 'chat.updated', chatId, chat: sharedChat });
    return hydrated;
  },

  async addMembers(userId, chatId, usernames) {
    const chat = await findChatForMember(chatId, userId);
    if (chat.participantIds.length <= 2) throw AppError.badRequest('Only group chats can add members', 'NOT_A_GROUP');

    const unique = [...new Set(usernames.map((u) => u.toLowerCase()))];
    const users = await Promise.all(unique.map((u) => userRepo.findByUsername(u)));
    const missing = unique.filter((_, i) => !users[i]);
    if (missing.length > 0) throw AppError.notFound(`User not found: ${missing.join(', ')}`);

    const merged = new Set([...chat.participantIds, ...users.map((u) => u.id)]);
    if (merged.size > MAX_OTHER_PARTICIPANTS + 1) {
      throw AppError.badRequest(`Group chats can have at most ${MAX_OTHER_PARTICIPANTS + 1} members`, 'GROUP_FULL');
    }

    const updated = await chatRepo.addMembers(chatId, users.map((u) => u.id));
    const hydrated = (await hydrate([updated], userId))[0];
    // Omit viewer-specific unreadCount from the shared broadcast event.
    const { unreadCount: _ignored, ...sharedChat } = hydrated;
    publish(updated.participantIds, { type: 'chat.updated', chatId, chat: sharedChat });
    return hydrated;
  },

  async leave(userId, chatId) {
    const chat = await findChatForMember(chatId, userId);
    if (chat.participantIds.length <= 2) throw AppError.badRequest('You cannot leave a 1:1 chat', 'NOT_A_GROUP');
    const updated = await chatRepo.removeMember(chatId, userId);
    publish(updated.participantIds, { type: 'chat.updated', chatId, leftUserId: userId });
    publish([userId], { type: 'chat.left', chatId });
  },

  async markRead(userId, chatId) {
    const chat = await findChatForMember(chatId, userId);
    const readAt = await chatRepo.markRead(chatId, userId);
    publish(chat.participantIds, { type: 'chat.read', chatId, userId, readAt });
  },
};
