// Tier 2 — Application / middle tier.
// Express REST API. Strict boundary between the browser and SQLite: validates
// every payload, parameterized SQL only, standard HTTP status codes, and
// cookie-based sessions for authentication.
import express from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import { openDatabase, getDriverName } from './db.js';
import {
  hashPassword, verifyPassword, createSession, findSession, destroySession,
  destroyAllSessions, purgeExpired, createResetToken, consumeResetToken,
  parseCookies, makeGuards, SESSION_COOKIE, SESSION_TTL_MS, REMEMBER_TTL_MS,
} from './auth.js';

const PORT = Number(process.env.PORT || 3001);
const WEB_ORIGIN = process.env.WEB_ORIGIN || 'http://localhost:3000';
const db = openDatabase();

const STATUSES = ['New', 'Contacted', 'Qualified', 'Lost'];
const ROLES = ['admin', 'agent'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_RE = /^[a-zA-Z0-9._-]{3,30}$/;

const app = express();
app.use(cors({ origin: WEB_ORIGIN, credentials: true }));
app.use(express.json({ limit: '32kb' }));
app.disable('x-powered-by');

const { requireAuth, requireAdmin } = makeGuards(db);
purgeExpired(db);

/* ------------------------------------------------------------------ helpers */

const asText = (value, max) => {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text ? text.slice(0, max) : null;
};

const publicUser = (u) => ({
  id: u.id, username: u.username, full_name: u.full_name, email: u.email,
  role: u.role, status: u.status, last_login_at: u.last_login_at ?? null,
  created_at: u.created_at, updated_at: u.updated_at,
});

const setSessionCookie = (res, token, maxAge = SESSION_TTL_MS) =>
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true, sameSite: 'lax', path: '/', maxAge,
  });

const clearSessionCookie = (res) =>
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', path: '/' });

function validatePassword(password) {
  if (!password) return 'Password is required.';
  if (String(password).length < 8) return 'Password must be at least 8 characters.';
  if (String(password).length > 200) return 'Password is too long.';
  return null;
}

function parseLead(body = {}) {
  const errors = [];
  const lead = {
    full_name: asText(body.full_name, 120),
    email: asText(body.email, 200)?.toLowerCase() ?? null,
    phone: asText(body.phone, 40),
    company: asText(body.company, 120),
    source: asText(body.source, 80) ?? 'Website',
    status: asText(body.status, 20) ?? 'New',
    notes: asText(body.notes, 2000),
  };
  if (!lead.full_name) errors.push('Full name is required.');
  else if (lead.full_name.length < 2) errors.push('Full name must be at least 2 characters.');
  if (!lead.email) errors.push('Work email is required.');
  else if (!EMAIL_RE.test(lead.email)) errors.push('Work email is not a valid email address.');
  if (!STATUSES.includes(lead.status)) errors.push(`Status must be one of: ${STATUSES.join(', ')}.`);
  return { lead, errors };
}

function parseUser(body = {}, { partial = false } = {}) {
  const errors = [];
  const user = {
    username: asText(body.username, 30)?.toLowerCase() ?? null,
    full_name: asText(body.full_name, 120),
    email: asText(body.email, 200)?.toLowerCase() ?? null,
    role: asText(body.role, 20) ?? 'agent',
    status: asText(body.status, 20) ?? 'active',
  };
  const password = body.password ? String(body.password) : null;

  if (!partial || user.username !== null) {
    if (!user.username) errors.push('Username is required.');
    else if (!USERNAME_RE.test(user.username)) {
      errors.push('Username must be 3–30 characters: letters, numbers, dot, dash or underscore.');
    }
  }
  if (!partial || user.full_name !== null) {
    if (!user.full_name || user.full_name.length < 2) errors.push('Full name is required.');
  }
  if (!partial || user.email !== null) {
    if (!user.email) errors.push('Email is required.');
    else if (!EMAIL_RE.test(user.email)) errors.push('Email address is not valid.');
  }
  if (!ROLES.includes(user.role)) errors.push(`Role must be one of: ${ROLES.join(', ')}.`);
  if (!['active', 'suspended'].includes(user.status)) errors.push('Status must be active or suspended.');
  if (!partial || password !== null) {
    const passwordError = validatePassword(password);
    if (passwordError) errors.push(passwordError);
  }
  return { user, password, errors };
}

/* ------------------------------------------------------------------- health */

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', tier: 'middle', database: getDriverName(), time: new Date().toISOString() });
});

