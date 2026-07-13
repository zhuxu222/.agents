#!/usr/bin/env node

import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { printResult } from './lib/core.mjs';
import { publishUserRoot } from './lib/deployment.mjs';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const skillRoot = resolve(scriptDir, '..');
const sourceRoot = resolve(skillRoot, '..', '..');

const usage = () => {
  process.stdout.write(
    'Usage: node publish-user-skill.mjs [--target-agents <path>] [--manifest <path>] [--dry-run] [--force] [--json]\n',
  );
};

const parseOptions = (argv) => {
  const options = {};
  const args = [...argv];
  while (args.length > 0) {
    const token = args.shift();
    if (token === '--help' || token === '-h') return { help: true };
    if (['--dry-run', '--force', '--json'].includes(token)) options[token.slice(2)] = true;
    else if (['--target-agents', '--manifest'].includes(token)) {
      const value = args.shift();
      if (!value || value.startsWith('--')) throw new Error(`${token} requires a path.`);
      options[token.slice(2)] = value;
    } else throw new Error(`Unknown option: ${token}`);
  }
  return options;
};

export async function main(argv = process.argv.slice(2)) {
  const options = parseOptions(argv);
  if (options.help) return usage();
  const targetAgentsRoot = resolve(options['target-agents'] ?? join(homedir(), '.agents'));
  const manifestPath = resolve(options.manifest ?? join(sourceRoot, 'user-root-manifest.json'));
  const result = await publishUserRoot({
    sourceRoot,
    manifestPath,
    targetAgentsRoot,
    dryRun: options['dry-run'] === true,
    force: options.force === true,
  });
  printResult({
    ...result,
    message: result.changed === false
      ? `User Skill already runs from ${result.target}.`
      : `${result.dryRun ? 'Would publish' : 'Published'} user Skill to ${result.target}.`,
  }, options.json === true);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`ERROR: ${error.message}\n`);
    process.exitCode = 1;
  });
}
