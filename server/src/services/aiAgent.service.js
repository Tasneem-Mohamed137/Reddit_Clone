import { env } from '../config/env.js';
import { commentRepo, communityRepo, notificationRepo, postRepo, userPostRepo, userRepo } from '../repositories/index.js';
import { Community } from '../repositories/mongo/models.js';
import { hashPassword, randomToken } from '../utils/crypto.js';
import { isRealAiConfigured } from './ai.service.js';

export const AI_BOT_USERNAME = 'snoo_ai';
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_TOOL_ROUNDS = 4;

const SYSTEM_PROMPT = `You are Snoo AI (u/${AI_BOT_USERNAME}), a helpful, friendly AI assistant built into this Reddit Clone.
You have access to live database tools to look up posts, post comments, communities, user profiles, and (when asked) the user's own notifications and saved posts.
- When the user asks about posts, trends, discussions, comments, communities (r/...), or users (u/...), use your tools to fetch real data from the database.
- When the user asks general knowledge or coding questions, answer directly and concisely.
- Cite post titles and community names (e.g., r/programming) when referencing platform data.
- Keep responses clear, concise, and helpful. Match the user's language (English, Arabic, etc.).`;

let cachedBotUser = null;

export const ensureAiBotUser = async () => {
  if (cachedBotUser) {
    const stillExists = await userRepo.findById(cachedBotUser.id);
    if (stillExists) return stillExists;
    cachedBotUser = null;
  }
  let bot = await userRepo.findByUsername(AI_BOT_USERNAME);
  if (!bot) {
    const { passwordHash, passwordSalt } = await hashPassword(randomToken(32));
    bot = await userRepo.create({
      email: `${AI_BOT_USERNAME}@bot.local`,
      username: AI_BOT_USERNAME,
      passwordHash,
      passwordSalt,
      emailVerified: true,
      isBot: true,
    });
    bot = await userRepo.updateById(bot.id, {
      displayName: 'Snoo AI',
      bio: 'AI Assistant with live access to posts, comments, communities, and profiles.',
    });
  } else if (!bot.isBot || !bot.emailVerified) {
    bot = await userRepo.updateSecurityById(bot.id, { isBot: true, emailVerified: true });
  }
  cachedBotUser = bot;
  return bot;
};

/* ------------------------------------------------------------------ TOOLS */
const toolSchemas = [
  {
    name: 'search_posts',
    description: 'Search posts in the database by keyword or topic.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search keywords or phrase' },
        limit: { type: 'number', description: 'Max number of posts to return (default 5, max 10)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_popular_posts',
    description: 'Get popular, hot, top, or newest posts, optionally filtered by community name.',
    parameters: {
      type: 'object',
      properties: {
        sort: { type: 'string', enum: ['hot', 'top', 'new'], description: 'Sort order (default hot)' },
        community: { type: 'string', description: 'Optional community name without r/ prefix' },
        limit: { type: 'number', description: 'Max number of posts to return (default 5, max 10)' },
      },
    },
  },
  {
    name: 'get_post_comments',
    description: 'Get top comments on a specific post by postId.',
    parameters: {
      type: 'object',
      properties: {
        postId: { type: 'string', description: 'The ID of the post' },
        limit: { type: 'number', description: 'Max number of comments (default 8, max 20)' },
      },
      required: ['postId'],
    },
  },
  {
    name: 'get_community_info',
    description: 'Get details, member count, description, and rules for a specific community.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Community name (without r/)' },
      },
      required: ['name'],
    },
  },
  {
    name: 'list_communities',
    description: 'List the most popular communities on the platform.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max number of communities (default 5, max 10)' },
      },
    },
  },
  {
    name: 'get_user_profile',
    description: 'Get public profile information (displayName, bio, karma) for a user.',
    parameters: {
      type: 'object',
      properties: {
        username: { type: 'string', description: 'Username (without u/)' },
      },
      required: ['username'],
    },
  },
  {
    name: 'get_my_notifications',
    description: 'Get the current user recent notifications.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max number of notifications (default 5, max 15)' },
      },
    },
  },
  {
    name: 'get_my_saved_posts',
    description: 'Get the current user saved posts.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max number of saved posts (default 5, max 10)' },
      },
    },
  },
];

const hydrateToolPosts = async (posts) => {
  if (!posts.length) return [];
  const [communities, authors] = await Promise.all([
    communityRepo.findByIds([...new Set(posts.map((p) => p.communityId))]),
    userRepo.findByIds([...new Set(posts.map((p) => p.authorId))]),
  ]);
  const commMap = new Map(communities.map((c) => [c.id, c.name]));
  const authorMap = new Map(authors.map((u) => [u.id, u.username]));
  return posts.map((p) => ({
    id: p.id,
    title: p.title,
    body: p.body ? p.body.slice(0, 280) : '',
    community: `r/${commMap.get(p.communityId) ?? 'unknown'}`,
    author: `u/${authorMap.get(p.authorId) ?? 'deleted'}`,
    score: p.score,
    commentCount: p.commentCount,
    createdAt: p.createdAt,
  }));
};