/* --------------------------------------------------------------------- auth */

// Simple in-memory throttle for failed sign-ins.
const attempts = new Map();
const MAX_ATTEMPTS = 10;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

function throttleKey(req, identifier) {
  return `${(identifier || '').toLowerCase()}|${req.ip}`;
}
function isThrottled(key) {
  const entry = attempts.get(key);
  if (!entry) return false;
  if (Date.now() - entry.first > ATTEMPT_WINDOW_MS) {
    attempts.delete(key);
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}
function noteFailure(key) {
  const entry = attempts.get(key);
  if (!entry || Date.now() - entry.first > ATTEMPT_WINDOW_MS) {
    attempts.set(key, { count: 1, first: Date.now() });
  } else {
    entry.count += 1;
  }
}

app.post('/api/auth/login', (req, res) => {
  const identifier = asText(req.body?.identifier, 200);
  const password = req.body?.password ? String(req.body.password) : '';
  if (!identifier || !password) {
    return res.status(400).json({ error: 'Enter your username or email and password.' });
  }

  const key = throttleKey(req, identifier);
  if (isThrottled(key)) {
    return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  }

  const user = db.prepare(`
    SELECT * FROM users WHERE email = ? OR username = ?
  `).get(identifier.toLowerCase(), identifier.toLowerCase());

  if (!user || !verifyPassword(password, user.password_hash)) {
    noteFailure(key);
    return res.status(401).json({ error: 'Incorrect username/email or password.' });
  }
  if (user.status !== 'active') {
    return res.status(403).json({ error: 'This account has been suspended.' });
  }

  attempts.delete(key);
  const remember = req.body?.remember === true || req.body?.remember === 'true';
  const ttl = remember ? REMEMBER_TTL_MS : SESSION_TTL_MS;
  const { token } = createSession(db, user, req, ttl);
  setSessionCookie(res, token, ttl);
  res.json({ user: publicUser(user) });
});

app.post('/api/auth/logout', (req, res) => {
  const token = parseCookies(req)[SESSION_COOKIE];
  destroySession(db, token);
  clearSessionCookie(res);
  res.status(204).end();
});

app.get('/api/auth/me', (req, res) => {
  const user = findSession(db, parseCookies(req)[SESSION_COOKIE]);
  if (!user) return res.status(401).json({ error: 'Not signed in.' });
  res.json({ user: publicUser(user) });
});

app.post('/api/auth/change-password', requireAuth, (req, res) => {
  const current = String(req.body?.current_password ?? '');
  const next = String(req.body?.new_password ?? '');
  const error = validatePassword(next);
  if (!current) return res.status(400).json({ error: 'Current password is required.' });
  if (error) return res.status(400).json({ error });

  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
  if (!verifyPassword(current, row.password_hash)) {
    return res.status(400).json({ error: 'Your current password is incorrect.' });
  }
  if (current === next) {
    return res.status(400).json({ error: 'Choose a password different from your current one.' });
  }

  db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?")
    .run(hashPassword(next), req.user.id);
  // Keep this session, sign out every other device.
  destroyAllSessions(db, req.user.id, req.sessionToken);
  res.json({ ok: true, message: 'Password updated. Other sessions have been signed out.' });
});

app.post('/api/auth/forgot-password', (req, res) => {
  const identifier = asText(req.body?.identifier, 200);
  const generic = {
    ok: true,
    message: 'If an account matches those details, a reset link has been created.',
  };
  if (!identifier) {
    return res.status(400).json({ error: 'Enter your username or email.' });
  }

  const user = db.prepare('SELECT id, email, full_name FROM users WHERE email = ? OR username = ?')
    .get(identifier.toLowerCase(), identifier.toLowerCase());
  if (!user) return res.json(generic);

  const { token, expiresAt } = createResetToken(db, user.id);
  res.json({
    ...generic,
    // Email delivery is not configured in this local build, so the link is
    // returned directly. Replace this with an email send in production.
    devReset: {
      url: `${WEB_ORIGIN}/reset-password?token=${encodeURIComponent(token)}`,
      token,
      expiresAt: expiresAt.toISOString(),
      email: user.email,
    },
  });
});

app.post('/api/auth/reset-password', (req, res) => {
  const token = asText(req.body?.token, 200);
  const password = String(req.body?.password ?? '');
  const error = validatePassword(password);
  if (!token) return res.status(400).json({ error: 'Reset token is missing.' });
  if (error) return res.status(400).json({ error });

  const row = consumeResetToken(db, token);
  if (!row) return res.status(400).json({ error: 'This reset link is invalid or has expired.' });

  db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?")
    .run(hashPassword(password), row.user_id);
  destroyAllSessions(db, row.user_id);
  res.json({ ok: true, message: 'Password reset. You can sign in with your new password.' });
});

app.post('/api/auth/validate-reset-token', (req, res) => {
  const token = asText(req.body?.token, 200);
  if (!token) return res.status(400).json({ valid: false });
  const row = db.prepare(`
    SELECT id FROM password_resets
     WHERE id = ? AND used_at IS NULL AND expires_at > datetime('now')
  `).get(sha256Hex(token));
  res.json({ valid: Boolean(row) });
});

app.get('/api/auth/sessions', requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT id, user_agent, ip, created_at, expires_at
      FROM sessions WHERE user_id = ? AND expires_at > datetime('now')
     ORDER BY datetime(created_at) DESC
  `).all(req.user.id);
  const current = req.user.session_id;
  res.json(rows.map((r) => ({
    ...r,
    user_agent: r.user_agent || 'Unknown device',
    current: r.id === current,
  })));
});

app.delete('/api/auth/sessions/:id', requireAuth, (req, res) => {
  const row = db.prepare('SELECT id FROM sessions WHERE id = ? AND user_id = ?')
    .get(String(req.params.id), req.user.id);
  if (!row) return res.status(404).json({ error: 'Session not found.' });
  db.prepare('DELETE FROM sessions WHERE id = ?').run(row.id);
  if (row.id === req.user.session_id) clearSessionCookie(res);
  res.status(204).end();
});

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/* -------------------------------------------------------------------- users */

app.get('/api/users', requireAuth, requireAdmin, (_req, res) => {
  const rows = db.prepare('SELECT * FROM users ORDER BY datetime(created_at) DESC').all();
  res.json(rows.map(publicUser));
});

app.post('/api/users', requireAuth, requireAdmin, (req, res) => {
  const { user, password, errors } = parseUser(req.body);
  if (errors.length) return res.status(400).json({ error: errors.join(' '), details: errors });

  try {
    const info = db.prepare(`
      INSERT INTO users (username, full_name, email, password_hash, role, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(user.username, user.full_name, user.email, hashPassword(password), user.role, user.status);
    res.status(201).json(publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid)));
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'That username or email is already in use.' });
    }
    throw err;
  }
});

