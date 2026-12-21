import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_SECRET: 'test-secret',
  MONGODB_DB_NAME: `rc_ws_${process.pid}_${Date.now().toString(36)}`,
  AI_PROVIDER: 'mock',
  AI_API_KEY: '',
  AUTH_RATE_LIMIT_MAX: '10000',
});

const { app } = await import('../src/app.js');
const { attachRealtime } = await import('../src/realtime/hub.js');
const { env } = await import('../src/config/env.js');
const { executeTool } = await import('../src/services/aiAgent.service.js');
const mongoose = (await import('mongoose')).default;

const server = await new Promise((resolve) => {
  const s = app.listen(0, () => resolve(s));
});
attachRealtime(server);

const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/api/v1`;
const wsUrl = `ws://127.0.0.1:${port}/ws`;

after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

const request = async (method, url, { body, cookie } = {}) => {
  const response = await fetch(`${baseUrl}${url}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text ? JSON.parse(text) : null,
    cookie: response.headers.getSetCookie()[0]?.split(';')[0],
  };
};

let counter = 0;
const newUser = async (prefix = 'u') => {
  counter += 1;
  const username = `${prefix}${counter}`;
  const res = await request('POST', '/auth/register', {
    body: { email: `${username}@test.com`, username, password: 'Password123!' },
  });
  return { username, cookie: res.cookie, id: res.body.user.id };
};

const connectWs = (cookie, origin = env.clientOrigin) =>
  new Promise((resolve, reject) => {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (origin) headers.Origin = origin;
    const ws = new WebSocket(wsUrl, { headers });
    const messages = [];
    ws.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
    ws.on('open', () => resolve({ ws, messages }));
    ws.on('unexpected-response', (_req, res) => reject(Object.assign(new Error('WS rejected'), { statusCode: res.statusCode })));
    ws.on('error', reject);
  });

const waitFor = async (predicate, timeoutMs = 4000) => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const result = predicate();
    if (result) return result;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error('Timed out waiting for condition');
};

const alice = await newUser('alice');
const bob = await newUser('bob');
const carol = await newUser('carol');

test('WebSocket rejects unauthenticated and bad-Origin connections with 401', async () => {
  await assert.rejects(() => connectWs(null), (err) => err.statusCode === 401);
  await assert.rejects(() => connectWs(alice.cookie, 'https://evil.example.com'), (err) => err.statusCode === 401);
});

test('WebSocket multi-tab delivery, presence, typing, read receipts, and live notifications', async () => {
  const aliceWs = await connectWs(alice.cookie);
  const tab1 = await connectWs(bob.cookie);
  const tab2 = await connectWs(bob.cookie);

  try {
    // Alice should see bob's presence online event
    await waitFor(() => aliceWs.messages.find((m) => m.type === 'presence' && m.userId === bob.id && m.online === true));

    // Open chat and send message -> both bob tabs receive chat.message
    const opened = await request('POST', '/chats', { cookie: alice.cookie, body: { usernames: [bob.username] } });
    const chatId = opened.body.chat.id;
    assert.ok(opened.body.chat.readAt !== undefined);

    // Alice sends typing event -> Bob receives chat.typing
    aliceWs.ws.send(JSON.stringify({ type: 'chat.typing', chatId, isTyping: true }));
    await waitFor(() => tab1.messages.find((m) => m.type === 'chat.typing' && m.chatId === chatId && m.userId === alice.id && m.isTyping));

    await request('POST', `/chats/${chatId}/messages`, { cookie: alice.cookie, body: { body: 'hello multi-tab' } });
    await waitFor(() => tab1.messages.find((m) => m.type === 'chat.message' && m.message.body === 'hello multi-tab'));
    await waitFor(() => tab2.messages.find((m) => m.type === 'chat.message' && m.message.body === 'hello multi-tab'));

    // Bob marks read -> Alice receives chat.read and GET /chats has readAt
    await request('POST', `/chats/${chatId}/read`, { cookie: bob.cookie });
    await waitFor(() => aliceWs.messages.find((m) => m.type === 'chat.read' && m.chatId === chatId && m.userId === bob.id));
    const listRes = await request('GET', '/chats', { cookie: alice.cookie });
    assert.ok(listRes.body.items[0].readAt[bob.id]);

    // Follow -> Bob receives notification event
    await request('POST', `/users/${bob.username}/follow`, { cookie: alice.cookie });
    await waitFor(() => tab1.messages.find((m) => m.type === 'notification'));
  } finally {
    tab1.ws.close();
    tab2.ws.close();
    aliceWs.ws.close();
  }
});

test('AI Agent with tool calling answers using live database posts via WebSocket', async () => {
  await request('POST', '/communities', { cookie: alice.cookie, body: { name: 'ai_test_sub', description: 'Testing AI tools' } });
  const createdPost = (
    await request('POST', '/communities/ai_test_sub/posts', {
      cookie: alice.cookie,
      body: { title: 'Unique Quantum Database Post', body: 'Details about tool calling' },
    })
  ).body.post;
  await request('POST', `/posts/${createdPost.id}/comments`, { cookie: bob.cookie, body: { body: 'Great explanation!' } });
  await request('PUT', `/posts/${createdPost.id}/save`, { cookie: alice.cookie });

  const commentsTool = await executeTool('get_post_comments', { postId: createdPost.id });
  assert.equal(commentsTool.comments.length, 1);
  assert.equal(commentsTool.comments[0].body, 'Great explanation!');

  const savedTool = await executeTool('get_my_saved_posts', {}, { viewerId: alice.id });
  assert.ok(savedTool.posts.some((p) => p.id === createdPost.id));

  const aliceWs = await connectWs(alice.cookie);
  try {
    const aiChat = await request('POST', '/chats/ai', { cookie: alice.cookie });
    assert.equal(aiChat.status, 200);
    const chatId = aiChat.body.chat.id;

    await request('POST', `/chats/${chatId}/messages`, {
      cookie: alice.cookie,
      body: { body: 'Show popular posts in r/ai_test_sub' },
    });

    await waitFor(() => aliceWs.messages.find((m) => m.type === 'chat.stream_chunk' && m.chatId === chatId), 5000);
    const botMsg = await waitFor(
      () => aliceWs.messages.find((m) => m.type === 'chat.message' && m.chatId === chatId && m.message.senderId !== alice.id),
      5000,
    );
    assert.ok(botMsg.message.body.includes('Unique Quantum Database Post'));
  } finally {
    aliceWs.ws.close();
  }
});

test('Chat edit/delete, media messages, group management, and participant cap alignment', async () => {
  const tooMany = await request('POST', '/chats', {
    cookie: alice.cookie,
    body: { usernames: ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8'] },
  });
  assert.equal(tooMany.status, 400);

  const group = await request('POST', '/chats', {
    cookie: alice.cookie,
    body: { usernames: [bob.username, carol.username], name: 'Study Group' },
  });
  assert.equal(group.status, 200);
  const chatId = group.body.chat.id;
  assert.equal(group.body.chat.name, 'Study Group');

  const renamed = await request('PATCH', `/chats/${chatId}`, { cookie: alice.cookie, body: { name: 'Task 6 Team' } });
  assert.equal(renamed.body.chat.name, 'Task 6 Team');

  const mediaMsg = await request('POST', `/chats/${chatId}/messages`, {
    cookie: alice.cookie,
    body: { mediaUrls: ['https://example.com/pic.png'] },
  });
  assert.equal(mediaMsg.status, 201);
  assert.deepEqual(mediaMsg.body.message.mediaUrls, ['https://example.com/pic.png']);

  const textMsg = await request('POST', `/chats/${chatId}/messages`, { cookie: alice.cookie, body: { body: 'original' } });
  const msgId = textMsg.body.message.id;

  const edited = await request('PATCH', `/chats/${chatId}/messages/${msgId}`, { cookie: alice.cookie, body: { body: 'updated' } });
  assert.equal(edited.body.message.body, 'updated');
  assert.ok(edited.body.message.editedAt);

  const deleted = await request('DELETE', `/chats/${chatId}/messages/${msgId}`, { cookie: alice.cookie });
  assert.equal(deleted.body.message.deleted, true);

  const left = await request('DELETE', `/chats/${chatId}/membership`, { cookie: carol.cookie });
  assert.equal(left.status, 204);
});

test('Notifications: commentId deep-link, per-item read/delete, mentions, and mod removal', async () => {
  await request('POST', '/communities', { cookie: alice.cookie, body: { name: 'notif_test' } });
  await request('POST', '/communities/notif_test/membership', { cookie: bob.cookie });
  const post = (await request('POST', '/communities/notif_test/posts', { cookie: bob.cookie, body: { title: 'Post for @carol3' } })).body.post;
  const comment = (
    await request('POST', `/posts/${post.id}/comments`, { cookie: alice.cookie, body: { body: 'Hey @carol3 check this' } })
  ).body.comment;

  const bobNotifs = await request('GET', '/notifications', { cookie: bob.cookie });
  const commentNotif = bobNotifs.body.items.find((n) => n.type === 'post_comment');
  assert.ok(commentNotif);
  assert.equal(commentNotif.commentId, comment.id);

  // Per-notification mark read & delete
  assert.equal((await request('POST', `/notifications/${commentNotif.id}/read`, { cookie: bob.cookie })).status, 204);
  assert.equal((await request('DELETE', `/notifications/${commentNotif.id}`, { cookie: bob.cookie })).status, 204);

  // Carol got mention notifications
  const carolMentions = await request('GET', '/notifications?filter=mentions', { cookie: carol.cookie });
  assert.ok(carolMentions.body.items.some((n) => n.type === 'mention'));

  // Moderator (alice) removes bob's post -> bob gets post_removed notification
  await request('DELETE', `/posts/${post.id}`, { cookie: alice.cookie });
  const bobAfterRemove = await request('GET', '/notifications', { cookie: bob.cookie });
  assert.ok(bobAfterRemove.body.items.some((n) => n.type === 'post_removed'));
});

test('Social: public followers/following, block/unblock, and dismiss suggestions', async () => {
  const pubFollowers = await request('GET', `/users/${bob.username}/followers`);
  assert.equal(pubFollowers.status, 200);
  assert.ok(pubFollowers.body.items.some((u) => u.username === alice.username));

  // Carol posts and comments on a post
  await request('POST', '/communities', { cookie: carol.cookie, body: { name: 'block_test' } });
  const carolPost = (
    await request('POST', '/communities/block_test/posts', { cookie: carol.cookie, body: { title: 'CarolHiddenPost' } })
  ).body.post;
  await request('POST', `/posts/${carolPost.id}/comments`, { cookie: carol.cookie, body: { body: 'CarolHiddenComment' } });

  // Block carol -> removes follow/prevents chat, hides carol's posts/comments/search
  const blocked = await request('POST', `/users/${carol.username}/block`, { cookie: alice.cookie });
  assert.equal(blocked.body.blocked, true);

  const chatBlocked = await request('POST', '/chats', { cookie: alice.cookie, body: { usernames: [carol.username] } });
  assert.equal(chatBlocked.status, 403);

  const searchUsers = await request('GET', `/search?q=${carol.username}&type=users`, { cookie: alice.cookie });
  assert.ok(!searchUsers.body.items.some((u) => u.username === carol.username));

  const searchPosts = await request('GET', '/search?q=CarolHiddenPost&type=posts', { cookie: alice.cookie });
  assert.ok(!searchPosts.body.items.some((p) => p.id === carolPost.id));

  const threadComments = await request('GET', `/posts/${carolPost.id}/comments`, { cookie: alice.cookie });
  assert.ok(!threadComments.body.items.some((c) => c.body === 'CarolHiddenComment'));

  const blockedList = await request('GET', '/users/me/blocked', { cookie: alice.cookie });
  assert.ok(blockedList.body.items.some((u) => u.username === carol.username));

  await request('DELETE', `/users/${carol.username}/block`, { cookie: alice.cookie });
  await request('POST', `/users/${carol.username}/dismiss-suggestion`, { cookie: alice.cookie });
  const suggestions = await request('GET', '/users/me/suggestions', { cookie: alice.cookie });
  assert.ok(!suggestions.body.items.some((u) => u.username === carol.username));
});
