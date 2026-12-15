import { WebSocketServer } from 'ws';
import { env } from '../config/env.js';
import { chatRepo, userRepo } from '../repositories/index.js';
import { COOKIE_NAME, verifyAccessToken } from '../utils/token.js';

// userId -> every open socket of that user (several tabs/devices are normal).
const sockets = new Map();
const wss = new WebSocketServer({ noServer: true });

const readCookie = (header, name) => {
  const pair = (header ?? '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  return pair ? pair.slice(name.length + 1) : null;
};

// The browser sends the same httpOnly cookie on the WebSocket handshake, so no token is ever put in a URL.
const authenticate = async (req) => {
  const token = readCookie(req.headers.cookie, COOKIE_NAME);
  if (!token) return null;
  try {
    const payload = verifyAccessToken(token);
    if (!payload?.sub) return null;
    const user = await userRepo.findById(payload.sub);
    if (!user || (payload.v ?? 0) !== (user.tokenVersion ?? 0)) return null;
    return user.id;
  } catch {
    return null;
  }
};

export const isUserOnline = (userId) => (sockets.get(userId)?.size ?? 0) > 0;

export const getOnlineUserIds = () => [...sockets.keys()];

// Sends one event to every open socket of the given users.
export const publish = (userIds, event) => {
  const payload = JSON.stringify(event);
  for (const userId of new Set(userIds)) {
    for (const ws of sockets.get(userId) ?? []) {
      if (ws.readyState === ws.OPEN) ws.send(payload);
    }
  }
};

// Broadcasts an event to all connected users (optionally excluding one userId).
const broadcast = (event, excludeUserId = null) => {
  const payload = JSON.stringify(event);
  for (const [uid, set] of sockets.entries()) {
    if (uid === excludeUserId) continue;
    for (const ws of set) {
      if (ws.readyState === ws.OPEN) ws.send(payload);
    }
  }
};

const register = (userId, ws) => {
  const wasOffline = !sockets.has(userId);
  if (wasOffline) sockets.set(userId, new Set());
  sockets.get(userId).add(ws);
  if (wasOffline) {
    broadcast({ type: 'presence', userId, online: true }, userId);
  }
  ws.on('close', () => {
    sockets.get(userId)?.delete(ws);
    if (sockets.get(userId)?.size === 0) {
      sockets.delete(userId);
      broadcast({ type: 'presence', userId, online: false }, userId);
    }
  });
};

const handleIncomingMessage = async (userId, raw) => {
  if (typeof raw !== 'string' && !Buffer.isBuffer(raw)) return;
  const text = raw.toString();
  if (text.length > 2048) return;

  let msg;
  try {
    msg = JSON.parse(text);
  } catch {
    return;
  }

  if (msg?.type === 'chat.typing' && typeof msg.chatId === 'string' && msg.chatId.length > 0) {
    const chat = await chatRepo.findById(msg.chatId);
    if (!chat || !chat.participantIds.includes(userId)) return;
    const others = chat.participantIds.filter((id) => id !== userId);
    if (others.length > 0) {
      publish(others, {
        type: 'chat.typing',
        chatId: msg.chatId,
        userId,
        isTyping: Boolean(msg.isTyping),
      });
    }
  }
};

export const attachRealtime = (server) => {
  server.on('upgrade', async (req, socket, head) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    // A page on another website must not be able to open a socket with the visitor's cookie.
    const originOk = !req.headers.origin || req.headers.origin === env.clientOrigin;
    const userId = pathname === '/ws' && originOk ? await authenticate(req) : null;

    if (!userId || !originOk) {
      socket.on('error', () => {});
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.isAlive = true;
      ws.on('pong', () => {
        ws.isAlive = true;
      });
      ws.on('message', (data) => {
        handleIncomingMessage(userId, data).catch(() => {});
      });
      ws.on('error', () => ws.terminate());
      register(userId, ws);
    });
  });

  // Ping every 30s. A client that never answered the previous ping is gone, so drop it.
  const heartbeat = setInterval(() => {
    for (const set of sockets.values()) {
      for (const ws of set) {
        if (!ws.isAlive) {
          ws.terminate();
        } else {
          ws.isAlive = false;
          ws.ping();
        }
      }
    }
  }, 30_000).unref();

  server.on('close', () => clearInterval(heartbeat));
};