app.put('/api/users/:id', requireAuth, requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.id));
  if (!existing) return res.status(404).json({ error: 'User not found.' });

  const { user, password, errors } = parseUser(req.body, { partial: true });
  if (errors.length) return res.status(400).json({ error: errors.join(' '), details: errors });

  // Never allow the last administrator to be demoted or suspended.
  if (existing.role === 'admin' && (user.role !== 'admin' || user.status !== 'active')) {
    const admins = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active'").get().n;
    if (admins <= 1) {
      return res.status(400).json({ error: 'You cannot demote or suspend the only active administrator.' });
    }
  }
  if (existing.id === req.user.id && user.status !== 'active') {
    return res.status(400).json({ error: 'You cannot suspend your own account.' });
  }

  try {
    db.prepare(`
      UPDATE users SET username = ?, full_name = ?, email = ?, role = ?, status = ?,
                       updated_at = datetime('now')
       WHERE id = ?
    `).run(
      user.username ?? existing.username,
      user.full_name ?? existing.full_name,
      user.email ?? existing.email,
      user.role, user.status, existing.id,
    );
    if (password) {
      db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?")
        .run(hashPassword(password), existing.id);
      destroyAllSessions(db, existing.id);
    }
    res.json(publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(existing.id)));
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'That username or email is already in use.' });
    }
    throw err;
  }
});

app.delete('/api/users/:id', requireAuth, requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.id));
  if (!existing) return res.status(404).json({ error: 'User not found.' });
  if (existing.id === req.user.id) {
    return res.status(400).json({ error: 'You cannot delete your own account.' });
  }
  if (existing.role === 'admin') {
    const admins = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n;
    if (admins <= 1) return res.status(400).json({ error: 'You cannot delete the only administrator.' });
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(existing.id);
  res.status(204).end();
});

/* -------------------------------------------------------------------- leads */

const selectById = db.prepare('SELECT * FROM leads WHERE id = ?');

