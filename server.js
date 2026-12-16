import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.set('trust proxy', 1);
app.use(express.json({ limit: '32kb' }));

// Load public Firebase web config for server-side Firebase ID token verification
let firebaseConfig = null;
try {
  const cfgPath = path.join(__dirname, 'firebase-applet-config.json');
  firebaseConfig = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
} catch (err) {
  console.warn('[server] firebase-applet-config.json not found:', err.message);
}

// Persistent waitlist store (confined inside ./data, blocked from static serving)
const DATA_DIR = path.join(__dirname, 'data');
const WAITLIST_FILE = path.join(DATA_DIR, 'waitlist.json');

function loadWaitlistStore() {
  try {
    if (!fs.existsSync(WAITLIST_FILE)) {
      return { entries: [] };
    }
    const raw = fs.readFileSync(WAITLIST_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.entries)) {
      return parsed;
    }
  } catch (err) {
    console.warn('[waitlist] Failed to read waitlist store, starting fresh:', err.message);
  }
  return { entries: [] };
}

function saveWaitlistStore(store) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpPath = `${WAITLIST_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpPath, WAITLIST_FILE);
}

const waitlistStore = loadWaitlistStore();

// Simple in-memory rate limiter for email-sending endpoint (max 6 requests/min per IP)
const rateLimits = new Map();
function isRateLimited(key) {
  const now = Date.now();
  const windowMs = 60 * 1000;
  const maxRequests = 6;
  const timestamps = (rateLimits.get(key) || []).filter((t) => now - t < windowMs);
  if (timestamps.length >= maxRequests) {
    rateLimits.set(key, timestamps);
    return true;
  }
  timestamps.push(now);
  rateLimits.set(key, timestamps);
  return false;
}

// Helper utilities for safe email formatting
function stripHeaderNewlines(value) {
  return String(value || '').replace(/[\r\n]+/g, ' ').trim();
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toBase64Url(input) {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function extractBearerToken(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token || token.length > 4096) return null;
  return token;
}

async function verifyGoogleAccessToken(accessToken) {
  const response = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    return null;
  }
  const profile = await response.json();
  if (!profile || typeof profile.email !== 'string' || !profile.email.includes('@')) {
    return null;
  }
  return {
    sub: String(profile.sub || ''),
    email: profile.email.toLowerCase(),
    name: typeof profile.name === 'string' ? profile.name : profile.email.split('@')[0],
    picture: typeof profile.picture === 'string' ? profile.picture : '',
  };
}

async function verifyFirebaseIdToken(idToken) {
  if (!firebaseConfig?.apiKey || !idToken) return null;
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  if (!response.ok) {
    return null;
  }
  const data = await response.json();
  const account = Array.isArray(data.users) ? data.users[0] : null;
  if (!account || !account.email) return null;
  return {
    uid: String(account.localId || ''),
    email: String(account.email).toLowerCase(),
    name: typeof account.displayName === 'string' ? account.displayName : account.email.split('@')[0],
    picture: typeof account.photoUrl === 'string' ? account.photoUrl : '',
  };
}

function buildWelcomeMimeMessage({ toEmail, displayName, position }) {
  const safeEmail = stripHeaderNewlines(toEmail);
  const rawFirstName = (stripHeaderNewlines(displayName).split(/\s+/)[0] || 'there').slice(0, 60);
  const safeFirstName = escapeHtml(rawFirstName);
  const safeEmailHtml = escapeHtml(safeEmail);
  const safePosition = Number(position) || 1;
  const boundary = `dumboman_${crypto.randomBytes(12).toString('hex')}`;

  const subjectText = 'Welcome to DumboMan — You are officially on the Waitlist!';
  const encodedSubject = `=?UTF-8?B?${Buffer.from(subjectText, 'utf8').toString('base64')}?=`;

  const plainBody = [
    `Hi ${rawFirstName},`,
    '',
    'Welcome to DumboMan!',
    '',
    `Your spot on the DumboMan Waitlist is officially confirmed (Member #${safePosition}).`,
    '',
    'DumboMan is built around one simple idea: five minutes a day to gain real knowledge. Soon you will be able to jump into rapid-fire quizzes, track your accuracy growth, unlock streaks, and climb the global leaderboard with players around the world.',
    '',
    'What happens next?',
    '- You have priority early access as soon as our launch doors open.',
    '- We will notify you first with your private invite link and early-member perks.',
    '- Keep an eye on your inbox for sneak peeks and community challenges.',
    '',
    'Thanks for joining us early — we cannot wait to welcome you inside!',
    '',
    'Warm regards,',
    'DumboMan Company',
    'Five Minutes to Gain Knowledge',
  ].join('\r\n');

  const htmlBody = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Welcome to DumboMan</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f6fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0b0b0d;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f4f6fb;padding:36px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background-color:#ffffff;border-radius:20px;overflow:hidden;border:1px solid #e6e8f0;box-shadow:0 12px 32px rgba(11,11,13,0.06);">
          <tr>
            <td style="background:linear-gradient(135deg,#0b0b0d 0%,#171b2b 100%);padding:36px 36px 32px;">
              <div style="display:inline-block;background-color:#0a6cff;color:#ffffff;font-size:11px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;padding:6px 12px;border-radius:999px;margin-bottom:16px;">
                Waitlist Confirmed &bull; #${safePosition}
              </div>
              <h1 style="margin:0;color:#ffffff;font-size:28px;line-height:1.2;letter-spacing:-0.5px;font-weight:700;">
                Welcome to DumboMan
              </h1>
              <p style="margin:10px 0 0;color:#b8c0d4;font-size:15px;line-height:1.5;">
                Five Minutes to Gain Knowledge &mdash; DumboMan Company
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:36px;">
              <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:#11131a;">
                Hi <strong>${safeFirstName}</strong>,
              </p>
              <p style="margin:0 0 18px;font-size:16px;line-height:1.65;color:#343846;">
                Welcome to the <strong>DumboMan Company</strong> community! We are thrilled to confirm that <strong>${safeEmailHtml}</strong> is officially on our early-access waitlist.
              </p>
              <p style="margin:0 0 24px;font-size:16px;line-height:1.65;color:#343846;">
                DumboMan turns a few spare minutes into knowledge that stays with you&mdash;answer quick quizzes, sharpen your skills, track your accuracy growth, and climb the global leaderboard.
              </p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f6f8fd;border:1px solid #e4e9f5;border-radius:14px;margin-bottom:26px;">
                <tr>
                  <td style="padding:20px 22px;">
                    <div style="font-size:12px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:#0a6cff;margin-bottom:10px;">
                      What You Unlock as a Waitlist Member
                    </div>
                    <p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:#272a36;">&bull; <strong>Priority Early Access</strong> before the public launch</p>
                    <p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:#272a36;">&bull; <strong>Global Leaderboard &amp; Streaks</strong> from day one</p>
                    <p style="margin:0;font-size:14px;line-height:1.6;color:#272a36;">&bull; <strong>Exclusive Launch Updates</strong> directly from DumboMan Company</p>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 8px;font-size:15px;line-height:1.6;color:#343846;">
                Thank you for being part of our journey from the very beginning. We will reach out as soon as your invite is ready!
              </p>
              <p style="margin:24px 0 0;font-size:15px;line-height:1.6;color:#11131a;">
                See you on the leaderboard,<br>
                <strong>DumboMan Company</strong>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 36px;background-color:#fafbfe;border-top:1px solid #eef0f6;font-size:12px;color:#8b8d96;text-align:center;">
              &copy; 2026 DumboMan Company &bull; Sent to ${safeEmailHtml} because you joined the DumboMan Waitlist.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const lines = [
    `From: "DumboMan Company" <${safeEmail}>`,
    `To: ${safeEmail}`,
    `Subject: ${encodedSubject}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    plainBody,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    htmlBody,
    '',
    `--${boundary}--`,
  ];

  return toBase64Url(lines.join('\r\n'));
}

async function sendGmailWelcome({ accessToken, toEmail, displayName, position }) {
  const raw = buildWelcomeMimeMessage({ toEmail, displayName, position });
  const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw }),
  });

  if (!response.ok) {
    let errDetail = 'Failed to send email via Gmail.';
    try {
      const errJson = await response.json();
      if (errJson?.error?.message) {
        errDetail = errJson.error.message;
      }
    } catch {
      // ignore parse failure
    }
    const err = new Error(errDetail);
    err.statusCode = response.status;
    throw err;
  }

  return response.json();
}

// ================= API ROUTES =================

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/waitlist/count', (_req, res) => {
  res.json({ count: waitlistStore.entries.length });
});

app.get('/api/waitlist/status', async (req, res) => {
  const token = extractBearerToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  try {
    // Support Firebase ID token (works across page reloads) or Google OAuth access token
    let user = await verifyFirebaseIdToken(token);
    if (!user) {
      user = await verifyGoogleAccessToken(token);
    }
    if (!user) {
      return res.status(401).json({ error: 'Invalid or expired session.' });
    }

    const existing = waitlistStore.entries.find((e) => e.email === user.email);
    if (!existing) {
      return res.json({ joined: false, count: waitlistStore.entries.length });
    }

    return res.json({
      joined: true,
      count: waitlistStore.entries.length,
      entry: {
        email: existing.email,
        position: existing.position,
        joinedAt: existing.joinedAt,
        emailSentAt: existing.emailSentAt,
      },
    });
  } catch (err) {
    console.error('[api/waitlist/status] Error:', err);
    return res.status(500).json({ error: 'Unable to check waitlist status.' });
  }
});

app.post('/api/waitlist/join', async (req, res) => {
  const clientKey = req.ip || 'unknown';
  if (isRateLimited(clientKey)) {
    return res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
  }

  const accessToken = extractBearerToken(req);
  if (!accessToken) {
    return res.status(401).json({
      error: 'Google authorization token is required to send your welcome email.',
      code: 'AUTH_REQUIRED',
    });
  }

  try {
    const googleUser = await verifyGoogleAccessToken(accessToken);
    if (!googleUser) {
      return res.status(401).json({
        error: 'Your Google session has expired. Please sign in again.',
        code: 'TOKEN_EXPIRED',
      });
    }

    const resendRequested = Boolean(req.body && req.body.resend === true);
    let existing = waitlistStore.entries.find((e) => e.email === googleUser.email);

    if (existing && !resendRequested) {
      return res.json({
        joined: true,
        alreadyJoined: true,
        emailSent: false,
        count: waitlistStore.entries.length,
        entry: {
          email: existing.email,
          position: existing.position,
          joinedAt: existing.joinedAt,
          emailSentAt: existing.emailSentAt,
        },
      });
    }

    const position = existing ? existing.position : waitlistStore.entries.length + 1;

    // Send real welcome email via Gmail API
    let gmailResult;
    try {
      gmailResult = await sendGmailWelcome({
        accessToken,
        toEmail: googleUser.email,
        displayName: googleUser.name,
        position,
      });
    } catch (gmailErr) {
      const status = gmailErr.statusCode;
      if (status === 401 || status === 403) {
        return res.status(status).json({
          error: 'Gmail send permission was not granted or expired. Please sign in again and allow Gmail access.',
          code: 'GMAIL_PERMISSION_REQUIRED',
        });
      }
      console.error('[api/waitlist/join] Gmail API error:', gmailErr.message);
      return res.status(502).json({
        error: 'Could not send welcome email via Gmail right now. Please try again.',
        code: 'GMAIL_SEND_FAILED',
      });
    }

    const nowIso = new Date().toISOString();
    if (!existing) {
      existing = {
        id: crypto.randomUUID(),
        email: googleUser.email,
        name: googleUser.name.slice(0, 120),
        googleSub: googleUser.sub,
        position,
        joinedAt: nowIso,
        emailSentAt: nowIso,
        gmailMessageId: gmailResult?.id || null,
      };
      waitlistStore.entries.push(existing);
    } else {
      existing.emailSentAt = nowIso;
      existing.gmailMessageId = gmailResult?.id || existing.gmailMessageId;
    }

    saveWaitlistStore(waitlistStore);

    return res.json({
      joined: true,
      alreadyJoined: false,
      emailSent: true,
      count: waitlistStore.entries.length,
      entry: {
        email: existing.email,
        position: existing.position,
        joinedAt: existing.joinedAt,
        emailSentAt: existing.emailSentAt,
      },
    });
  } catch (err) {
    console.error('[api/waitlist/join] Unexpected error:', err);
    return res.status(500).json({ error: 'Something went wrong while joining the waitlist.' });
  }
});

// ================= STATIC FILE SERVER =================

const BLOCKED_FILES = new Set([
  '/server.js',
  '/package.json',
  '/package-lock.json',
  '/metadata.json',
  '/bun.lock',
]);

app.use((req, res, next) => {
  let reqPath;
  try {
    reqPath = path.posix.normalize(decodeURIComponent(req.path));
  } catch {
    return res.status(400).send('Bad request');
  }

  const lower = reqPath.toLowerCase();
  if (
    BLOCKED_FILES.has(lower) ||
    lower === '/node_modules' ||
    lower.startsWith('/node_modules/') ||
    lower === '/data' ||
    lower.startsWith('/data/') ||
    lower.split('/').some((seg) => seg.startsWith('.'))
  ) {
    return res.status(404).send('Not found');
  }
  next();
});

app.use(express.static(__dirname, { index: 'index.html' }));

app.listen(PORT, HOST, () => {
  console.log(`Server running at http://${HOST}:${PORT}`);
});
