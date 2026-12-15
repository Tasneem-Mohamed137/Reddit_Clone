import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export const COOKIE_NAME = 'access_token';
export const REFRESH_COOKIE_NAME = 'refresh_token';

const JWT_ISSUER = 'reddit-clone-api';
const JWT_AUDIENCE = 'reddit-clone-client';
const JWT_SIGN_OPTS = { algorithm: 'HS256', issuer: JWT_ISSUER, audience: JWT_AUDIENCE };
const JWT_VERIFY_OPTS = { algorithms: ['HS256'], issuer: JWT_ISSUER, audience: JWT_AUDIENCE };

export const signAccessToken = (userId, tokenVersion = 0) =>
  jwt.sign({ sub: userId, v: tokenVersion }, env.jwtSecret, { ...JWT_SIGN_OPTS, expiresIn: env.jwtExpiresIn });

export const verifyAccessToken = (token) => jwt.verify(token, env.jwtSecret, JWT_VERIFY_OPTS);

export const signRefreshToken = (userId, sessionId, tokenVersion = 0) =>
  jwt.sign(
    { sub: userId, sid: sessionId, v: tokenVersion, typ: 'refresh', jti: crypto.randomBytes(16).toString('hex') },
    env.jwtSecret,
    { ...JWT_SIGN_OPTS, expiresIn: env.refreshExpiresIn },
  );

export const verifyRefreshToken = (token) => {
  const payload = jwt.verify(token, env.jwtSecret, JWT_VERIFY_OPTS);
  if (payload.typ !== 'refresh') throw new Error('Invalid token type');
  return payload;
};

export const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: env.isProd,
  maxAge: 7 * 24 * 60 * 60 * 1000,
  path: '/',
};

export const refreshCookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: env.isProd,
  maxAge: 30 * 24 * 60 * 60 * 1000,
  path: '/api/v1/auth',
};
