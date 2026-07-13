#!/usr/bin/env node

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  JSON_INDENT,
  assertNodeVersion,
  assertRuntimeReady,
  configuredDevice,
  createContext,
  verifySkillBundle,
  withLock,
} from './lib/core.mjs';
import {
  discoverRepositories,
  initializeWorkspace,
  loadWorkspaceConfig,
} from './lib/workspace.mjs';
import { indexRepositories, workspaceStatus } from './lib/indexing.mjs';
import { configureCodex, validateMcp } from './lib/mcp.mjs';
import {
  cleanupStaleMcpRecords,
  unlockStale,
  unlockStaleRepositoryClaim,
} from './lib/recovery.mjs';

const HELP = `GitNexus workspace orchestrator

Usage: node gitnexus-workspace.mjs <command> [options]

Commands:
  init                  Create the minimal workspace configuration
  discover              Recursively scan repos and write generated inventory
  status                Report runtime, repositories, registry, and index freshness
  index --all           Index every enabled repository using --index-only
  index <alias|path>    Index one enabled repository using --index-only
  configure             Generate the managed Codex STDIO MCP section
  validate              Validate runtime, inventory, indexes, and read-only MCP
  cleanup --stale       Remove dead MCP records; preserve live processes
  unlock --stale [name] Remove a proven-stale workspace lock
  unlock --stale --repository <alias|path|id>
                        Remove a proven-stale repository index claim

Options:
  --workspace <path>    Explicit workspace root (default: owning workspace)
  --dry-run             Preview discover, index, or configure mutations
  --force               Force a full GitNexus re-index
  --adopt-existing      Claim an unmarked legacy index explicitly
  --json                Emit machine-readable output
`;

const parseArguments = (argv) => {
  const command = argv[0] ?? 'help';
  const options = {
    workspace: undefined,
    dryRun: false,
    force: false,
    adoptExisting: false,
    json: false,
    all: false,
    stale: false,
    repository: undefined,
  };
  const positionals = [];
  for (let index = 1; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--workspace' || argument === '--repository') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error(`${argument} requires a value.`);
      if (argument === '--workspace') options.workspace = value;
      else options.repository = value;
      index += 1;
    } else if (argument.startsWith('--workspace=')) {
      options.workspace = argument.slice('--workspace='.length);
    } else if (argument.startsWith('--repository=')) {
      options.repository = argument.slice('--repository='.length);
    } else if (argument === '--dry-run') options.dryRun = true;
    else if (argument === '--force') options.force = true;
    else if (argument === '--adopt-existing') options.adoptExisting = true;
    else if (argument === '--json') options.json = true;
    else if (argument === '--all') options.all = true;
    else if (argument === '--stale') options.stale = true;
    else if (argument.startsWith('-')) throw new Error(`Unknown option: ${argument}`);
    else positionals.push(argument);
  }
  return { command, options, positionals };
};

const emit = (value, json = false) => {
  if (json || typeof value !== 'string') {
    process.stdout.write(`${JSON.stringify(value, null, JSON_INDENT)}\n`);
  } else process.stdout.write(`${value}\n`);
};

export async function main(argv = process.argv.slice(2)) {
  const { command, options, positionals } = parseArguments(argv);
  if (['help', '--help', '-h'].includes(command)) {
    process.stdout.write(HELP);
    return;
  }
  assertNodeVersion();
  await verifySkillBundle();
  const context = createContext(options.workspace);
  if (command === 'init') {
    emit(await initializeWorkspace(context), options.json);
    return;
  }
  const config = await loadWorkspaceConfig(context);
  let result;
  switch (command) {
    case 'discover':
      result = options.dryRun
        ? await discoverRepositories({ context, config, persist: false })
        : await withLock(context, 'discovery', 'discover', () =>
          discoverRepositories({ context, config, persist: true }));
      break;
    case 'status':
      result = await workspaceStatus(context, config);
      break;
    case 'index': {
      const target = options.all ? null : positionals[0];
      if (!options.all && !target) throw new Error('Use index --all or provide an alias/path.');
      if (options.all && positionals.length > 0) {
        throw new Error('index --all cannot be combined with a repository target.');
      }
      result = await indexRepositories(context, config, {
        force: options.force,
        dryRun: options.dryRun,
        target,
        adoptExisting: options.adoptExisting,
      });
      break;
    }
    case 'configure':
      await assertRuntimeReady(context);
      await configuredDevice(context);
      result = await configureCodex(context, { dryRun: options.dryRun });
      if (!options.json) delete result.content;
      break;
    case 'validate':
      await assertRuntimeReady(context);
      await configuredDevice(context);
      result = await validateMcp(context);
      break;
    case 'cleanup':
      if (!options.stale) throw new Error('Only cleanup --stale is supported.');
      result = await cleanupStaleMcpRecords(context);
      break;
    case 'unlock':
      if (!options.stale) throw new Error('Only unlock --stale is supported.');
      result = options.repository
        ? await unlockStaleRepositoryClaim(context, config, options.repository)
        : await unlockStale(context, positionals[0] ?? 'writer');
      break;
    default:
      throw new Error(`Unknown command: ${command}`);
  }
  emit(result, options.json);
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath && invokedPath === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`[gitnexus-workspace] ${error.stack ?? error.message}\n`);
    process.exitCode = 1;
  });
}
