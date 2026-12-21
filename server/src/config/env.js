import 'dotenv/config';

const required = (key) => {
  const value = process.env[key];
  if (!value) throw new Error(`Missing required env variable: ${key}`);
  return value;
};

const text = (key, fallback = '') => (process.env[key] ?? fallback).trim();

export const env = {
  port: Number(process.env.PORT ?? 4000),
  isProd: process.env.NODE_ENV === 'production',
  clientOrigin: process.env.CLIENT_ORIGIN ?? 'http://localhost:5173',
  jwtSecret: required('JWT_SECRET'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  refreshExpiresIn: process.env.REFRESH_EXPIRES_IN ?? '30d',
  passwordPepper: text('PASSWORD_PEPPER', ''),
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS ?? (process.env.NODE_ENV === 'test' ? 6 : 12)),
  requireVerifiedEmail: process.env.NODE_ENV === 'test' ? false : process.env.REQUIRE_VERIFIED_EMAIL === 'true',
  oauth: {
    googleClientId: text('GOOGLE_CLIENT_ID', ''),
    googleClientSecret: text('GOOGLE_CLIENT_SECRET', ''),
  },
  smtp: {
    host: text('SMTP_HOST', 'smtp.gmail.com') || 'smtp.gmail.com',
    port: Number(text('SMTP_PORT', '587')) || 587,
    secure: text('SMTP_SECURE', 'false').toLowerCase() === 'true',
    user: text('SMTP_USER', ''),
    pass: text('SMTP_PASS', ''),
    from: text('EMAIL_FROM', ''),
  },
  brevo: {
    apiKey: text('BREVO_API_KEY', ''),
    from: text('BREVO_FROM', ''),
    fromName: text('BREVO_FROM_NAME', 'Reddit Clone') || 'Reddit Clone',
  },
  vapid: {
    publicKey: text('VAPID_PUBLIC_KEY', ''),
    privateKey: text('VAPID_PRIVATE_KEY', ''),
    subject: text('VAPID_SUBJECT', 'mailto:admin@reddit-clone.local') || 'mailto:admin@reddit-clone.local',
  },
  // MongoDB is the only database. The URI comes from Atlas ("Connect" -> "Drivers").
  mongoUri: required('MONGODB_URI'),
  mongoDbName: text('MONGODB_DB_NAME', 'reddit_clone') || 'reddit_clone',
  authRateLimitMax: Number(process.env.AUTH_RATE_LIMIT_MAX ?? 20), // register/login attempts per minute per IP
  ai: {
    // Lower-cased and trimmed, so "Gemini " in .env still works.
    provider: text('AI_PROVIDER', 'mock').toLowerCase() || 'mock',
    apiKey: text('AI_API_KEY'),
    model: text('AI_MODEL'),
  },
};