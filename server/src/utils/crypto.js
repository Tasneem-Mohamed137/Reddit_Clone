import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';

const preparePassword = (password) =>
  env.passwordPepper
    ? crypto.createHmac('sha256', env.passwordPepper).update(password).digest('hex')
    : password;

/**
 * Generates an explicit cryptographic salt and hashes the password with bcrypt
 * (optionally pre-hashed with a server-side HMAC pepper).
 */
export const hashPassword = async (password) => {
  const salt = await bcrypt.genSalt(env.bcryptRounds);
  const passwordHash = await bcrypt.hash(preparePassword(password), salt);
  return { passwordHash, passwordSalt: salt };
};

export const verifyPassword = async (password, passwordHash) => {
  if (!passwordHash) return false;
  if (await bcrypt.compare(preparePassword(password), passwordHash)) return true;
  if (env.passwordPepper) return bcrypt.compare(password, passwordHash);
  return false;
};

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('hex');

export const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
