// Authentication helpers — password hashing, sessions, request guards.
// Uses only Node's built-in crypto so no native module is required.
import crypto from 'node:crypto';

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
export const SESSION_COOKIE = 'lf_session';
export const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
export const REMEMBER_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const RESET_TTL_MS = 60 * 60 * 1000; // 1 hour

/* ------------------------------------------------------------- passwords */

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(password, salt, SCRYPT.keylen, {
    N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p,
  });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export function verifyPassword(password, stored) {
  try {
    const [scheme, n, r, p, saltB64, keyB64] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const expected = Buffer.from(keyB64, 'base64');
    const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, {
      N: Number(n), r: Number(r), p: Number(p),
    });
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------- sessions */

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

export function createSession(db, user, req, ttlMs = SESSION_TTL_MS) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + ttlMs);
  db.prepare(`
    INSERT INTO sessions (id, user_id, user_agent, ip, expires_at)
    VALUES (?, ?, ?, ?, datetime(?))
  `).run(
    sha256(token),
    user.id,
    String(req.get('user-agent') ?? '').slice(0, 300),
    String(req.ip ?? '').slice(0, 60),
    expiresAt.toISOString(),
  );
  db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(user.id);
  return { token, expiresAt };
}

export function findSession(db, token) {
  if (!token || token.length < 20) return null;
  return db.prepare(`
    SELECT s.id AS session_id, s.expires_at,
           u.id, u.username, u.full_name, u.email, u.role, u.status,
           u.last_login_at, u.created_at, u.updated_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.expires_at > datetime('now') AND u.status = 'active'
  `).get(sha256(token)) ?? null;
}

export function destroySession(db, token) {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE id = ?').run(sha256(token));
}

export function destroyAllSessions(db, userId, exceptToken) {
  if (exceptToken) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?')
      .run(userId, sha256(exceptToken));
  } else {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }
}

export function purgeExpired(db) {
  db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')").run();
  db.prepare("DELETE FROM password_resets WHERE expires_at <= datetime('now')").run();
}

/* ---------------------------------------------------------- reset tokens */

export function createResetToken(db, userId) {
  const token = crypto.randomBytes(24).toString('base64url');
  const expiresAt = new Date(Date.now() + RESET_TTL_MS);
  db.prepare("UPDATE password_resets SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL")
    .run(userId);
  db.prepare(`
    INSERT INTO password_resets (id, user_id, expires_at) VALUES (?, ?, datetime(?))
  `).run(sha256(token), userId, expiresAt.toISOString());
  return { token, expiresAt };
}

export function consumeResetToken(db, token) {
  const row = db.prepare(`
    SELECT id, user_id FROM password_resets
     WHERE id = ? AND used_at IS NULL AND expires_at > datetime('now')
  `).get(sha256(token));
  if (!row) return null;
  db.prepare("UPDATE password_resets SET used_at = datetime('now') WHERE id = ?").run(row.id);
  return row;
}

/* ------------------------------------------------------------- middleware */

export function parseCookies(req) {
  const header = req.headers.cookie;
  if (!header) return {};
  return header.split(';').reduce((acc, part) => {
    const index = part.indexOf('=');
    if (index > 0) {
      acc[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
    }
    return acc;
  }, {});
}

export function makeGuards(db) {
  const requireAuth = (req, res, next) => {
    const token = parseCookies(req)[SESSION_COOKIE];
    const user = findSession(db, token);
    if (!user) {
      return res.status(401).json({ error: 'You must be signed in.' });
    }
    req.user = user;
    req.sessionToken = token;
    next();
  };

  const requireAdmin = (req, res, next) => {
    if (req.user?.role !== 'admin') {
      return res.status(403).json({ error: 'Administrator access is required.' });
    }
    next();
  };

  return { requireAuth, requireAdmin };
}