function findLead(id) {
  const numeric = Number(id);
  if (!Number.isInteger(numeric) || numeric <= 0) return null;
  return selectById.get(numeric) ?? null;
}

app.get('/api/leads', requireAuth, (req, res) => {
  const search = String(req.query.search ?? '').trim();
  const status = String(req.query.status ?? '').trim();

  if (status && !STATUSES.includes(status)) {
    return res.status(400).json({ error: `Unknown status filter "${status}".` });
  }

  if (search) {
    const term = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const statement = db.prepare(`
      SELECT * FROM leads
      WHERE (full_name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\'
             OR company LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\'
             OR source LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\')
        ${status ? 'AND status = ?' : ''}
      ORDER BY datetime(created_at) DESC, id DESC
    `);
    return res.json(status
      ? statement.all(term, term, term, term, term, term, status)
      : statement.all(term, term, term, term, term, term));
  }

  if (status) {
    return res.json(db.prepare(
      'SELECT * FROM leads WHERE status = ? ORDER BY datetime(created_at) DESC, id DESC',
    ).all(status));
  }

  res.json(db.prepare('SELECT * FROM leads ORDER BY datetime(created_at) DESC, id DESC').all());
});

app.get('/api/leads/:id', requireAuth, (req, res) => {
  const lead = findLead(req.params.id);
  if (!lead) return res.status(404).json({ error: 'Lead not found.' });
  res.json(lead);
});

app.post('/api/leads', requireAuth, (req, res) => {
  const { lead, errors } = parseLead(req.body);
  if (errors.length) return res.status(400).json({ error: errors.join(' '), details: errors });
  try {
    const info = db.prepare(`
      INSERT INTO leads (full_name, email, phone, company, source, status, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(lead.full_name, lead.email, lead.phone, lead.company, lead.source, lead.status, lead.notes);
    res.status(201).json(selectById.get(info.lastInsertRowid));
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'A lead with this email already exists.' });
    }
    throw err;
  }
});

app.put('/api/leads/:id', requireAuth, (req, res) => {
  const existing = findLead(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Lead not found.' });
  const { lead, errors } = parseLead(req.body);
  if (errors.length) return res.status(400).json({ error: errors.join(' '), details: errors });
  try {
    db.prepare(`
      UPDATE leads SET full_name = ?, email = ?, phone = ?, company = ?, source = ?,
                       status = ?, notes = ?, updated_at = datetime('now')
       WHERE id = ?
    `).run(lead.full_name, lead.email, lead.phone, lead.company, lead.source, lead.status, lead.notes, existing.id);
    res.json(selectById.get(existing.id));
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'Another lead already uses this email address.' });
    }
    throw err;
  }
});

app.delete('/api/leads/:id', requireAuth, (req, res) => {
  const existing = findLead(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Lead not found.' });
  db.prepare('DELETE FROM leads WHERE id = ?').run(existing.id);
  res.status(204).end();
});

/* -------------------------------------------------------------------- stats */

app.get('/api/stats', requireAuth, (_req, res) => {
  const totals = db.prepare(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN status = 'New' THEN 1 ELSE 0 END) AS new,
      SUM(CASE WHEN status = 'Contacted' THEN 1 ELSE 0 END) AS contacted,
      SUM(CASE WHEN status = 'Qualified' THEN 1 ELSE 0 END) AS qualified,
      SUM(CASE WHEN status = 'Lost' THEN 1 ELSE 0 END) AS lost,
      SUM(CASE WHEN datetime(created_at) >= datetime('now', '-7 days') THEN 1 ELSE 0 END) AS last_7_days
    FROM leads
  `).get();

  const total = Number(totals.total || 0);
  const qualified = Number(totals.qualified || 0);
  res.json({
    total,
    new: Number(totals.new || 0),
    contacted: Number(totals.contacted || 0),
    qualified,
    lost: Number(totals.lost || 0),
    last_7_days: Number(totals.last_7_days || 0),
    conversion: total ? Math.round((qualified / total) * 100) : 0,
    users: db.prepare('SELECT COUNT(*) AS n FROM users').get().n,
  });
});

/* ------------------------------------------------------------ error handling */

app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown API endpoint.' }));

app.use((err, _req, res, _next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body must be valid JSON.' });
  }
  console.error('[api] unexpected error:', err);
  res.status(500).json({ error: 'Internal server error.' });
});

app.listen(PORT, () => {
  console.log(`[api] LeadFlow API   http://localhost:${PORT}/api  (db: ${getDriverName()})`);
});