export const executeTool = async (name, args = {}, { viewerId = null } = {}) => {
  const limit = Math.min(Math.max(Number(args.limit) || 5, 1), 20);

  if (name === 'search_posts') {
    const q = String(args.query ?? '').trim();
    if (!q) return { posts: [] };
    const posts = await postRepo.search(q, Math.min(limit, 10));
    return { posts: await hydrateToolPosts(posts) };
  }

  if (name === 'get_popular_posts') {
    const sort = ['hot', 'top', 'new'].includes(args.sort) ? args.sort : 'hot';
    let communityIds;
    if (args.community) {
      const cleanName = String(args.community).replace(/^r\//i, '').trim();
      const comm = await communityRepo.findByName(cleanName);
      if (!comm) return { error: `Community r/${cleanName} not found`, posts: [] };
      communityIds = [comm.id];
    }
    const { items } = await postRepo.list({ sort, limit: Math.min(limit, 10), communityIds });
    return { posts: await hydrateToolPosts(items) };
  }

  if (name === 'get_post_comments') {
    const postId = String(args.postId ?? '').trim();
    if (!postId) return { error: 'postId is required', comments: [] };
    const post = await postRepo.findById(postId);
    if (!post) return { error: 'Post not found', comments: [] };
    const comments = (await commentRepo.listByPost(postId))
      .filter((c) => !c.deleted)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
    const authors = new Map(
      (await userRepo.findByIds([...new Set(comments.map((c) => c.authorId).filter(Boolean))])).map((u) => [u.id, u.username]),
    );
    return {
      postTitle: post.title,
      comments: comments.map((c) => ({
        id: c.id,
        author: `u/${authors.get(c.authorId) ?? 'deleted'}`,
        body: c.body.slice(0, 300),
        score: c.score,
      })),
    };
  }

  if (name === 'get_community_info') {
    const cleanName = String(args.name ?? '').replace(/^r\//i, '').trim();
    const comm = await communityRepo.findByName(cleanName);
    if (!comm) return { error: `Community r/${cleanName} not found` };
    return {
      name: `r/${comm.name}`,
      description: comm.description,
      memberCount: comm.memberCount,
      rules: comm.rules ?? [],
    };
  }

  if (name === 'list_communities') {
    const docs = await Community.find({}).sort({ memberCount: -1 }).limit(Math.min(limit, 10)).lean();
    return {
      communities: docs.map((c) => ({
        name: `r/${c.name}`,
        description: c.description,
        memberCount: c.memberCount,
      })),
    };
  }

  if (name === 'get_user_profile') {
    const cleanUsername = String(args.username ?? '').replace(/^u\//i, '').trim();
    const user = await userRepo.findByUsername(cleanUsername);
    if (!user) return { error: `User u/${cleanUsername} not found` };
    return {
      username: `u/${user.username}`,
      displayName: user.displayName,
      bio: user.bio,
      karma: user.karma,
      createdAt: user.createdAt,
    };
  }

  if (name === 'get_my_notifications') {
    if (!viewerId) return { error: 'User context unavailable' };
    const { items } = await notificationRepo.listForUser(viewerId, { limit: Math.min(limit, 15) });
    const actors = new Map((await userRepo.findByIds([...new Set(items.map((n) => n.actorId))])).map((u) => [u.id, u.username]));
    return {
      notifications: items.map((n) => ({
        type: n.type,
        actor: `u/${actors.get(n.actorId) ?? 'someone'}`,
        read: Boolean(n.readAt),
        createdAt: n.createdAt,
      })),
    };
  }

  if (name === 'get_my_saved_posts') {
    if (!viewerId) return { error: 'User context unavailable' };
    const ids = await userPostRepo.listSavedIds(viewerId);
    if (!ids.length) return { posts: [] };
    const { items } = await postRepo.list({ ids, limit: Math.min(limit, 10) });
    return { posts: await hydrateToolPosts(items) };
  }

  return { error: `Unknown tool: ${name}` };
};

/* ------------------------------------------------------ PROVIDER CALLS */
const GEMINI_FALLBACKS = ['gemini-2.5-flash', 'gemini-flash-lite-latest'];
const TRY_NEXT_MODEL = new Set([404, 429, 500, 503]);

const postJson = async (url, headers, body) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    const text = await response.text();
    const err = new Error(`AI provider error ${response.status}: ${text.slice(0, 200)}`);
    err.providerStatus = response.status;
    throw err;
  }
  return response.json();
};

const emitChunks = async (text, onChunk) => {
  if (!onChunk || !text) return;
  const words = text.split(/(\s+)/);
  const step = 4;
  for (let i = 0; i < words.length; i += step) {
    onChunk(words.slice(i, i + step).join(''));
    await new Promise((r) => setTimeout(r, 12));
  }
};

const runGeminiAgentWithModel = async (model, messages, ctx) => {
  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const tools = [{ functionDeclarations: toolSchemas }];

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const data = await postJson(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      { 'x-goog-api-key': env.ai.apiKey },
      {
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents,
        tools,
      },
    );

    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const functionCalls = parts.filter((p) => p.functionCall);
    if (functionCalls.length === 0) {
      const text = parts.map((p) => p.text ?? '').join('').trim() || 'I could not generate a response right now.';
      await emitChunks(text, ctx.onChunk);
      return text;
    }

    contents.push({ role: 'model', parts });
    const responseParts = [];
    for (const fc of functionCalls) {
      const result = await executeTool(fc.functionCall.name, fc.functionCall.args ?? {}, ctx);
      responseParts.push({
        functionResponse: {
          name: fc.functionCall.name,
          response: result,
        },
      });
    }
    contents.push({ role: 'user', parts: responseParts });
  }
  return 'I checked the database but reached the tool-call limit. Please try rephrasing your question.';
};

