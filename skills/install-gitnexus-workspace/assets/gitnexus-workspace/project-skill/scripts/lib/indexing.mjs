import { createHash } from 'node:crypto';
import {
  lstat,
  mkdir,
  opendir,
  readFile,
  realpath,
  readlink,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { hostname } from 'node:os';
import { join, resolve } from 'node:path';
import {
  GITNEXUS_VERSION,
  assertRuntimeReady,
  buildManagedEnvironment,
  configuredDevice,
  createContext,
  currentProcessBirthId,
  exists,
  isPathInside,
  normalizeSlashes,
  normalizedIdentityPath,
  pathId,
  readJson,
  recordedMcpPidIsLive,
  runProcess,
  inspectRuntimeInstallation,
  sanitizeGitEnvironment,
  sha256File,
  withLock,
  writeJsonAtomic,
} from './core.mjs';
import { discoverRepositories, loadWorkspaceConfig } from './workspace.mjs';

export async function inspectMcpRunRecords(context) {
  const directory = join(context.runDir, 'mcp');
  let handle;
  try {
    handle = await opendir(directory);
  } catch (error) {
    if (error?.code === 'ENOENT') return { live: [], stale: [] };
    throw error;
  }
  const records = [];
  for await (const entry of handle) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const recordPath = join(directory, entry.name);
    const record = await readJson(recordPath, { invalid: true });
    const sameHost = !record.hostname || record.hostname === hostname();
    const pids = [...new Set([record.pid, record.launcherPid, record.childPid]
      .filter((pid) => Number.isInteger(pid) && pid > 0))];
    const livePids = sameHost
      ? (await Promise.all(pids.map(async (pid) =>
        await recordedMcpPidIsLive(record, pid) ? pid : null))).filter(Boolean)
      : [];
    records.push({
      ...record,
      recordPath,
      pids,
      livePids,
      remote: !sameHost,
      live: !sameHost || livePids.length > 0,
    });
  }
  return {
    live: records.filter((record) => record.live),
    stale: records.filter((record) => !record.live),
  };
}

export const assertNoLiveMcp = async (context, operation) => {
  const records = await inspectMcpRunRecords(context);
  if (records.live.length > 0) {
    throw new Error(
      `${operation} requires all workspace MCP processes to stop. Active records: ` +
      records.live.map((record) =>
        `${record.hostname ?? hostname()}:${record.livePids.join('/') || 'remote'}`).join(', '),
    );
  }
};

const gitWorktreeFingerprint = async (repository) => {
  const result = await runProcess('git', [
    '-c',
    `safe.directory=${normalizeSlashes(repository.gitRoot)}`,
    '-C',
    repository.gitRoot,
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all',
    '--',
    '.',
    ':(exclude).gitnexus',
    ':(exclude).gitnexus/**',
  ], {
    cwd: repository.gitRoot,
    env: sanitizeGitEnvironment(),
    timeoutMs: 60_000,
  });
  const hash = createHash('sha256').update(result.stdout);
  const paths = [];
  for (const token of result.stdout.split('\0')) {
    if (token.length >= 4 && token[2] === ' ') paths.push(token.slice(3));
  }
  for (const relativePath of [...new Set(paths)].sort()) {
    const path = resolve(repository.gitRoot, relativePath);
    if (!isPathInside(repository.gitRoot, path)) {
      throw new Error(`Git status path escapes repository: ${relativePath}`);
    }
    hash.update(`\0path:${normalizeSlashes(relativePath)}\0`);
    try {
      const info = await lstat(path);
      if (info.isSymbolicLink()) hash.update(`link:${await readlink(path)}`);
      else if (info.isFile()) hash.update(await readFile(path));
      else hash.update(`type:${info.mode}`);
    } catch (error) {
      if (error?.code === 'ENOENT') hash.update('deleted');
      else throw error;
    }
  }
  const submodules = await runProcess('git', [
    '-c',
    `safe.directory=${normalizeSlashes(repository.gitRoot)}`,
    '-C',
    repository.gitRoot,
    'submodule',
    'status',
    '--recursive',
  ], {
    cwd: repository.gitRoot,
    env: sanitizeGitEnvironment(),
    allowFailure: true,
    timeoutMs: 60_000,
  });
  hash.update(`\0submodules:${submodules.stdout}`);
  return hash.digest('hex');
};

