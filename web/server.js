// Tier 1 — Presentation tier.
// Renders EJS pages and serves the static UI. Data and auth always go through
// the middle tier over JSON/HTTP; this server only forwards the session cookie
// to check who is signed in.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { currentVersion, versionHistory, versionRegistry } from './versions.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.WEB_PORT || 3000);
const API_BASE = process.env.API_BASE || 'http://localhost:3001';

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(here, 'views'));
app.use(express.static(path.join(here, 'public'), { etag: true, maxAge: 0 }));
app.disable('x-powered-by');
app.locals.currentVersion = currentVersion;

async function currentUser(req) {
  if (!req.headers.cookie) return null;
  try {
    const res = await fetch(`${API_BASE}/api/auth/me`, {
      headers: { cookie: req.headers.cookie },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.user ?? null;
  } catch {
    return null;
  }
}

/** Pages that require a signed-in user. */
function requirePage(role) {
  return async (req, res, next) => {
    const user = await currentUser(req);
    if (!user) {
      const next = encodeURIComponent(req.originalUrl);
      return res.redirect(`/login?next=${next}`);
    }
    if (role && user.role !== role) {
      return res.status(403).render('error', { user, status: 403, message: 'Administrator access is required.' });
    }
    req.user = user;
    next();
  };
}

const view = (res, page, locals = {}) => res.render(page, { apiBase: API_BASE, currentVersion, ...locals });

/* ------------------------------------------------------------------ public */

app.get('/healthz', (_req, res) => res.json({ status: 'ok', tier: 'presentation', version: currentVersion }));

app.get('/login', async (req, res) => {
  const user = await currentUser(req);
  if (user) return res.redirect('/dashboard');
  view(res, 'login', { next: req.query.next || '/dashboard', error: null });
});

app.get('/forgot-password', async (req, res) => {
  if (await currentUser(req)) return res.redirect('/dashboard');
  view(res, 'forgot', {});
});

app.get('/reset-password', async (req, res) => {
  view(res, 'reset', { token: String(req.query.token || '') });
});

/* --------------------------------------------------------------- protected */

app.get('/', requirePage(), (_req, res) => res.redirect('/dashboard'));

app.get('/dashboard', requirePage(), async (req, res) => {
  view(res, 'dashboard', { user: req.user, active: 'dashboard' });
});

app.get('/leads', requirePage(), async (req, res) => {
  view(res, 'leads', { user: req.user, active: 'leads', query: String(req.query.search || '') });
});

app.get('/users', requirePage('admin'), async (req, res) => {
  view(res, 'users', { user: req.user, active: 'users' });
});

app.get('/account', requirePage(), async (req, res) => {
  view(res, 'account', { user: req.user, active: 'account' });
});

app.get('/fdd', requirePage(), async (req, res) => {
  view(res, 'fdd', { user: req.user, active: 'fdd', pageStyles: 'docs.css' });
});

app.get('/tdd', requirePage(), async (req, res) => {
  view(res, 'tdd', { user: req.user, active: 'tdd', pageStyles: 'docs.css' });
});

app.get('/versions', requirePage(), async (req, res) => {
  view(res, 'versions', {
    user: req.user,
    active: 'versions',
    registry: versionRegistry,
    history: versionHistory,
  });
});

app.use((_req, res) => res.status(404).render('error', {
  user: null, status: 404, message: 'The page you are looking for does not exist.',
}));

app.listen(PORT, () => {
  console.log(`[web] LeadFlow UI   http://localhost:${PORT}  -> API ${API_BASE}`);
});
