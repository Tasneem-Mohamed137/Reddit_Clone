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

const EMAIL_TIMEOUT_MS = 10_000;

const getTransport = () => {
  if (customTransport) return customTransport;
  if (process.env.NODE_ENV === 'test') return null;
  if (!env.smtp.user || !env.smtp.pass) return null;
  if (!cachedTransport) {
    cachedTransport = nodemailer.createTransport({
      host: env.smtp.host,
      port: env.smtp.port,
      secure: env.smtp.secure,
      connectionTimeout: 8_000,
      greetingTimeout: 8_000,
      socketTimeout: 12_000,
      auth: {
        user: env.smtp.user,
        pass: env.smtp.pass,
      },
    });
  }
  return cachedTransport;
};

const sendViaBrevo = async ({ to, subject, text, html }) => {
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': env.brevo.apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      sender: {
        email: env.brevo.from,
        name: env.brevo.fromName,
      },
      to: [{ email: to }],
      subject,
      textContent: text,
      htmlContent: html,
    }),
    signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Brevo API ${res.status}: ${body.slice(0, 200)}`);
  }
  return res.json().catch(() => ({}));
};

export const emailService = {
  setTransport(transport) {
    customTransport = transport;
  },

  async verifyConnection() {
    if (customTransport) {
      try {
        await customTransport.verify();
        console.log('SMTP ready');
        return true;
      } catch (err) {
        console.error('[email] SMTP verify failed:', err.message);
        return false;
      }
    }
    if (process.env.NODE_ENV !== 'test' && env.brevo.apiKey && env.brevo.from) {
      console.log(`[email] Brevo API configured (from: ${env.brevo.fromName} <${env.brevo.from}>)`);
      return true;
    }
    const transport = getTransport();
    if (!transport) {
      if (process.env.NODE_ENV !== 'test') {
        console.log('[email] No email provider configured (using console/outbox fallback)');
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

    const plainText = url ? `${text}\n\n${url}` : text;
    const html = buildHtml({ subject, text, url });

    // 1. Prefer Brevo HTTP API when configured (works over HTTPS; free tier delivers to any recipient).
    if (!customTransport && process.env.NODE_ENV !== 'test' && env.brevo.apiKey && env.brevo.from) {
      try {
        await sendViaBrevo({ to, subject, text: plainText, html });
        return { ...entry, delivered: true, provider: 'brevo' };
      } catch (err) {
        console.error(`[email] Brevo failed for "${subject}" to ${to}:`, err.message);
        return { ...entry, delivered: false, provider: 'brevo', error: err.message };
      }
    }

    // 2. Fall back to SMTP transport (with strict timeouts so requests never hang forever).
    const transport = getTransport();
    if (!transport) {
      if (process.env.NODE_ENV !== 'test') {
        console.log(`[email] To: ${to} | ${subject} | ${url ?? text}`);
      }
      return { ...entry, delivered: true, provider: 'console' };
    }

    try {
      const from = env.smtp.from || `Reddit Clone <${env.smtp.user}>`;
      await transport.sendMail({
        from,
        to,
        subject,
        text: plainText,
        html,
      });
      return { ...entry, delivered: true, provider: 'smtp' };
    } catch (err) {
      // Never throw so registration/forgot-password never fail due to email delivery, and never log secrets/tokens.
      console.error(`[email] Failed to send "${subject}" to ${to}:`, err.message);
      return { ...entry, delivered: false, provider: 'smtp', error: err.message };
    }
  },

  getOutbox(to = null) {
    return to ? outbox.filter((e) => e.to.toLowerCase() === to.toLowerCase()) : [...outbox];
  },
};
