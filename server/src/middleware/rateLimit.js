import { AppError } from '../utils/AppError.js';

const MAX_KEYS = 5000;

// Sliding-window limiter kept in memory (enough for one server instance).
// Keyed by user id when logged in, otherwise by IP.
export const rateLimit = ({ windowMs, max }) => {
  const hits = new Map();
  const prune = (now) => {
    for (const [key, times] of hits.entries()) {
      const recent = times.filter((time) => now - time < windowMs);
      if (recent.length === 0) hits.delete(key);
      else hits.set(key, recent);
    }
  };
  setInterval(() => prune(Date.now()), Math.max(windowMs, 60_000)).unref();

  return (req, _res, next) => {
    const key = req.userId ?? req.ip;
    const now = Date.now();
    if (hits.size > MAX_KEYS) prune(now);
    const recent = (hits.get(key) ?? []).filter((time) => now - time < windowMs);
    if (recent.length >= max) {
      return next(new AppError(429, 'RATE_LIMITED', 'Too many requests, please try again in a minute'));
    }
    recent.push(now);
    hits.set(key, recent);
    next();
  };
};