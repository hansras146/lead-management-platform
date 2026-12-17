// Seeds the administrator account, a demo agent, and demo leads.
// Idempotent: existing usernames/emails are left untouched.
//
// Credentials are NOT stored in this file. Supply them through environment
// variables (see .env.example); the defaults below are non-secret dev
// placeholders meant to be changed immediately.
import { openDatabase } from './db.js';
import { hashPassword } from './auth.js';

const db = openDatabase();

const admin = {
  username: process.env.SEED_ADMIN_USERNAME || 'admin',
  full_name: process.env.SEED_ADMIN_NAME || 'Administrator',
  email: process.env.SEED_ADMIN_EMAIL || 'admin@example.com',
  password: process.env.SEED_ADMIN_PASSWORD || 'ChangeMe-Admin-12345',
  role: 'admin',
};

const agent = {
  username: process.env.SEED_AGENT_USERNAME || 'demo.agent',
  full_name: process.env.SEED_AGENT_NAME || 'Demo Agent',
  email: process.env.SEED_AGENT_EMAIL || 'agent@example.com',
  password: process.env.SEED_AGENT_PASSWORD || 'ChangeMe-Agent-12345',
  role: 'agent',
};

const upsertUser = db.prepare(`
  INSERT INTO users (username, full_name, email, password_hash, role, status)
  SELECT ?, ?, ?, ?, ?, 'active'
  WHERE NOT EXISTS (SELECT 1 FROM users WHERE username = ? OR email = ?)
`);

for (const person of [admin, agent]) {
  const info = upsertUser.run(
    person.username, person.full_name, person.email,
    hashPassword(person.password), person.role, person.username, person.email,
  );
  console.log(`[seed] user ${person.username}: ${info.changes ? 'created' : 'already exists'}`);
}

const demoLeads = [
  ['Sarah Jenkins', 'sarah.j@vertex.io', '+1 555-234-5678', 'Vertex Solutions', 'Inbound Website', 'New', 'Downloaded the pricing guide. Wants a call next week.'],
  ['Marcus Chen', 'marcus@cloudpulse.net', '+1 555-772-1180', 'CloudPulse', 'LinkedIn', 'Contacted', 'Replied to outreach. Evaluating us against two competitors.'],
  ['Elena Rostova', 'elena@nexustech.com', '+1 555-908-2231', 'Nexus Tech', 'Referral', 'Qualified', 'Budget approved. Security review scheduled.'],
  ['David Kim', 'd.kim@lumina.co', '+1 555-330-4412', 'Lumina Labs', 'Conference', 'New', 'Met at Q4 Tech Summit, interested in enterprise tier.'],
];

const insertLead = db.prepare(`
  INSERT INTO leads (full_name, email, phone, company, source, status, notes)
  SELECT ?, ?, ?, ?, ?, ?, ?
  WHERE NOT EXISTS (SELECT 1 FROM leads WHERE email = ?)
`);

let added = 0;
for (const lead of demoLeads) {
  added += insertLead.run(...lead, lead[1]).changes;
}

console.log(`[seed] inserted ${added} lead(s).`);
console.log(`[seed] admin: ${admin.username} / ${admin.email} (password from SEED_ADMIN_PASSWORD or the dev default — change it after signing in)`);