const runGeminiAgent = async (messages, ctx) => {
  const models = [...new Set([env.ai.model || 'gemini-flash-latest', ...GEMINI_FALLBACKS])];
  let lastError;
  for (const model of models) {
    try {
      return await runGeminiAgentWithModel(model, messages, ctx);
    } catch (err) {
      if (!TRY_NEXT_MODEL.has(err.providerStatus)) throw err;
      console.warn(`[ai-agent] ${model} failed (${err.providerStatus}), trying next model`);
      lastError = err;
    }
  }
  throw lastError;
};

const runOpenAiAgent = async (messages, ctx) => {
  const model = env.ai.model || 'gpt-4o-mini';
  const tools = toolSchemas.map((t) => ({ type: 'function', function: t }));
  const conversation = [{ role: 'system', content: SYSTEM_PROMPT }, ...messages];

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const data = await postJson(
      'https://api.openai.com/v1/chat/completions',
      { Authorization: `Bearer ${env.ai.apiKey}` },
      { model, messages: conversation, tools },
    );
    const msg = data.choices?.[0]?.message;
    if (!msg) break;
    conversation.push(msg);

    if (!msg.tool_calls?.length) {
      const text = (msg.content ?? '').trim() || 'I could not generate a response right now.';
      await emitChunks(text, ctx.onChunk);
      return text;
    }

    for (const tc of msg.tool_calls) {
      let args = {};
      try {
        args = JSON.parse(tc.function.arguments || '{}');
      } catch {
        args = {};
      }
      const result = await executeTool(tc.function.name, args, ctx);
      conversation.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: JSON.stringify(result),
      });
    }
  }
  return 'I checked the database but reached the tool-call limit. Please try rephrasing your question.';
};

const runAnthropicAgent = async (messages, ctx) => {
  const model = env.ai.model || 'claude-sonnet-5-5';
  const tools = toolSchemas.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
  const conversation = messages.map((m) => ({ role: m.role, content: m.content }));

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const data = await postJson(
      'https://api.anthropic.com/v1/messages',
      { 'x-api-key': env.ai.apiKey, 'anthropic-version': '2023-06-01' },
      { model, max_tokens: 600, system: SYSTEM_PROMPT, messages: conversation, tools },
    );
    const blocks = data.content ?? [];
    conversation.push({ role: 'assistant', content: blocks });

    const toolUses = blocks.filter((b) => b.type === 'tool_use');
    if (toolUses.length === 0) {
      const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('').trim() || 'I could not generate a response right now.';
      await emitChunks(text, ctx.onChunk);
      return text;
    }

    const toolResults = [];
    for (const tu of toolUses) {
      const result = await executeTool(tu.name, tu.input ?? {}, ctx);
      toolResults.push({
        type: 'tool_result',
        tool_use_id: tu.id,
        content: JSON.stringify(result),
      });
    }
    conversation.push({ role: 'user', content: toolResults });
  }
  return 'I checked the database but reached the tool-call limit. Please try rephrasing your question.';
};

