#!/usr/bin/env node
// Automated integration test for the middle tier.
// Boots the API against a throwaway SQLite file, seeds a known administrator,
// then exercises authentication, user management and every lead endpoint.
// Nothing touches your real leads.db. The presentation checks also cover the
// /fdd, /tdd and /versions documentation modules (75 checks in total).
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 3137;
const BASE = `http://localhost:${PORT}`;
const API = `${BASE}/api/leads`;

const ADMIN = { username: 'test.admin', full_name: 'Test Administrator', email: 'admin@test.local', password: 'Test-Admin-12345' };
const NEW_PASSWORD = 'Test-Reset-9931';

const c = { green: '\x1b[32m', red: '\x1b[31m', dim: '\x1b[2m', bold: '\x1b[1m', reset: '\x1b[0m' };

let passed = 0;
let failed = 0;

function check(name, condition, extra = '') {
  if (condition) {
    passed += 1;
    console.log(`  ${c.green}✓${c.reset} ${name}`);
  } else {
    failed += 1;
    console.log(`  ${c.red}✗ ${name}${c.reset}${extra ? `  ${c.dim}${extra}${c.reset}` : ''}`);
  }
}

function cookieJar() {
  let cookie = '';
  return {
    get header() { return cookie; },
    absorb(res) {
      const list = res.headers.getSetCookie?.() ?? [];
      for (const raw of list) {
        const pair = raw.split(';')[0];
        const index = pair.indexOf('=');
        const name = pair.slice(0, index);
        const value = pair.slice(index + 1);
        if (!value || /expires=thu, 01 jan 1970/i.test(raw)) cookie = '';
        else cookie = `${name}=${value}`;
      }
    },
  };
}

const jar = cookieJar();

async function call(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body) headers['Content-Type'] = 'application/json';
  if (jar.header) headers.cookie = jar.header;
  const res = await fetch(url, { ...options, headers });
  jar.absorb(res);
  const text = await res.text();
  let body = null;
  if (text) {
    try { body = JSON.parse(text); } catch { body = text; }
  }
  return { status: res.status, body, headers: res.headers };
}

const post = (url, payload) => call(url, { method: 'POST', body: JSON.stringify(payload) });
const put = (url, payload) => call(url, { method: 'PUT', body: JSON.stringify(payload) });
const get = (url) => call(url);

async function waitForApi(deadlineMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < deadlineMs) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return true;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

function runOnce(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: path.join(root, 'api'), env, stdio: 'ignore' });
    child.on('exit', resolve);
  });
}

const dir = await mkdtemp(path.join(os.tmpdir(), 'leadflow-test-'));
const dbFile = path.join(dir, 'test-leads.db');
const env = {
  ...process.env,
  PORT: String(PORT),
  DB_FILE: dbFile,
  WEB_ORIGIN: 'http://localhost:3000',
  // Throwaway identities supplied to the seed script (none are real accounts).
  SEED_ADMIN_USERNAME: ADMIN.username,
  SEED_ADMIN_NAME: ADMIN.full_name,
  SEED_ADMIN_EMAIL: ADMIN.email,
  SEED_ADMIN_PASSWORD: ADMIN.password,
  SEED_AGENT_USERNAME: 'seed.agent',
  SEED_AGENT_NAME: 'Seed Agent',
  SEED_AGENT_EMAIL: 'seed.agent@test.local',
  SEED_AGENT_PASSWORD: 'Test-Seed-Agent-12345',
};

console.log(`\n${c.bold}LeadFlow API — integration test${c.reset}`);
console.log(`${c.dim}db: ${dbFile}${c.reset}\n`);

// Seed the known administrator into the throwaway database first.
await runOnce(['seed.js'], env);

const server = spawn(process.execPath, ['server.js'], {
  cwd: path.join(root, 'api'), env, stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });

// Presentation tier, pointed at the throwaway API, for page-level checks.
const WEB_PORT = 3138;
const WEB = `http://localhost:${WEB_PORT}`;
const webServer = spawn(process.execPath, ['server.js'], {
  cwd: path.join(root, 'web'),
  env: { ...process.env, WEB_PORT: String(WEB_PORT), API_BASE: BASE },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let webLog = '';
webServer.stdout.on('data', (d) => { webLog += d; });
webServer.stderr.on('data', (d) => { webLog += d; });

async function waitForWeb(deadlineMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < deadlineMs) {
    try {
      const res = await fetch(`${WEB}/healthz`);
      if (res.ok) return true;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

/** Page request that never follows redirects, so guards can be asserted. */
async function page(pathname) {
  const res = await fetch(`${WEB}${pathname}`, {
    redirect: 'manual',
    headers: jar.header ? { cookie: jar.header } : {},
  });
  return { status: res.status, location: res.headers.get('location') || '', text: await res.text() };
}

try {
  const up = await waitForApi();
  if (!up) {
    console.error(`${c.red}API did not start.${c.reset}\n${serverLog}`);
    process.exit(1);
  }

  /* --------------------------------------------------------------- health */

  console.log(`${c.bold}Health${c.reset}`);
  const health = await get(`${BASE}/api/health`);
  check('health returns 200', health.status === 200);
  check('health reports sqlite driver', /sqlite/i.test(health.body?.database ?? ''), health.body?.database);

  /* ----------------------------------------------------------------- auth */

  console.log(`\n${c.bold}Authentication${c.reset}`);
  const guarded = await get(API);
  check('unauthenticated lead list → 401', guarded.status === 401, `got ${guarded.status}`);

  const noCreds = await post(`${BASE}/api/auth/login`, {});
  check('login without credentials → 400', noCreds.status === 400, `got ${noCreds.status}`);

  const wrongPass = await post(`${BASE}/api/auth/login`, { identifier: ADMIN.username, password: 'wrong-password' });
  check('login with wrong password → 401', wrongPass.status === 401, `got ${wrongPass.status}`);
  check('failed login sets no session cookie', !jar.header);

  const login = await post(`${BASE}/api/auth/login`, { identifier: ADMIN.username, password: ADMIN.password });
  check('login with username → 200', login.status === 200, `got ${login.status}`);
  check('login returns the admin profile', login.body?.user?.role === 'admin' && login.body.user.username === ADMIN.username);
  check('login never returns the password hash', !JSON.stringify(login.body ?? {}).includes('scrypt$'));
  check('login sets an httpOnly session cookie', Boolean(jar.header) && jar.header.startsWith('lf_session='));

  const me = await get(`${BASE}/api/auth/me`);
  check('GET /api/auth/me → 200 for valid session', me.status === 200 && me.body?.user?.id === login.body?.user?.id);

  const loginByEmail = await post(`${BASE}/api/auth/login`, { identifier: ADMIN.email, password: ADMIN.password });
  check('login with email → 200', loginByEmail.status === 200, `got ${loginByEmail.status}`);

  /* ---------------------------------------------------------------- users */

  console.log(`\n${c.bold}User management${c.reset}`);
  const users = await get(`${BASE}/api/users`);
  check('admin can list users → 200', users.status === 200 && Array.isArray(users.body));

  const createdUser = await post(`${BASE}/api/users`, {
    username: 'test.agent', full_name: 'Test Agent', email: 'test.agent@example.com',
    password: 'Agent-Test-12345', role: 'agent', status: 'active',
  });
  check('POST /api/users → 201', createdUser.status === 201, `got ${createdUser.status}`);
  check('new user is an agent with no password leak',
    createdUser.body?.role === 'agent' && !JSON.stringify(createdUser.body).includes('scrypt$'));
  const userId = createdUser.body?.id;

  const duplicateUser = await post(`${BASE}/api/users`, {
    username: 'test.agent', full_name: 'Other', email: 'other@example.com', password: 'Agent-Test-12345',
  });
  check('duplicate username → 409', duplicateUser.status === 409, `got ${duplicateUser.status}`);

  const weakPassword = await post(`${BASE}/api/users`, {
    username: 'weak.pass', full_name: 'Weak Pass', email: 'weak@example.com', password: 'short',
  });
  check('password shorter than 8 chars → 400', weakPassword.status === 400, `got ${weakPassword.status}`);

  const updatedUser = await put(`${BASE}/api/users/${userId}`, { full_name: 'Test Agent Renamed', role: 'admin' });
  check('PUT /api/users/:id → 200', updatedUser.status === 200, `got ${updatedUser.status}`);
  check('user fields persisted', updatedUser.body?.full_name === 'Test Agent Renamed' && updatedUser.body?.role === 'admin');

  const deleteSelf = await call(`${BASE}/api/users/${login.body.user.id}`, { method: 'DELETE' });
  check('deleting your own account → 400', deleteSelf.status === 400, `got ${deleteSelf.status}`);

  /* ---------------------------------------------------------------- leads */

  console.log(`\n${c.bold}Create${c.reset}`);
  const created = await post(API, {
    full_name: 'Test Person', email: 'test.person@example.com',
    phone: '+1 555-000-1111', company: 'Test Co',
    source: 'Referral', status: 'New', notes: 'Created by smoke test',
  });
  check('POST /api/leads → 201', created.status === 201, `got ${created.status}`);
  check('response contains generated id', Number.isInteger(created.body?.id));
  check('response stamps created_at + updated_at',
    Boolean(created.body?.created_at) && Boolean(created.body?.updated_at));
  const id = created.body?.id;

  const duplicate = await post(API, { full_name: 'Other Name', email: 'TEST.PERSON@example.com' });
  check('duplicate email (case-insensitive) → 409', duplicate.status === 409, `got ${duplicate.status}`);

  const missing = await post(API, { email: 'no-name@example.com' });
  check('missing full_name → 400', missing.status === 400, `got ${missing.status}`);

  const badEmail = await post(API, { full_name: 'Bad Email', email: 'not-an-email' });
  check('invalid email → 400', badEmail.status === 400, `got ${badEmail.status}`);

  const badStatus = await post(API, { full_name: 'Bad Status', email: 'bad.status@example.com', status: 'Nope' });
  check('invalid status enum → 400', badStatus.status === 400, `got ${badStatus.status}`);

  const badJson = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: jar.header },
    body: '{oops',
  });
  check('malformed JSON body → 400', badJson.status === 400, `got ${badJson.status}`);

  console.log(`\n${c.bold}Read${c.reset}`);
  const list = await get(API);
  check('GET /api/leads → 200 array', list.status === 200 && Array.isArray(list.body));
  check('new lead appears in list', list.body.some((l) => l.id === id));

  const one = await get(`${API}/${id}`);
  check('GET /api/leads/:id → 200', one.status === 200 && one.body.id === id);

  const missingOne = await get(`${API}/999999`);
  check('GET unknown id → 404', missingOne.status === 404);

  const search = await get(`${API}?search=test.person`);
  check('?search= filters results', search.body.length === 1 && search.body[0].id === id);

  const noMatch = await get(`${API}?search=zzz-none-zzz`);
  check('search with no match → empty array', Array.isArray(noMatch.body) && noMatch.body.length === 0);

  await post(API, { full_name: 'Filter Target', email: 'filter.target@example.com', status: 'Qualified' });
  const byStatus = await get(`${API}?status=Qualified`);
  check('?status= filters results', byStatus.body.every((l) => l.status === 'Qualified') && byStatus.body.length >= 1);

  const badFilter = await get(`${API}?status=Bogus`);
  check('invalid status filter → 400', badFilter.status === 400, `got ${badFilter.status}`);

  console.log(`\n${c.bold}Update${c.reset}`);
  await new Promise((r) => setTimeout(r, 1100)); // ensure timestamp can advance
  const updated = await put(`${API}/${id}`, {
    full_name: 'Test Person Updated', email: 'test.person@example.com',
    phone: '+1 555-000-2222', company: 'Test Co Ltd',
    source: 'Website', status: 'Qualified', notes: 'Updated by smoke test',
  });
  check('PUT /api/leads/:id → 200', updated.status === 200, `got ${updated.status}`);
  check('fields were persisted', updated.body?.full_name === 'Test Person Updated'
    && updated.body?.status === 'Qualified' && updated.body?.company === 'Test Co Ltd');
  check('updated_at advanced', updated.body?.updated_at !== created.body?.updated_at,
    `${created.body?.updated_at} → ${updated.body?.updated_at}`);
  check('created_at preserved', updated.body?.created_at === created.body?.created_at);

  const updateMissing = await put(`${API}/999999`, { full_name: 'Ghost', email: 'ghost@example.com' });
  check('PUT unknown id → 404', updateMissing.status === 404, `got ${updateMissing.status}`);

  const updateInvalid = await put(`${API}/${id}`, { full_name: '', email: 'still@example.com' });
  check('PUT with invalid payload → 400', updateInvalid.status === 400, `got ${updateInvalid.status}`);

  console.log(`\n${c.bold}Delete${c.reset}`);
  const del = await call(`${API}/${id}`, { method: 'DELETE' });
  check('DELETE /api/leads/:id → 204', del.status === 204, `got ${del.status}`);

  const delAgain = await call(`${API}/${id}`, { method: 'DELETE' });
  check('DELETE unknown id → 404', delAgain.status === 404, `got ${delAgain.status}`);

  const gone = await get(`${API}/${id}`);
  check('deleted lead is really gone', gone.status === 404);

  /* ---------------------------------------------------------------- stats */

  console.log(`\n${c.bold}Statistics${c.reset}`);
  const stats = await get(`${BASE}/api/stats`);
  check('GET /api/stats → 200', stats.status === 200, `got ${stats.status}`);
  check('stats expose every pipeline stage',
    ['total', 'new', 'contacted', 'qualified', 'lost', 'conversion', 'users']
      .every((key) => typeof stats.body?.[key] === 'number'));

  /* ------------------------------------------------------------- password */

  console.log(`\n${c.bold}Password management${c.reset}`);
  const sessions = await get(`${BASE}/api/auth/sessions`);
  check('GET /api/auth/sessions → 200', sessions.status === 200 && Array.isArray(sessions.body));
  check('current session is flagged', sessions.body.some((s) => s.current));

  const wrongCurrent = await post(`${BASE}/api/auth/change-password`, {
    current_password: 'definitely-wrong', new_password: 'Another@12345',
  });
  check('change password with wrong current → 400', wrongCurrent.status === 400, `got ${wrongCurrent.status}`);

  const shortNext = await post(`${BASE}/api/auth/change-password`, {
    current_password: ADMIN.password, new_password: 'short',
  });
  check('change password to short value → 400', shortNext.status === 400, `got ${shortNext.status}`);

  const changed = await post(`${BASE}/api/auth/change-password`, {
    current_password: ADMIN.password, new_password: NEW_PASSWORD,
  });
  check('change password with correct current → 200', changed.status === 200, `got ${changed.status}`);

  const oldLogin = await post(`${BASE}/api/auth/login`, { identifier: ADMIN.username, password: ADMIN.password });
  check('old password no longer works → 401', oldLogin.status === 401, `got ${oldLogin.status}`);

  const newLogin = await post(`${BASE}/api/auth/login`, { identifier: ADMIN.username, password: NEW_PASSWORD });
  check('new password signs in → 200', newLogin.status === 200, `got ${newLogin.status}`);

  /* ------------------------------------------------------------ reset flow */

  console.log(`\n${c.bold}Reset flow${c.reset}`);
  const unknownReset = await post(`${BASE}/api/auth/forgot-password`, { identifier: 'nobody@nowhere.test' });
  check('forgot password stays generic for unknown accounts → 200',
    unknownReset.status === 200 && !unknownReset.body?.devReset);

  const forgot = await post(`${BASE}/api/auth/forgot-password`, { identifier: ADMIN.username });
  check('forgot password creates a reset link', forgot.status === 200 && Boolean(forgot.body?.devReset?.token));
  const token = forgot.body?.devReset?.token;

  const validToken = await post(`${BASE}/api/auth/validate-reset-token`, { token });
  check('reset token validates', validToken.status === 200 && validToken.body?.valid === true);

  const reset = await post(`${BASE}/api/auth/reset-password`, { token, password: ADMIN.password });
  check('reset password → 200', reset.status === 200, `got ${reset.status}`);

  const reuse = await post(`${BASE}/api/auth/reset-password`, { token, password: 'Whatever@12345' });
  check('reset token is single-use → 400', reuse.status === 400, `got ${reuse.status}`);

  const restored = await post(`${BASE}/api/auth/login`, { identifier: ADMIN.username, password: ADMIN.password });
  check('sign in with the reset password → 200', restored.status === 200, `got ${restored.status}`);

  /* --------------------------------------------------------------- logout */

  console.log(`\n${c.bold}Logout${c.reset}`);
  const logout = await post(`${BASE}/api/auth/logout`, {});
  check('POST /api/auth/logout → 204', logout.status === 204, `got ${logout.status}`);

  const afterLogout = await get(`${BASE}/api/auth/me`);
  check('session is revoked after logout → 401', afterLogout.status === 401, `got ${afterLogout.status}`);

  const guardedAfter = await get(API);
  check('lead endpoints reject the revoked session → 401', guardedAfter.status === 401, `got ${guardedAfter.status}`);

  /* -------------------------------------------------------------- routing */

  console.log(`\n${c.bold}Routing${c.reset}`);
  const unknown = await get(`${BASE}/api/nope`);
  check('unknown API route → 404 JSON', unknown.status === 404 && Boolean(unknown.body?.error));

  /* ------------------------------------------------------------- web pages */

  console.log(`\n${c.bold}Presentation tier${c.reset}`);
  const webUp = await waitForWeb();
  check('web tier starts', webUp, webLog.trim().slice(0, 160));
  if (webUp) {
    const anonDoc = await page('/fdd');
    check('anonymous /fdd redirects to sign-in',
      anonDoc.status === 302 && anonDoc.location.startsWith('/login'), `${anonDoc.status} ${anonDoc.location}`);

    const anonVersions = await page('/versions');
    check('anonymous /versions redirects to sign-in',
      anonVersions.status === 302 && anonVersions.location.startsWith('/login'), `${anonVersions.status} ${anonVersions.location}`);

    const relogin = await post(`${BASE}/api/auth/login`, { identifier: ADMIN.username, password: ADMIN.password });
    check('re-authenticate for page checks → 200', relogin.status === 200, `got ${relogin.status}`);

    const fdd = await page('/fdd');
    check('/fdd renders the functional design → 200',
      fdd.status === 200 && fdd.text.includes('FDD-001') && fdd.text.includes('Functional detail design'));
    check('/fdd loads its own stylesheet and script',
      fdd.text.includes('/docs.css') && fdd.text.includes('/docs.js'));

    const registry = JSON.parse(await readFile(path.join(root, 'web', 'versions.json'), 'utf8'));

    const tdd = await page('/tdd');
    check('/tdd renders the technical design → 200',
      tdd.status === 200 && tdd.text.includes('TDD-001') && tdd.text.includes('Technical detail design'));
    check('/tdd documents 12 sections, the ERD and build versioning',
      (tdd.text.match(/class="doc-section reveal"/g) || []).length === 12
        && tdd.text.includes('Entity relationships')
        && tdd.text.includes('Build versioning &amp; release pipeline')
        && tdd.text.includes('release.mjs')
        && tdd.text.includes(`Covers build v${registry.current}`),
      `sections=${(tdd.text.match(/class="doc-section reveal"/g) || []).length}`);

    const versions = await page('/versions');
    check('/versions renders the current build and history → 200',
      versions.status === 200
        && versions.text.includes(`v${registry.current}`)
        && versions.text.includes('Version history')
        && versions.text.includes(`v${registry.baseline}`)
        && versions.text.includes('Release workflow'),
      `got ${versions.status}`);

    check('/versions uses docs assets and sidebar badge shows the version',
      versions.text.includes('/docs.css')
        && versions.text.includes('/docs.js')
        && versions.text.includes('href="/versions"')
        && versions.text.includes(`<span class="nav-link__badge">${registry.current}</span>`));

    const dashboard = await page('/dashboard');
    check('/dashboard renders for a signed-in user → 200',
      dashboard.status === 200 && dashboard.text.includes('Dashboard'));
  }
} finally {
  server.kill();
  webServer.kill();
  await new Promise((r) => setTimeout(r, 400));
  await rm(dir, { recursive: true, force: true });
}

console.log(`\n${c.bold}Result:${c.reset} ${c.green}${passed} passed${c.reset}${failed ? `, ${c.red}${failed} failed${c.reset}` : ''}\n`);
process.exit(failed ? 1 : 0);
