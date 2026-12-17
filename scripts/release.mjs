#!/usr/bin/env node
// Release helper — bumps web/versions.json and, with --push, commits, tags and
// pushes the build to GitHub. Versions always use the 1.xx.xx format.
//
//   npm run release -- --title "Versions module" \
//     --summary "What changed in this build" \
//     --change "First change" --change "Second change" \
//     --tests "75/75" [--release] [--push]
//
// Without --push only web/versions.json is updated; commit, tag and push
// remain manual. --release advances the middle group (1.00.00 -> 1.01.00).
// --dry-run prints the entry that would be added without writing anything.
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const registryFile = path.join(root, 'web', 'versions.json');

const HELP = `Usage: npm run release -- --title "..." [options]

Required:
  --title <text>      Short release title
  --summary <text>    One or two sentences describing the build (default: title)
  --change <text>     Bullet for the build history (repeatable)

Optional:
  --tests <text>      Test result shown on the build card (default: previous build)
  --release           Advance the release group and reset build (1.00.01 -> 1.01.00)
  --push              Commit all changes, create annotated tag v1.xx.xx, push main + tag
  --dry-run           Show the next version and entry without writing
  --help, -h          Show this help

Examples:
  npm run release -- --title "Leads export" --summary "CSV export" --change "Adds export button" --tests "75/75"
  npm run release -- --title "Billing milestone" --release --change "Billing module"
  npm run release -- --title "Versions module" --summary "..." --change "..." --tests "75/75" --push`;

function parseArgs(argv) {
  const opts = {
    title: '', summary: '', changes: [], tests: '',
    release: false, push: false, dryRun: false, help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--title') opts.title = argv[++i] ?? '';
    else if (arg === '--summary') opts.summary = argv[++i] ?? '';
    else if (arg === '--change') opts.changes.push(argv[++i] ?? '');
    else if (arg === '--tests') opts.tests = argv[++i] ?? '';
    else if (arg === '--release') opts.release = true;
    else if (arg === '--push') opts.push = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

export function nextVersion(current, isRelease = false) {
  const match = /^1\.(\d{2})\.(\d{2})$/.exec(current);
  if (!match) throw new Error(`Current version "${current}" is not in 1.xx.xx format`);
  let release = Number(match[1]);
  let build = Number(match[2]);

  if (isRelease || build >= 99) {
    release += 1;
    build = 0;
  } else {
    build += 1;
  }
  if (release > 99) throw new Error('Release group exceeded 99 (1.99.xx is the ceiling)');
  return `1.${String(release).padStart(2, '0')}.${String(build).padStart(2, '0')}`;
}

function git(args) {
  const res = spawnSync('git', args, { cwd: root, stdio: 'inherit' });
  if (res.error) throw new Error(`Unable to run git: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed with exit code ${res.status}`);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(HELP);
    return;
  }
  if (!opts.title.trim()) {
    console.error('Missing --title. Run with --help for usage.');
    process.exitCode = 1;
    return;
  }

  const data = JSON.parse(readFileSync(registryFile, 'utf8'));
  const next = nextVersion(data.current, opts.release);
  const latest = data.history[0] ?? {};
  const entry = {
    version: next,
    tag: `v${next}`,
    date: new Date().toISOString().slice(0, 10),
    kind: opts.release ? 'Release' : 'Build',
    title: opts.title.trim(),
    summary: (opts.summary || opts.title).trim(),
    changes: opts.changes.filter(Boolean).length ? opts.changes.filter(Boolean) : [(opts.summary || opts.title).trim()],
    tests: (opts.tests || latest.tests || 'Verified').trim(),
  };

  if (opts.dryRun) {
    console.log(`Next version: ${data.current} -> ${next}`);
    console.log(JSON.stringify(entry, null, 2));
    return;
  }

  data.current = next;
  data.history.unshift(entry);
  writeFileSync(registryFile, `${JSON.stringify(data, null, 2)}\n`, 'utf8');

  console.log(`Updated web/versions.json: ${data.history[1]?.version ?? data.baseline} -> ${next} (${entry.kind})`);
  console.log(`Entry: ${entry.title} — ${entry.summary}`);

  if (!opts.push) {
    console.log('\nNot pushed. Review and test, then run:');
    console.log(`  git add -A`);
    console.log(`  git commit -m "Release ${entry.tag} - ${entry.title}"`);
    console.log(`  git tag -a ${entry.tag} -m "Release ${entry.tag} - ${entry.title}"`);
    console.log(`  git push origin main && git push origin ${entry.tag}`);
    return;
  }

  git(['add', '-A']);
  git(['commit', '-m', `Release ${entry.tag} - ${entry.title}`]);
  git(['tag', '-a', entry.tag, '-m', `Release ${entry.tag} - ${entry.title}`]);
  git(['push', 'origin', 'main']);
  git(['push', 'origin', entry.tag]);
  console.log(`\nPushed ${entry.tag} to origin/main.`);
}

try {
  main();
} catch (error) {
  console.error(`release failed: ${error.message}`);
  process.exitCode = 1;
}
