import { rm } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import {
  exists,
  inspectProcessIdentity,
  isPathInside,
  normalizeSlashes,
  processAlive,
  readJson,
} from './core.mjs';
import { inspectMcpRunRecords, repositoryClaimPath } from './indexing.mjs';
import { discoverRepositories } from './workspace.mjs';

const assertProcessOwnerIsStale = async (owner, label) => {
  if (!processAlive(owner.pid)) return;
  const identity = await inspectProcessIdentity(owner.pid);
  if (owner.birthId && identity.birthId) {
    if (owner.birthId !== identity.birthId) return;
    throw new Error(`Refusing to remove live ${label} held by pid ${owner.pid}.`);
  }
  if (identity.name && !/^node(?:\.exe)?$/i.test(identity.name)) return;
  throw new Error(
    `Cannot prove ${label} is stale: pid ${owner.pid} exists but its Node.js birth identity ` +
    'is missing or unavailable.',
  );
};

export const unlockStale = async (context, name = 'writer') => {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error(`Invalid lock name: ${name}`);
  const lockPath = join(context.lockDir, `${name}.lock`);
  if (!(await exists(lockPath))) return { removed: false, reason: 'not-found', lockPath };
  const owner = await readJson(join(lockPath, 'owner.json'), {});
  if (!owner.hostname || !owner.platform || !Number.isInteger(owner.pid)) {
    throw new Error(`Cannot prove ${name} lock is stale: owner metadata is incomplete.`);
  }
  if (owner.hostname !== hostname() || owner.platform !== context.platform) {
    throw new Error(
      `Cannot prove ${name} lock is stale across host/platform boundary: ` +
      `${owner.hostname}/${owner.platform}.`,
    );
  }
  await assertProcessOwnerIsStale(owner, `${name} lock`);
  await rm(lockPath, { recursive: true, force: true });
  return { removed: true, owner, lockPath };
};

export const unlockStaleRepositoryClaim = async (context, config, target) => {
  if (!target) throw new Error('unlock --stale --repository requires an alias, path, or id.');
  const { discovered } = await discoverRepositories({ context, config, persist: false });
  const normalizedTarget = normalizeSlashes(target);
  const repository = discovered.repositories.find((candidate) =>
    candidate.alias === target || candidate.relativePath === normalizedTarget ||
    candidate.id === target);
  if (!repository) throw new Error(`No discovered repository matches ${target}.`);
  const claimPath = repositoryClaimPath(repository);
  if (!(await exists(claimPath))) return { removed: false, reason: 'not-found', claimPath };
  const owner = await readJson(join(claimPath, 'owner.json'), null);
  if (!owner?.hostname || !owner?.platform || !Number.isInteger(owner.pid)) {
    throw new Error(`Cannot prove repository claim is stale: ${claimPath}`);
  }
  if (owner.hostname !== hostname() || owner.platform !== context.platform) {
    throw new Error(
      `Cannot prove repository claim is stale across host/platform boundary: ` +
      `${owner.hostname}/${owner.platform}.`,
    );
  }
  await assertProcessOwnerIsStale(owner, 'repository claim');
  await rm(claimPath, { recursive: true, force: true });
  return { removed: true, owner, claimPath };
};

export const cleanupStaleMcpRecords = async (context) => {
  const records = await inspectMcpRunRecords(context);
  const root = join(context.runDir, 'mcp');
  for (const record of records.stale) {
    if (!isPathInside(root, record.recordPath)) {
      throw new Error(`Refusing to remove MCP record outside the run directory: ${record.recordPath}`);
    }
    await rm(record.recordPath, { force: true });
  }
  return {
    removed: records.stale.map((record) => record.recordPath),
    livePids: [...new Set(records.live.flatMap((record) => record.livePids))],
    preservedRemoteRecords: records.live.filter((record) => record.remote)
      .map((record) => record.recordPath),
  };
};