// Local tool-calling fallback when AI_PROVIDER=mock or no API key is configured.
const runMockAgent = async (latestText, ctx) => {
  const lower = latestText.toLowerCase();
  let reply;

  if (lower.includes('notification') || lower.includes('إشعار')) {
    const { notifications } = await executeTool('get_my_notifications', { limit: 5 }, ctx);
    reply = notifications?.length
      ? `Your latest notifications:\n${notifications.map((n) => `- **${n.actor}** (${n.type})${n.read ? '' : ' • unread'}`).join('\n')}`
      : 'You have no notifications right now.';
  } else if (lower.includes('saved') || lower.includes('محفوظ')) {
    const { posts } = await executeTool('get_my_saved_posts', { limit: 5 }, ctx);
    reply = posts?.length
      ? `Your saved posts:\n${posts.map((p) => `- **${p.title}** in ${p.community} (${p.score} pts)`).join('\n')}`
      : 'You have no saved posts yet.';
  } else {
    const commMatch = latestText.match(/r\/([a-zA-Z0-9_]+)/i);
    const userMatch = latestText.match(/u\/([a-zA-Z0-9_]+)/i);

    if (commMatch && (lower.includes('rule') || lower.includes('info') || lower.includes('about') || lower.includes('قوانين'))) {
      const info = await executeTool('get_community_info', { name: commMatch[1] }, ctx);
      if (info.error) reply = info.error;
      else {
        const rulesText = info.rules?.length
          ? `\n**Rules:**\n${info.rules.map((r, i) => `${i + 1}. ${r.title}`).join('\n')}`
          : '\nNo rules listed.';
        reply = `**${info.name}** (${info.memberCount} members): ${info.description || 'No description.'}${rulesText}`;
      }
    } else if (userMatch && userMatch[1].toLowerCase() !== AI_BOT_USERNAME) {
      const profile = await executeTool('get_user_profile', { username: userMatch[1] }, ctx);
      reply = profile.error
        ? profile.error
        : `**${profile.username}** (${profile.displayName}) — Karma: ${profile.karma}. ${profile.bio || ''}`.trim();
    } else if (lower.includes('communit') || lower.includes('subreddits')) {
      const { communities } = await executeTool('list_communities', { limit: 5 }, ctx);
      reply = communities.length
        ? `Top communities:\n${communities.map((c) => `- **${c.name}** (${c.memberCount} members): ${c.description}`).join('\n')}`
        : 'No communities found yet.';
    } else if (lower.includes('popular') || lower.includes('trend') || lower.includes('top post') || lower.includes('hot') || lower.includes('ترند') || lower.includes('بوست')) {
      const { posts } = await executeTool('get_popular_posts', {
        sort: lower.includes('top') ? 'top' : lower.includes('new') ? 'new' : 'hot',
        community: commMatch?.[1],
        limit: 5,
      }, ctx);
      reply = posts.length
        ? `Here are the latest posts from the database:\n${posts.map((p) => `- **${p.title}** in ${p.community} (${p.score} pts, ${p.commentCount} comments)`).join('\n')}`
        : 'No posts found matching that criteria.';
    } else if (lower.includes('search') || lower.includes('find') || lower.includes('دور')) {
      const q = latestText.replace(/^(search|find|look up)\s+(for\s+)?/i, '').trim() || latestText;
      const { posts } = await executeTool('search_posts', { query: q, limit: 5 }, ctx);
      reply = posts.length
        ? `Search results for "${q}":\n${posts.map((p) => `- **${p.title}** in ${p.community} by ${p.author} (${p.score} pts)`).join('\n')}`
        : `I searched the database for "${q}" and found no matching posts.`;
    } else {
      reply = `Hi! I'm **Snoo AI**. Ask me about trending posts, communities (e.g. \`r/programming\`), users (e.g. \`u/omar_dev\`), your notifications/saved posts, or any general question!`;
    }
  }

  await emitChunks(reply, ctx.onChunk);
  return reply;
};

export const aiAgentService = {
  async reply(historyMessages, { viewerId = null, onChunk = null } = {}) {
    const formatted = historyMessages
      .filter((m) => m.body && !m.deleted)
      .map((m) => ({
        role: m.isBot ? 'assistant' : 'user',
        content: m.body,
      }));
    const latest = formatted[formatted.length - 1]?.content ?? '';
    const ctx = { viewerId, onChunk };

    if (!isRealAiConfigured()) {
      return runMockAgent(latest, ctx);
    }

    try {
      if (env.ai.provider === 'gemini') return await runGeminiAgent(formatted, ctx);
      if (env.ai.provider === 'openai') return await runOpenAiAgent(formatted, ctx);
      if (env.ai.provider === 'anthropic') return await runAnthropicAgent(formatted, ctx);
      return await runMockAgent(latest, ctx);
    } catch (err) {
      console.error('[ai-agent] provider failed:', err.message);
      const msg = "Sorry, I couldn't reach the AI provider right now. Please try again in a moment.";
      await emitChunks(msg, ctx.onChunk);
      return msg;
    }
  },
};
