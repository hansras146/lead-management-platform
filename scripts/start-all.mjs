// Starts both tiers in one terminal with prefixed, colourised logs.
// Ctrl+C stops both cleanly.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const COLORS = { api: '\x1b[36m', web: '\x1b[35m', reset: '\x1b[0m' };

const children = [];

function launch(name, cwd, args) {
  const child = spawn(process.execPath, args, { cwd: path.join(root, cwd), env: process.env });
  children.push(child);

  const pipe = (stream) => {
    let buffer = '';
    stream.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim()) console.log(`${COLORS[name]}[${name}]${COLORS.reset} ${line}`);
      }
    });
  };
  pipe(child.stdout);
  pipe(child.stderr);

  child.on('exit', (code) => {
    console.log(`${COLORS[name]}[${name}]${COLORS.reset} exited with code ${code}`);
  });
  return child;
}

function shutdown() {
  for (const child of children) {
    if (!child.killed) child.kill();
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

console.log('Starting LeadFlow CRM…');
launch('api', 'api', ['server.js']);
launch('web', 'web', ['server.js']);

setTimeout(() => {
  console.log('');
  console.log('  UI     →  http://localhost:3000');
  console.log('  API    →  http://localhost:3001/api/leads');
  console.log('  Health →  http://localhost:3001/api/health');
  console.log('');
  console.log('  Press Ctrl+C to stop both tiers.');
  console.log('');
}, 1200);
