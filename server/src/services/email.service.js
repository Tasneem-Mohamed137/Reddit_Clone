import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

// Stores outbox emails in non-production for debugging and automated tests.
const outbox = [];

let customTransport = null;
let cachedTransport = null;

const escapeHtml = (str = '') =>
  String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const buildHtml = ({ subject, text, url }) => {
  const safeSubject = escapeHtml(subject);
  const safeText = escapeHtml(text);
  const safeUrl = url ? escapeHtml(url) : '';
  return `<!doctype html>
<html>
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; background:#f6f7f8; padding:24px; color:#1c1c1c;">
    <div style="max-width:520px; margin:0 auto; background:#ffffff; border-radius:12px; padding:24px; border:1px solid #e5e7eb;">
      <h2 style="margin:0 0 12px; font-size:20px; color:#ff4500;">Reddit Clone</h2>
      <h3 style="margin:0 0 12px; font-size:16px;">${safeSubject}</h3>
      <p style="margin:0 0 20px; font-size:14px; line-height:1.5; color:#374151;">${safeText}</p>
      ${
        safeUrl
          ? `<p style="margin:0 0 20px;">
              <a href="${safeUrl}" style="display:inline-block; background:#ff4500; color:#ffffff; text-decoration:none; font-weight:600; font-size:14px; padding:10px 20px; border-radius:999px;">Continue</a>
            </p>
            <p style="margin:0; font-size:12px; color:#6b7280; word-break:break-all;">If the button doesn't work, copy and paste this link:<br/>${safeUrl}</p>`
          : ''
      }
    </div>
  </body>
</html>`;
};

const getTransport = () => {
  if (customTransport) return customTransport;
  if (process.env.NODE_ENV === 'test') return null;
  if (!env.smtp.user || !env.smtp.pass) return null;
  if (!cachedTransport) {
    cachedTransport = nodemailer.createTransport({
      host: env.smtp.host,
      port: env.smtp.port,
      secure: env.smtp.secure,
      auth: {
        user: env.smtp.user,
        pass: env.smtp.pass,
      },
    });
  }
  return cachedTransport;
};

export const emailService = {
  setTransport(transport) {
    customTransport = transport;
  },

  async verifyConnection() {
    const transport = getTransport();
    if (!transport) {
      if (process.env.NODE_ENV !== 'test') {
        console.log('[email] SMTP not configured (using console/outbox fallback)');
      }
      return false;
    }
    try {
      await transport.verify();
      console.log('SMTP ready');
      return true;
    } catch (err) {
      console.error('[email] SMTP verify failed:', err.message);
      return false;
    }
  },

  async send({ to, subject, text, url }) {
    const entry = { to, subject, text, url, sentAt: new Date().toISOString() };
    if (!env.isProd) {
      outbox.push(entry);
      if (outbox.length > 50) outbox.shift();
    }

    const transport = getTransport();
    if (!transport) {
      if (process.env.NODE_ENV !== 'test') {
        console.log(`[email] To: ${to} | ${subject} | ${url ?? text}`);
      }
      return entry;
    }

    try {
      const from = env.smtp.from || `Reddit Clone <${env.smtp.user}>`;
      await transport.sendMail({
        from,
        to,
        subject,
        text: url ? `${text}\n\n${url}` : text,
        html: buildHtml({ subject, text, url }),
      });
    } catch (err) {
      // Never throw so registration/forgot-password never fail due to email delivery, and never log secrets/tokens.
      console.error(`[email] Failed to send "${subject}" to ${to}:`, err.message);
    }

    return entry;
  },

  getOutbox(to = null) {
    return to ? outbox.filter((e) => e.to.toLowerCase() === to.toLowerCase()) : [...outbox];
  },
};
