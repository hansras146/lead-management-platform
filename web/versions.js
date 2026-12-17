// Build version registry for the presentation tier.
//
// web/versions.json is the single source of truth for the current build and
// the release history. This module validates the registry at startup so a
// malformed or out-of-order version can never be rendered silently.
import { readFileSync } from 'node:fs';

const VERSION_PATTERN = /^1\.\d{2}\.\d{2}$/;

function loadRegistry() {
  const file = new URL('./versions.json', import.meta.url);
  const data = JSON.parse(readFileSync(file, 'utf8'));

  if (!VERSION_PATTERN.test(data.current)) {
    throw new Error(`versions.json: current version "${data.current}" is not in 1.xx.xx format`);
  }
  if (!VERSION_PATTERN.test(data.baseline)) {
    throw new Error(`versions.json: baseline version "${data.baseline}" is not in 1.xx.xx format`);
  }
  if (!Array.isArray(data.history) || data.history.length === 0) {
    throw new Error('versions.json: history must contain at least the baseline entry');
  }
  if (data.history[0].version !== data.current) {
    throw new Error(`versions.json: current (${data.current}) must match the newest history entry (${data.history[0].version})`);
  }

  const seen = new Set();
  for (const entry of data.history) {
    if (!VERSION_PATTERN.test(entry.version)) {
      throw new Error(`versions.json: history version "${entry.version}" is not in 1.xx.xx format`);
    }
    if (seen.has(entry.version)) {
      throw new Error(`versions.json: duplicate history version "${entry.version}"`);
    }
    if (entry.tag !== `v${entry.version}`) {
      throw new Error(`versions.json: entry ${entry.version} must be tagged v${entry.version}`);
    }
    seen.add(entry.version);
  }

  return data;
}

export const versionRegistry = loadRegistry();
export const currentVersion = versionRegistry.current;
export const versionHistory = versionRegistry.history;
