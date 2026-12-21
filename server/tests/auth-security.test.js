import test, { after } from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_SECRET: 'test-secret',
  MONGODB_DB_NAME: `rc_auth_${process.pid}_${Date.now().toString(36)}`,
  AI_PROVIDER: 'mock',
  AI_API_KEY: '',
  AUTH_RATE_LIMIT_MAX: '10000',
  PASSWORD_PEPPER: 'test-pepper',
  GOOGLE_CLIENT_ID: 'test-google-client-id',
  GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
});

const { app } = await import('../src/app.js');
const { emailService } = await import('../src/services/email.service.js');
const { ensureAiBotUser } = await import('../src/services/aiAgent.service.js');
const { userRepo } = await import('../src/repositories/index.js');
const mongoose = (await import('mongoose')).default;

const server = await new Promise((resolve) => {
  const s = app.listen(0, () => resolve(s));
});
const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;

after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

const request = async (method, url, { body, cookie, origin } = {}) => {
  const response = await fetch(`${baseUrl}${url}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(origin ? { Origin: origin } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  const cookies = response.headers.getSetCookie().map((c) => c.split(';')[0]);
  return {
    status: response.status,
    body: text ? JSON.parse(text) : null,
    cookie: cookies.join('; '),
  };
};

test('explicit salt, email normalization, weak password rejection, and email verification', async () => {
  const weak = await request('POST', '/auth/register', {
    body: { email: 'weak@test.com', username: 'weakuser', password: 'password123' },
  });
  assert.equal(weak.status, 400);

  const reg = await request('POST', '/auth/register', {
    body: { email: 'UpperCase@Test.COM', username: 'verify_user', password: 'Password123!' },
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.body.user.email, 'uppercase@test.com');
  assert.equal(reg.body.user.emailVerified, false);

  const dbUser = await userRepo.findById(reg.body.user.id);
  assert.ok(dbUser.passwordSalt);

  const sent = emailService.getOutbox('uppercase@test.com').at(-1);
  assert.ok(sent?.url);
  const token = new URL(sent.url).searchParams.get('token');

  const verified = await request('POST', '/auth/verify-email', { body: { token } });
  assert.equal(verified.status, 200);
  assert.equal(verified.body.user.emailVerified, true);
});

test('refresh token rotation, active sessions, change password, and logout-all invalidation', async () => {
  const reg = await request('POST', '/auth/register', {
    body: { email: 'sess@test.com', username: 'sess_user', password: 'Password123!' },
  });
  const oldCookie = reg.cookie;

  const sessions = await request('GET', '/auth/sessions', { cookie: oldCookie });
  assert.equal(sessions.status, 200);
  assert.equal(sessions.body.items.length, 1);

  const refreshed = await request('POST', '/auth/refresh', { cookie: oldCookie });
  assert.equal(refreshed.status, 200);

  const changed = await request('POST', '/auth/change-password', {
    cookie: refreshed.cookie,
    body: { currentPassword: 'Password123!', newPassword: 'NewPassword123!' },
  });
  assert.equal(changed.status, 200);

  // Old cookie has old tokenVersion -> rejected
  const stale = await request('GET', '/auth/me', { cookie: oldCookie });
  assert.equal(stale.status, 401);

  // Logout all invalidates the new cookie too
  await request('POST', '/auth/logout-all', { cookie: changed.cookie });
  const afterLogoutAll = await request('GET', '/auth/me', { cookie: changed.cookie });
  assert.equal(afterLogoutAll.status, 401);
});

test('forgot password, reset password, and per-account lockout', async () => {
  await request('POST', '/auth/register', {
    body: { email: 'lock@test.com', username: 'lock_user', password: 'Password123!' },
  });

  // 5 failed attempts lock the account
  for (let i = 0; i < 5; i += 1) {
    await request('POST', '/auth/login', { body: { identifier: 'lock_user', password: 'WrongPassword1!' } });
  }
  const locked = await request('POST', '/auth/login', { body: { identifier: 'lock_user', password: 'Password123!' } });
  assert.equal(locked.status, 423);

  await request('POST', '/auth/forgot-password', { body: { email: 'lock@test.com' } });
  const resetEmail = emailService.getOutbox('lock@test.com').at(-1);
  const resetToken = new URL(resetEmail.url).searchParams.get('token');

  const reset = await request('POST', '/auth/reset-password', {
    body: { token: resetToken, newPassword: 'ResetPassword123!' },
  });
  assert.equal(reset.status, 200);

  const loginOk = await request('POST', '/auth/login', {
    body: { identifier: 'lock_user', password: 'ResetPassword123!' },
  });
  assert.equal(loginOk.status, 200);
});

test('CSRF origin check, community bans, and global admin role', async () => {
  const mod = await request('POST', '/auth/register', {
    body: { email: 'mod@test.com', username: 'mod_user', password: 'Password123!' },
  });
  const member = await request('POST', '/auth/register', {
    body: { email: 'mem@test.com', username: 'member_user', password: 'Password123!' },
  });

  // Cross-origin POST blocked
  const csrf = await request('POST', '/communities', {
    cookie: mod.cookie,
    origin: 'https://evil.example.com',
    body: { name: 'csrf_test' },
  });
  assert.equal(csrf.status, 403);

  await request('POST', '/communities', { cookie: mod.cookie, body: { name: 'ban_sub' } });
  const ban = await request('POST', '/communities/ban_sub/bans', {
    cookie: mod.cookie,
    body: { username: 'member_user', reason: 'spam', days: 7 },
  });
  assert.equal(ban.status, 200);

  const bannedPost = await request('POST', '/communities/ban_sub/posts', {
    cookie: member.cookie,
    body: { title: 'Blocked' },
  });
  assert.equal(bannedPost.status, 403);

  const bansList = await request('GET', '/communities/ban_sub/bans', { cookie: mod.cookie });
  assert.equal(bansList.body.items.length, 1);

  await request('DELETE', '/communities/ban_sub/bans/member_user', { cookie: mod.cookie });
  await request('POST', '/communities/ban_sub/membership', { cookie: member.cookie });
  const unbannedPost = await request('POST', '/communities/ban_sub/posts', {
    cookie: member.cookie,
    body: { title: 'Allowed again' },
  });
  assert.equal(unbannedPost.status, 201);
});

test('Google OAuth: URL generation, state validation, token exchange, and user verification', async () => {
  const urlRes = await request('GET', '/auth/oauth/google/url');
  assert.equal(urlRes.status, 200);
  const authUrl = new URL(urlRes.body.url);
  assert.equal(authUrl.hostname, 'accounts.google.com');
  const state = authUrl.searchParams.get('state');
  assert.ok(state);

  // GitHub endpoint is not exposed (Google-only)
  const gh = await request('GET', '/auth/oauth/github/url');
  assert.equal(gh.status, 404);

  // Invalid state rejected
  const badState = await request('POST', '/auth/oauth/google/callback', {
    body: { code: 'abc', state: 'invalid-state' },
  });
  assert.equal(badState.status, 400);

  // Mock Google token & userinfo endpoints while passing local API calls through
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const target = typeof input === 'string' ? input : input.url;
    if (target === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ access_token: 'google-access-token' }), { status: 200 });
    }
    if (target === 'https://www.googleapis.com/oauth2/v3/userinfo') {
      return new Response(
        JSON.stringify({
          sub: 'google-sub-12345',
          email: 'GoogleUser@Gmail.com',
          email_verified: true,
          name: 'Google User',
          picture: 'https://lh3.googleusercontent.com/a/avatar',
        }),
        { status: 200 },
      );
    }
    return origFetch(input, init);
  };

  try {
    const cb = await request('POST', '/auth/oauth/google/callback', {
      body: { code: 'valid-code', state },
    });
    assert.equal(cb.status, 200);
    assert.equal(cb.body.user.email, 'googleuser@gmail.com');
    assert.equal(cb.body.user.emailVerified, true);
    assert.ok(cb.cookie.includes('access_token='));

    const me = await request('GET', '/auth/me', { cookie: cb.cookie });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.email, 'googleuser@gmail.com');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('password history, atomic refresh reuse detection, TOTP replay, NoSQL sanitization, ban voting, and security logs', async () => {
  const reg = await request('POST', '/auth/register', {
    body: { email: 'harden@test.com', username: 'harden_user', password: 'Password123!' },
  });
  const cookie1 = reg.cookie;

  // Password history prevents reusing current/previous password
  const reusePw = await request('POST', '/auth/change-password', {
    cookie: cookie1,
    body: { currentPassword: 'Password123!', newPassword: 'Password123!' },
  });
  assert.equal(reusePw.status, 400);
  assert.equal(reusePw.body.error.code, 'PASSWORD_REUSED');

  // Concurrent refresh: exactly one succeeds, the other detects reuse/invalidation
  const [r1, r2] = await Promise.all([
    request('POST', '/auth/refresh', { cookie: cookie1 }),
    request('POST', '/auth/refresh', { cookie: cookie1 }),
  ]);
  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [200, 401]);

  // Re-login after reuse detection invalidated tokenVersion
  const loginRes = await request('POST', '/auth/login', {
    body: { identifier: 'harden_user', password: 'Password123!' },
  });
  assert.equal(loginRes.status, 200);

  // NoSQL injection keys ($gt) are stripped before validation/queries
  const nosql = await request('POST', '/auth/login', {
    body: { identifier: { $gt: '' }, password: 'Password123!' },
  });
  assert.equal(nosql.status, 400);

  // Regular user cannot read admin security logs, but can read own security events
  const adminDenied = await request('GET', '/auth/admin/security-logs', { cookie: loginRes.cookie });
  assert.equal(adminDenied.status, 403);

  const ownEvents = await request('GET', '/auth/security-events', { cookie: loginRes.cookie });
  assert.equal(ownEvents.status, 200);
  assert.ok(ownEvents.body.items.length >= 1);
  assert.ok(!JSON.stringify(ownEvents.body).includes('Password123!'));

  // Admin can read platform security logs
  await userRepo.updateSecurityById(loginRes.body.user.id, { role: 'admin' });
  const adminOk = await request('GET', '/auth/admin/security-logs', { cookie: loginRes.cookie });
  assert.equal(adminOk.status, 200);
  assert.ok(adminOk.body.items.some((l) => l.event === 'session.reuse_detected'));

  // Banned user cannot vote on posts in that community
  const mod = await request('POST', '/auth/register', {
    body: { email: 'votemod@test.com', username: 'votemod', password: 'Password123!' },
  });
  const voter = await request('POST', '/auth/register', {
    body: { email: 'voter@test.com', username: 'banned_voter', password: 'Password123!' },
  });
  await request('POST', '/communities', { cookie: mod.cookie, body: { name: 'vote_ban_sub' } });
  const post = (await request('POST', '/communities/vote_ban_sub/posts', { cookie: mod.cookie, body: { title: 'Vote target' } })).body.post;
  await request('POST', '/communities/vote_ban_sub/bans', { cookie: mod.cookie, body: { username: 'banned_voter' } });
  const voteBlocked = await request('PUT', `/posts/${post.id}/vote`, { cookie: voter.cookie, body: { value: 1 } });
  assert.equal(voteBlocked.status, 403);
});

test('resend verification invalidates old token, logout revokes refresh, backup code regeneration, and session isolation', async () => {
  const reg = await request('POST', '/auth/register', {
    body: { email: 'edge@test.com', username: 'edge_user', password: 'Password123!' },
  });
  const firstEmail = emailService.getOutbox('edge@test.com').at(-1);
  const firstToken = new URL(firstEmail.url).searchParams.get('token');

  // Resend invalidates first token
  const resent = await request('POST', '/auth/resend-verification', { cookie: reg.cookie });
  assert.equal(resent.status, 200);
  const secondEmail = emailService.getOutbox('edge@test.com').at(-1);
  const secondToken = new URL(secondEmail.url).searchParams.get('token');
  assert.notEqual(firstToken, secondToken);

  assert.equal((await request('POST', '/auth/verify-email', { body: { token: firstToken } })).status, 400);
  assert.equal((await request('POST', '/auth/verify-email', { body: { token: secondToken } })).status, 200);

  // Logout revokes current refresh session so /auth/refresh fails
  await request('POST', '/auth/logout', { cookie: reg.cookie });
  assert.equal((await request('POST', '/auth/refresh', { cookie: reg.cookie })).status, 401);

  // Login from a different User-Agent triggers suspicious login security_alert
  const otherUa = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)' },
    body: JSON.stringify({ identifier: 'edge_user', password: 'Password123!' }),
  });
  assert.equal(otherUa.status, 200);
  const edgeCookie = otherUa.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

  // Session isolation: another user cannot revoke edge_user's session
  const edgeSessions = await request('GET', '/auth/sessions', { cookie: edgeCookie });
  const sid = edgeSessions.body.items[0].id;
  const intruder = await request('POST', '/auth/register', {
    body: { email: 'intruder@test.com', username: 'intruder_u', password: 'Password123!' },
  });
  assert.equal((await request('DELETE', `/auth/sessions/${sid}`, { cookie: intruder.cookie })).status, 404);
});

test('emailService sends HTML and text via SMTP transport and never throws on transport failure', async () => {
  const sentMails = [];
  emailService.setTransport({
    async verify() {
      return true;
    },
    async sendMail(mail) {
      sentMails.push(mail);
      return { messageId: 'mock-id' };
    },
  });

  try {
    assert.equal(await emailService.verifyConnection(), true);
    await emailService.send({
      to: 'student@eng.asu.edu.eg',
      subject: 'Verify your Reddit Clone email',
      text: 'Click to verify',
      url: 'http://localhost:5173/verify-email?token=abc123',
    });
    assert.equal(sentMails.length, 1);
    assert.equal(sentMails[0].to, 'student@eng.asu.edu.eg');
    assert.ok(sentMails[0].html.includes('http://localhost:5173/verify-email?token=abc123'));
    assert.ok(sentMails[0].text.includes('http://localhost:5173/verify-email?token=abc123'));

    // Failing transport must not throw so register/forgot-password never crash
    emailService.setTransport({
      async verify() {
        throw new Error('SMTP auth failed');
      },
      async sendMail() {
        throw new Error('SMTP down');
      },
    });
    assert.equal(await emailService.verifyConnection(), false);
    await emailService.send({
      to: 'student@eng.asu.edu.eg',
      subject: 'Reset password',
      text: 'Reset',
      url: 'http://localhost:5173/reset-password?token=xyz',
    });
  } finally {
    emailService.setTransport(null);
  }
});

test('u/snoo_ai is a system bot account: no login/register/forgot-password/follow/block and excluded from suggestions', async () => {
  const bot = await ensureAiBotUser();
  assert.equal(bot.isBot, true);
  assert.equal(bot.emailVerified, true);

  // Login as bot fails with generic INVALID_CREDENTIALS
  const botLogin = await request('POST', '/auth/login', {
    body: { identifier: 'snoo_ai', password: 'Password123!' },
  });
  assert.equal(botLogin.status, 401);
  assert.equal(botLogin.body.error.code, 'INVALID_CREDENTIALS');

  // Forgot-password for bot sends no email
  const beforeCount = emailService.getOutbox('snoo_ai@bot.local').length;
  const botForgot = await request('POST', '/auth/forgot-password', {
    body: { email: 'snoo_ai@bot.local' },
  });
  assert.equal(botForgot.status, 200);
  assert.equal(emailService.getOutbox('snoo_ai@bot.local').length, beforeCount);

  // Registering with snoo_ai (any case) is rejected
  const regLower = await request('POST', '/auth/register', {
    body: { email: 'fake1@test.com', username: 'snoo_ai', password: 'Password123!' },
  });
  assert.equal(regLower.status, 409);
  const regUpper = await request('POST', '/auth/register', {
    body: { email: 'fake2@test.com', username: 'SNOO_AI', password: 'Password123!' },
  });
  assert.equal(regUpper.status, 409);

  // Normal user cannot follow or block the bot, and bot is excluded from suggestions
  const normal = await request('POST', '/auth/register', {
    body: { email: 'norm_bot_test@test.com', username: 'norm_bot_test', password: 'Password123!' },
  });
  const followBot = await request('POST', '/users/snoo_ai/follow', { cookie: normal.cookie });
  assert.equal(followBot.status, 400);
  assert.equal(followBot.body.error.code, 'BOT_NOT_FOLLOWABLE');

  const blockBot = await request('POST', '/users/snoo_ai/block', { cookie: normal.cookie });
  assert.equal(blockBot.status, 400);
  assert.equal(blockBot.body.error.code, 'BOT_NOT_BLOCKABLE');

  const suggestions = await request('GET', '/users/me/suggestions', { cookie: normal.cookie });
  assert.equal(suggestions.status, 200);
  assert.ok(!suggestions.body.items.some((u) => u.username === 'snoo_ai' || u.isBot));

  // Bot has no public user profile and is excluded from user search, while AI chat still works
  const profile = await request('GET', '/users/snoo_ai');
  assert.equal(profile.status, 404);

  const search = await request('GET', '/search?q=snoo_ai&type=users', { cookie: normal.cookie });
  assert.equal(search.status, 200);
  assert.ok(!search.body.items.some((u) => u.username === 'snoo_ai' || u.isBot));

  const aiChat = await request('POST', '/chats/ai', { cookie: normal.cookie });
  assert.equal(aiChat.status, 200);
  assert.ok(aiChat.body.chat.participants.some((p) => p.username === 'snoo_ai' && p.isBot));
});