const repositoryPolicyDigest = (repository) => createHash('sha256')
  .update(JSON.stringify({
    alias: repository.alias,
    pdg: repository.pdg,
    embeddings: repository.embeddings,
    embeddingLimit: repository.embeddingLimit ?? null,
  }))
  .digest('hex');

const assertSafeRepositoryStorage = async (repository) => {
  const storagePath = join(repository.gitRoot, '.gitnexus');
  const info = await lstat(storagePath).catch((error) => {
    if (error?.code === 'ENOENT') return null;
    throw error;
  });
  if (!info) return;
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error(`Refusing unsafe GitNexus storage: ${storagePath}`);
  }
  const canonical = await realpath(storagePath);
  if (!isPathInside(repository.gitRoot, canonical) ||
      normalizedIdentityPath(canonical) !== normalizedIdentityPath(storagePath)) {
    throw new Error(`GitNexus storage resolves outside its repository: ${storagePath}`);
  }
};

const repositoryStorageHasContent = async (repository) => {
  const storagePath = join(repository.gitRoot, '.gitnexus');
  let directory;
  try {
    directory = await opendir(storagePath);
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
  for await (const entry of directory) {
    if (entry.name !== 'orchestrator.json') return true;
  }
  return false;
};

export const assertRepositoryPlatformOwnership = async (
  context,
  repository,
  { requireMarker = false, allowAdoptExisting = false } = {},
) => {
  const markerPath = join(repository.gitRoot, '.gitnexus', 'orchestrator.json');
  const marker = await readJson(markerPath, null);
  if (!marker) {
    const hasContent = await repositoryStorageHasContent(repository);
    if (requireMarker) {
      throw new Error(`Repository index has no workspace/platform marker: ${repository.gitRoot}`);
    }
    if (hasContent && !allowAdoptExisting) {
      throw new Error(
        `Repository has an existing unowned GitNexus index: ${repository.gitRoot}. ` +
        'Stop every GitNexus process using this checkout and rerun with --adopt-existing.',
      );
    }
    return { marker: null, adopting: hasContent };
  }
  if (marker.platform !== context.platform ||
      marker.workspaceId !== context.workspaceId ||
      marker.repositoryId !== repository.id) {
    throw new Error(
      `Repository index belongs to another workspace/platform (${marker.platform ?? 'unknown'}): ` +
      repository.gitRoot,
    );
  }
  return { marker, adopting: false };
};

const repositoryClaimPath = (repository) => {
  if (!repository.gitCommonDir) {
    throw new Error(`Cannot locate shared Git metadata for repository: ${repository.gitRoot}`);
  }
  return join(repository.gitCommonDir, 'gitnexus-workspace.index.lock');
};

export const withRepositoryClaim = async (context, repository, action) => {
  const claimPath = repositoryClaimPath(repository);
  try {
    await mkdir(claimPath);
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
    const owner = await readJson(join(claimPath, 'owner.json'), {});
    throw new Error(
      `Repository index claim is held by pid ${owner.pid ?? '?'} on ${owner.hostname ?? '?'} ` +
      `for ${owner.platform ?? 'unknown'} since ${owner.startedAt ?? '?'}: ${repository.gitRoot}`,
    );
  }
  try {
    const birthId = await currentProcessBirthId();
    await writeJsonAtomic(join(claimPath, 'owner.json'), {
      pid: process.pid,
      birthId,
      hostname: hostname(),
      platform: context.platform,
      workspaceRoot: context.workspaceRoot,
      repositoryId: repository.id,
      startedAt: new Date().toISOString(),
    });
    return await action();
  } finally {
    await rm(claimPath, { recursive: true, force: true });
  }
};

const CONTROLLED_RC_KEYS = new Set([
  'name', 'allowDuplicateName', 'pdg', 'embeddings', 'dropEmbeddings',
  'embeddingDevice', 'embeddingBaseUrl', 'embeddingModel', 'embeddingThreads',
  'embeddingBatchSize', 'embeddingSubBatchSize', 'maxFileSize', 'workerTimeout',
  'walCheckpointThreshold', 'workers',
]);

const validateRepositoryRc = async (repository) => {
  const path = join(repository.gitRoot, '.gitnexusrc');
  const rc = await readJson(path, null);
  if (!rc) return;
  if (typeof rc !== 'object' || Array.isArray(rc)) {
    throw new Error(`Repository .gitnexusrc must be a JSON object: ${path}`);
  }
  const containers = [rc];
  if (rc.analyze !== undefined) {
    if (!rc.analyze || typeof rc.analyze !== 'object' || Array.isArray(rc.analyze)) {
      throw new Error(`Repository .gitnexusrc analyze must be an object: ${path}`);
    }
    containers.push(rc.analyze);
  }
  const conflicts = [...new Set(containers.flatMap((container) =>
    Object.keys(container).filter((key) => CONTROLLED_RC_KEYS.has(key))))];
  if (conflicts.length > 0) {
    throw new Error(
      `Repository .gitnexusrc conflicts with workspace policy (${conflicts.join(', ')}): ${path}`,
    );
  }
};

const gitConfigQuote = (value) =>
  `"${normalizeSlashes(value).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;

const syncIsolatedGitConfig = async (context, repositories) => {
  const configPath = join(context.processHome, '.gitconfig');
  const unique = [...new Set(repositories.map((repository) =>
    normalizedIdentityPath(repository.gitRoot)))].sort();
  const lines = [
    '# Generated by gitnexus-workspace. Do not add credentials.',
    '[safe]',
    ...unique.map((path) => `\tdirectory = ${gitConfigQuote(path)}`),
    '',
  ];
  await writeFile(`${configPath}.tmp`, lines.join('\n'), 'utf8');
  await rename(`${configPath}.tmp`, configPath);
  return configPath;
};

export const inspectRegistryInventory = async (context, repositories) => {
  const registryPath = join(context.gitnexusHome, 'registry.json');
  const registry = await readJson(registryPath, []);
  if (!Array.isArray(registry)) {
    return { ok: false, errors: [`registry is not an array: ${registryPath}`], registryPath };
  }
  const expected = new Map(repositories.map((repository) =>
    [normalizedIdentityPath(repository.gitRoot), repository]));
  const seen = new Set();
  const errors = [];
  for (const entry of registry) {
    if (!entry?.path || typeof entry.path !== 'string') {
      errors.push('registry entry has no path');
      continue;
    }
    const identity = normalizedIdentityPath(entry.path);
    if (seen.has(identity)) errors.push(`duplicate registry path: ${entry.path}`);
    seen.add(identity);
    const repository = expected.get(identity);
    if (!repository) {
      errors.push(`stale registry path: ${entry.path}`);
      continue;
    }
    if (entry.name !== repository.alias) {
      errors.push(`registry alias mismatch for ${repository.relativePath}`);
    }
    const storage = normalizedIdentityPath(join(repository.gitRoot, '.gitnexus'));
    if (!entry.storagePath || normalizedIdentityPath(entry.storagePath) !== storage) {
      errors.push(`registry storage mismatch for ${repository.relativePath}`);
    }
  }
  for (const [identity, repository] of expected) {
    if (!seen.has(identity)) errors.push(`missing registry path: ${repository.relativePath}`);
  }
  return {
    ok: errors.length === 0,
    errors,
    registryPath,
    expectedCount: expected.size,
    actualCount: registry.length,
  };
};

const reconcileRegistry = async (context, repositories) => {
  const registryPath = join(context.gitnexusHome, 'registry.json');
  const registry = await readJson(registryPath, []);
  if (!Array.isArray(registry)) throw new Error(`Registry is not an array: ${registryPath}`);
  const allowed = new Set(repositories.map((repository) =>
    normalizedIdentityPath(repository.gitRoot)));
  const filtered = registry.filter((entry) =>
    entry?.path && allowed.has(normalizedIdentityPath(entry.path)));
  const aliases = new Set();
  for (const entry of filtered) {
    const key = entry.name?.toLocaleLowerCase('en-US');
    if (!key || aliases.has(key)) throw new Error(`Duplicate or missing registry alias: ${entry.name}`);
    aliases.add(key);
    const expectedStorage = normalizedIdentityPath(join(entry.path, '.gitnexus'));
    if (!entry.storagePath || normalizedIdentityPath(entry.storagePath) !== expectedStorage) {
      throw new Error(`Unsafe registry storagePath for ${entry.name}.`);
    }
  }
  if (JSON.stringify(filtered) !== JSON.stringify(registry)) {
    await writeJsonAtomic(registryPath, filtered);
  }
  return { before: registry.length, after: filtered.length };
};

const verifyMetadataFileHashes = async (repository, metadata) => {
  if (!metadata.fileHashes || typeof metadata.fileHashes !== 'object') {
    throw new Error(`Index metadata has no fileHashes: ${repository.gitRoot}`);
  }
  let verified = 0;
  for (const [relativePath, expected] of Object.entries(metadata.fileHashes)) {
    const path = resolve(repository.gitRoot, relativePath);
    if (!isPathInside(repository.gitRoot, path)) {
      throw new Error(`Indexed file path escapes repository: ${relativePath}`);
    }
    const info = await lstat(path).catch(() => null);
    if (!info?.isFile() || info.isSymbolicLink()) {
      throw new Error(`Indexed file is missing or unsafe: ${relativePath}`);
    }
    if (await sha256File(path) !== expected) {
      throw new Error(`Indexed file hash mismatch: ${relativePath}`);
    }
    verified += 1;
  }
  return verified;
};

export const validateRepositoryIndex = async (
  context,
  repository,
  config,
  {
    requireWorktreeState = true,
    requireOrchestratorMarker = true,
    verifyFileHashes = false,
  } = {},
) => {
  await assertSafeRepositoryStorage(repository);
  const metadataPath = join(repository.gitRoot, '.gitnexus', 'gitnexus.json');
  const metadata = await readJson(metadataPath, null);
  if (!metadata) return { ok: false, reason: 'missing-gitnexus-json', metadataPath };
  if (metadata.incrementalInProgress) {
    return { ok: false, reason: 'incremental-in-progress', metadataPath };
  }
  if (metadata.repoPath &&
      normalizedIdentityPath(metadata.repoPath) !== normalizedIdentityPath(repository.gitRoot)) {
    return { ok: false, reason: 'metadata-repo-path-mismatch', metadataPath };
  }
  if (metadata.schemaVersion !== 5) {
    return {
      ok: false,
      reason: 'unexpected-schema-version',
      schemaVersion: metadata.schemaVersion,
      metadataPath,
    };
  }
  if (metadata.cjkSegmentation !== config.search.cjkSegmentation) {
    return {
      ok: false,
      reason: 'cjk-segmentation-mismatch',
      indexed: metadata.cjkSegmentation,
      expected: config.search.cjkSegmentation,
      metadataPath,
    };
  }
  if (!(Number(metadata.stats?.files) > 0) || !(Number(metadata.stats?.nodes) > 0)) {
    return { ok: false, reason: 'empty-index', metadataPath };
  }
  const verifiedFileHashes = verifyFileHashes
    ? await verifyMetadataFileHashes(repository, metadata)
    : undefined;
  if (metadata.capabilities?.graph?.status !== 'available') {
    return { ok: false, reason: 'graph-unavailable', metadataPath };
  }
  if (metadata.capabilities?.fts?.status !== 'available') {
    return { ok: false, reason: 'fts-unavailable', metadataPath };
  }
  if (repository.embeddingsRequired && !(Number(metadata.stats?.embeddings) > 0)) {
    return { ok: false, reason: 'embeddings-missing', metadataPath };
  }
  if (repository.pdg && metadata.pdg?.hasCallSummary !== true) {
    return { ok: false, reason: 'pdg-capability-missing', metadataPath };
  }
  if (!(await exists(join(repository.gitRoot, '.gitnexus', 'lbug')))) {
    return { ok: false, reason: 'ladybug-database-missing', metadataPath };
  }
  const headResult = await runProcess('git', ['-C', repository.gitRoot, 'rev-parse', 'HEAD'], {
    cwd: repository.gitRoot,
    env: sanitizeGitEnvironment(),
    allowFailure: true,
    timeoutMs: 30_000,
  });
  const head = headResult.code === 0 ? headResult.stdout.trim() : null;
  if (head && metadata.lastCommit !== head) {
    return { ok: false, reason: 'stale', indexed: metadata.lastCommit, head, metadataPath };
  }
  if (requireWorktreeState) {
    const state = await readJson(join(context.repositoryStateDir, `${repository.id}.json`), null);
    if (!state) return { ok: false, reason: 'worktree-state-missing', metadataPath };
    if (state.policyDigest !== repositoryPolicyDigest(repository)) {
      return { ok: false, reason: 'policy-changed', metadataPath };
    }
    const fingerprint = await gitWorktreeFingerprint(repository);
    if (state.head !== head || state.fingerprint !== fingerprint) {
      return {
        ok: false,
        reason: 'worktree-changed-since-index',
        indexedHead: state.head,
        head,
        metadataPath,
      };
    }
  }
  if (requireOrchestratorMarker) {
    const marker = await readJson(join(repository.gitRoot, '.gitnexus', 'orchestrator.json'), null);
    if (!marker) return { ok: false, reason: 'orchestrator-marker-missing', metadataPath };
    if (marker.platform !== context.platform || marker.workspaceId !== context.workspaceId ||
        marker.repositoryId !== repository.id) {
      return { ok: false, reason: 'orchestrator-marker-mismatch', metadataPath, marker };
    }
    if (marker.policyDigest !== repositoryPolicyDigest(repository)) {
      return { ok: false, reason: 'policy-changed', metadataPath, marker };
    }
  }
  const registry = await readJson(join(context.gitnexusHome, 'registry.json'), []);
  const expected = normalizedIdentityPath(repository.gitRoot);
  const entry = Array.isArray(registry)
    ? registry.find((item) => item?.path && normalizedIdentityPath(item.path) === expected)
    : null;
  if (!entry) return { ok: false, reason: 'missing-registry-entry', metadataPath };
  const expectedStorage = normalizedIdentityPath(join(repository.gitRoot, '.gitnexus'));
  if (!entry.storagePath || normalizedIdentityPath(entry.storagePath) !== expectedStorage) {
    return { ok: false, reason: 'unsafe-registry-storage-path', metadataPath };
  }
  if (entry.name !== repository.alias) {
    return { ok: false, reason: 'registry-alias-mismatch', registryName: entry.name, metadataPath };
  }
  return {
    ok: true,
    metadataPath,
    indexed: metadata.lastCommit,
    stats: metadata.stats ?? {},
    registryName: entry.name,
    ...(verifiedFileHashes !== undefined ? { verifiedFileHashes } : {}),
  };
};

export const assertWorkspaceReadyForMcp = async (context, config) => {
  await assertRuntimeReady(context);
  await configuredDevice(context);
  const { effective } = await discoverRepositories({ context, config, persist: false });
  for (const repository of effective.repositories) {
    await assertSafeRepositoryStorage(repository);
    await assertRepositoryPlatformOwnership(context, repository, { requireMarker: true });
  }
  const registry = await inspectRegistryInventory(context, effective.repositories);
  if (!registry.ok) {
    throw new Error(
      `GitNexus registry does not match the workspace inventory: ${registry.errors.join('; ')}. ` +
      'Run index --all to reconcile it.',
    );
  }
  return effective.repositories.length;
};

export async function indexRepositories(
  context,
  config,
  { force = false, dryRun = false, target = null, adoptExisting = false } = {},
) {
  const discovery = dryRun
    ? await discoverRepositories({ context, config, persist: false })
    : await withLock(context, 'discovery', 'index discover', () =>
      discoverRepositories({ context, config, persist: true }));
  let repositories = discovery.effective.repositories;
  if (target) {
    const normalizedTarget = normalizeSlashes(target);
    repositories = repositories.filter((repository) =>
      repository.alias === target || repository.relativePath === normalizedTarget ||
      repository.id === target);
    if (repositories.length === 0) throw new Error(`No enabled repository matches ${target}.`);
  }
  if (dryRun) {
    return repositories.map((repository) => ({
      repository: repository.alias,
      command: 'analyze',
      indexOnly: true,
      adoptExisting,
      dryRun: true,
    }));
  }
  await assertRuntimeReady(context);
  return withLock(context, 'writer', `index${target ? ` ${target}` : ' --all'}`, async () => {
    await assertNoLiveMcp(context, 'Indexing');
    await syncIsolatedGitConfig(context, discovery.effective.repositories);
    const environment = await buildManagedEnvironment(context, config);
    const device = await configuredDevice(context);
    const results = [];
    for (const repository of repositories) {
      const result = await withRepositoryClaim(context, repository, async () => {
        await assertSafeRepositoryStorage(repository);
        const ownership = await assertRepositoryPlatformOwnership(context, repository, {
          allowAdoptExisting: adoptExisting,
        });
        await validateRepositoryRc(repository);
        const beforeFingerprint = await gitWorktreeFingerprint(repository);
        const args = [
          context.cliPath,
          'analyze',
          repository.gitRoot,
          '--index-only',
          '--name',
          repository.alias,
        ];
        if (repository.pdg) args.push('--pdg');
        if (repository.embeddings) args.push('--embeddings');
        if (repository.embeddings && repository.embeddingLimit !== undefined) {
          args.push(String(repository.embeddingLimit));
        }
        if (force) args.push('--force');
        args.push('--embedding-device', device);
        process.stderr.write(`\n[gitnexus-workspace] indexing ${repository.alias}\n`);
        await runProcess(process.execPath, args, {
          cwd: repository.gitRoot,
          env: environment,
          inherit: true,
        });
        const afterFingerprint = await gitWorktreeFingerprint(repository);
        if (beforeFingerprint !== afterFingerprint) {
          throw new Error(`Worktree changed while indexing ${repository.alias}; retry after edits settle.`);
        }
        const validation = await validateRepositoryIndex(context, repository, config, {
          requireWorktreeState: false,
          requireOrchestratorMarker: false,
          verifyFileHashes: true,
        });
        if (!validation.ok) {
          throw new Error(`Index validation failed for ${repository.alias}: ${validation.reason}`);
        }
        await writeJsonAtomic(join(context.repositoryStateDir, `${repository.id}.json`), {
          schemaVersion: 2,
          workspaceId: context.workspaceId,
          repositoryId: repository.id,
          alias: repository.alias,
          gitRoot: repository.gitRoot,
          head: validation.indexed,
          fingerprint: afterFingerprint,
          policyDigest: repositoryPolicyDigest(repository),
          recordedAt: new Date().toISOString(),
        });
        await writeJsonAtomic(join(repository.gitRoot, '.gitnexus', 'orchestrator.json'), {
          schemaVersion: 2,
          workspaceId: context.workspaceId,
          repositoryId: repository.id,
          platform: context.platform,
          policyDigest: repositoryPolicyDigest(repository),
          recordedAt: new Date().toISOString(),
        });
        return {
          repository: repository.alias,
          adoptedExisting: ownership.adopting,
          ...validation,
          worktreeFingerprint: afterFingerprint,
        };
      });
      results.push(result);
    }
    await reconcileRegistry(context, discovery.effective.repositories);
    return results;
  });
}

export async function workspaceStatus(context = createContext(), config = undefined) {
  const resolvedConfig = config ?? await loadWorkspaceConfig(context);
  const { discovered, effective } = await discoverRepositories({
    context,
    config: resolvedConfig,
    persist: false,
  });
  const runtime = await inspectRuntimeInstallation(context);
  const device = await readJson(context.devicePath, null);
  const repositories = [];
  for (const repository of discovered.repositories) {
    const validation = repository.eligible && repository.enabled
      ? await validateRepositoryIndex(context, repository, resolvedConfig)
      : { ok: false, reason: repository.eligible ? 'disabled' : 'ineligible' };
    repositories.push({
      alias: repository.alias,
      relativePath: repository.relativePath,
      ownership: repository.ownership,
      capability: repository.capability,
      classification: repository.classification,
      enabled: repository.enabled,
      eligible: repository.eligible,
      index: validation,
    });
  }
  const mcp = await inspectMcpRunRecords(context);
  return {
    workspaceRoot: context.workspaceRoot,
    workspaceId: context.workspaceId,
    platform: context.platform,
    node: process.version,
    runtime: {
      expected: GITNEXUS_VERSION,
      actual: runtime.actualVersion ?? 'not-installed',
      ready: runtime.ok,
      installation: runtime.installation,
      errors: runtime.errors,
      remediation: runtime.ok
        ? null
        : 'Run the user-level install-gitnexus-workspace installer install or repair command.',
    },
    device: device ?? { actual: 'not-configured' },
    mcp: {
      livePids: [...new Set(mcp.live.flatMap((record) => record.livePids))],
      remoteRecords: mcp.live.filter((record) => record.remote).map((record) => ({
        hostname: record.hostname,
        recordPath: record.recordPath,
        pids: record.pids,
      })),
      staleRecords: mcp.stale.map((record) => record.recordPath),
    },
    registry: await inspectRegistryInventory(context, effective.repositories),
    repositories,
    warnings: discovered.warnings,
  };
}

export { repositoryClaimPath };
