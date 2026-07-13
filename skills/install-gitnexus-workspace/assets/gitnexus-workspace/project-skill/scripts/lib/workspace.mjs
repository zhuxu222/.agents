import { createHash } from 'node:crypto';
import { lstat, opendir, realpath } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path';
import {
  createContext,
  exists,
  isPathInside,
  normalizeSlashes,
  normalizedIdentityPath,
  pathId,
  readJson,
  runProcess,
  sanitizeGitEnvironment,
  writeJsonAtomic,
} from './core.mjs';

export const DEFAULT_WORKSPACE_CONFIG = Object.freeze({
  schemaVersion: 2,
  runtime: {
    embeddingDevice: {
      windows: 'dml',
      ubuntu: 'cuda',
      fallback: 'cpu',
    },
  },
  repositories: {
    root: 'repos',
    recursive: true,
    followLinks: false,
    allowExternalGitCommonDir: false,
    excludeDirectoryNames: [
      '.git',
      '.gitnexus',
      '.workspace',
      'node_modules',
      '.venv',
      'dist',
      'build',
    ],
    defaultPolicy: {
      enabled: true,
      ownership: 'unassigned',
      capability: 'unclassified',
      pdg: 'auto',
      embeddings: 'auto',
    },
    rules: [],
  },
  search: { cjkSegmentation: 'bigram' },
});

export const MINIMAL_WORKSPACE_CONFIG = Object.freeze({
  schemaVersion: 2,
  repositories: { root: 'repos' },
});

const clone = (value) => JSON.parse(JSON.stringify(value));

const mergeConfig = (input) => {
  const defaults = clone(DEFAULT_WORKSPACE_CONFIG);
  return {
    ...defaults,
    ...input,
    runtime: {
      ...defaults.runtime,
      ...(input.runtime ?? {}),
      embeddingDevice: {
        ...defaults.runtime.embeddingDevice,
        ...(input.runtime?.embeddingDevice ?? {}),
      },
    },
    repositories: {
      ...defaults.repositories,
      ...(input.repositories ?? {}),
      defaultPolicy: {
        ...defaults.repositories.defaultPolicy,
        ...(input.repositories?.defaultPolicy ?? {}),
      },
      rules: input.repositories?.rules ?? defaults.repositories.rules,
    },
    search: { ...defaults.search, ...(input.search ?? {}) },
  };
};

const assertPolicyValue = (name, value) => {
  if (![true, false, 'auto'].includes(value)) {
    throw new Error(`workspace.json ${name} must be true, false, or "auto".`);
  }
};

const assertEmbeddingsPolicy = (name, value) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    assertPolicyValue(name, value);
    return;
  }
  const allowed = new Set(['windows', 'ubuntu']);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new Error(`workspace.json ${name}.${key} is not supported.`);
  }
  for (const platform of ['windows', 'ubuntu']) {
    if (!(platform in value) || typeof value[platform] !== 'object' ||
        value[platform] === null || Array.isArray(value[platform])) {
      throw new Error(`workspace.json ${name}.${platform} is required for a platform policy.`);
    }
    const platformPolicy = value[platform];
    for (const key of Object.keys(platformPolicy)) {
      if (!['enabled', 'limit'].includes(key)) {
        throw new Error(`workspace.json ${name}.${platform}.${key} is not supported.`);
      }
    }
    if (!('enabled' in platformPolicy)) {
      throw new Error(`workspace.json ${name}.${platform}.enabled is required.`);
    }
    assertPolicyValue(`${name}.${platform}.enabled`, platformPolicy.enabled);
    if (platformPolicy.limit !== undefined &&
        (!Number.isInteger(platformPolicy.limit) || platformPolicy.limit < 1)) {
      throw new Error(`workspace.json ${name}.${platform}.limit must be a positive integer.`);
    }
    if (platformPolicy.enabled === false && platformPolicy.limit !== undefined) {
      throw new Error(`workspace.json ${name}.${platform}.limit requires embeddings to be enabled.`);
    }
  }
};

export const validateWorkspaceConfig = (input) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('workspace.json must contain a JSON object.');
  }
  if (input.schemaVersion !== 2) {
    throw new Error(`Unsupported workspace schemaVersion: ${input.schemaVersion}`);
  }
  if (typeof input.repositories?.root !== 'string') {
    throw new Error('workspace.json requires repositories.root.');
  }
  if (input.repositories.root.includes('\\') ||
      input.repositories.root !== 'repos' ||
      isAbsolute(input.repositories.root)) {
    throw new Error('workspace.json repositories.root must be the portable relative path "repos".');
  }
  const config = mergeConfig(input);
  const device = config.runtime.embeddingDevice;
  if (!['auto', 'dml', 'cpu'].includes(device.windows)) {
    throw new Error('workspace.json runtime.embeddingDevice.windows must be "auto", "dml", or "cpu".');
  }
  if (!['auto', 'cuda', 'cpu'].includes(device.ubuntu)) {
    throw new Error('workspace.json runtime.embeddingDevice.ubuntu must be "auto", "cuda", or "cpu".');
  }
  if (device.fallback !== 'cpu') {
    throw new Error('workspace.json runtime.embeddingDevice.fallback must be "cpu".');
  }
  for (const key of ['recursive', 'followLinks', 'allowExternalGitCommonDir']) {
    if (typeof config.repositories[key] !== 'boolean') {
      throw new Error(`workspace.json repositories.${key} must be boolean.`);
    }
  }
  if (config.repositories.recursive !== true) {
    throw new Error('workspace.json repositories.recursive must remain true.');
  }
  if (!Array.isArray(config.repositories.excludeDirectoryNames) ||
      config.repositories.excludeDirectoryNames.some((name) =>
        typeof name !== 'string' || !name || name.includes('/') || name.includes('\\'))) {
    throw new Error('workspace.json repositories.excludeDirectoryNames must contain directory names.');
  }
  const policy = config.repositories.defaultPolicy;
  if (typeof policy.enabled !== 'boolean') {
    throw new Error('workspace.json repositories.defaultPolicy.enabled must be boolean.');
  }
  for (const key of ['ownership', 'capability']) {
    if (typeof policy[key] !== 'string' || !policy[key].trim()) {
      throw new Error(`workspace.json repositories.defaultPolicy.${key} must be a non-empty string.`);
    }
  }
  assertPolicyValue('repositories.defaultPolicy.pdg', policy.pdg);
  assertEmbeddingsPolicy('repositories.defaultPolicy.embeddings', policy.embeddings);
  if (!Array.isArray(config.repositories.rules)) {
    throw new Error('workspace.json repositories.rules must be an array.');
  }
  for (const [index, rule] of config.repositories.rules.entries()) {
    if (!rule || typeof rule !== 'object' || Array.isArray(rule) ||
        typeof rule.match !== 'string' || !rule.match) {
      throw new Error(`workspace.json repositories.rules[${index}].match is required.`);
    }
    if (rule.match.includes('\\') || isAbsolute(rule.match) || rule.match.includes('../')) {
      throw new Error(`workspace.json repositories.rules[${index}].match is not portable.`);
    }
    for (const key of ['ownership', 'capability', 'alias']) {
      if (rule[key] !== undefined && (typeof rule[key] !== 'string' || !rule[key].trim())) {
        throw new Error(`workspace.json repositories.rules[${index}].${key} must be a string.`);
      }
    }
    if (rule.enabled !== undefined && typeof rule.enabled !== 'boolean') {
      throw new Error(`workspace.json repositories.rules[${index}].enabled must be boolean.`);
    }
    if (rule.pdg !== undefined) {
      assertPolicyValue(`repositories.rules[${index}].pdg`, rule.pdg);
    }
    if (rule.embeddings !== undefined) {
      assertEmbeddingsPolicy(`repositories.rules[${index}].embeddings`, rule.embeddings);
    }
  }
  if (!['none', 'bigram'].includes(config.search.cjkSegmentation)) {
    throw new Error('workspace.json search.cjkSegmentation must be "none" or "bigram".');
  }
  return config;
};

export const loadWorkspaceConfig = async (context = createContext()) => {
  const input = await readJson(context.configPath);
  return validateWorkspaceConfig(input);
};

export const initializeWorkspace = async (context = createContext()) => {
  if (await exists(context.configPath)) {
    const config = await loadWorkspaceConfig(context);
    return { created: false, configPath: context.configPath, config };
  }
  const stored = clone(MINIMAL_WORKSPACE_CONFIG);
  await writeJsonAtomic(context.configPath, stored);
  return {
    created: true,
    configPath: context.configPath,
    config: validateWorkspaceConfig(stored),
  };
};

const gitCapture = async (cwd, args, allowFailure = false) => {
  const result = await runProcess('git', ['-C', cwd, ...args], {
    cwd,
    env: sanitizeGitEnvironment(),
    allowFailure,
    timeoutMs: 30_000,
  });
  return result.code === 0 ? result.stdout.trim() : null;
};

const markerType = async (candidate) => {
  try {
    const marker = await lstat(join(candidate, '.git'));
    if (marker.isDirectory() || marker.isFile()) return 'worktree';
    if (marker.isSymbolicLink()) return 'unsafe-git-link';
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  try {
    const [head, objects, refs] = await Promise.all([
      lstat(join(candidate, 'HEAD')),
      lstat(join(candidate, 'objects')),
      lstat(join(candidate, 'refs')),
    ]);
    if (head.isFile() && objects.isDirectory() && refs.isDirectory()) return 'bare';
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
  }
  return null;
};

const globToRegExp = (glob) => {
  let source = '^';
  const input = normalizeSlashes(glob);
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (character === '*') {
      if (input[index + 1] === '*') {
        source += '.*';
        index += 1;
      } else source += '[^/]*';
    } else if (character === '?') source += '[^/]';
    else source += character.replace(/[|\\{}()[\]^$+?.]/g, '\\$&');
  }
  return new RegExp(`${source}$`, process.platform === 'win32' ? 'i' : '');
};

const resolveFeaturePolicy = (value) => value === true || value === 'auto';

const SOURCE_EXTENSIONS = new Set([
  '.ada', '.adb', '.ads', '.agda', '.apex', '.awk', '.bash', '.c', '.cc',
  '.cbl', '.cob', '.cobol', '.copybook', '.cpp', '.cpy', '.cs', '.csh',
  '.cxx', '.dart', '.fish', '.fs', '.fsx', '.go', '.h', '.hh', '.hpp',
  '.hxx', '.java', '.jcl', '.job', '.js', '.jsx', '.kt', '.kts', '.lua',
  '.m', '.mjs', '.mm', '.mts', '.php', '.pl', '.pm', '.proc', '.proto',
  '.ps1', '.py', '.pyw', '.r', '.rb', '.rs', '.scala', '.sh', '.sol',
  '.swift', '.ts', '.tsx', '.vue', '.zig', '.zsh',
]);

const SOURCE_BASENAMES = new Set(['dockerfile', 'makefile', 'rakefile']);

const repositoryHasTrackedSource = async (gitRoot) => {
  const tracked = await gitCapture(gitRoot, ['ls-files', '-z'], true);
  if (!tracked) return false;
  return tracked.split('\0').filter(Boolean).some((path) => {
    const normalized = normalizeSlashes(path).toLowerCase();
    return SOURCE_EXTENSIONS.has(extname(normalized)) ||
      SOURCE_BASENAMES.has(basename(normalized));
  });
};

export const resolveEmbeddingsPolicy = (value, platform = process.platform) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {
      enabled: resolveFeaturePolicy(value),
      automatic: value === 'auto',
      required: value === true,
    };
  }
  const platformName = platform === 'win32' ? 'windows' : 'ubuntu';
  const selected = value[platformName];
  return {
    enabled: resolveFeaturePolicy(selected.enabled),
    automatic: selected.enabled === 'auto',
    required: selected.enabled === true,
    platform: platformName,
    ...(selected.limit !== undefined ? { limit: selected.limit } : {}),
  };
};

const classifyRepository = (relativePath, repositoriesConfig) => {
  const normalized = normalizeSlashes(relativePath);
  const policy = repositoriesConfig.defaultPolicy;
  const rule = repositoriesConfig.rules.find((candidate) =>
    globToRegExp(candidate.match).test(normalized));
  const effective = { ...policy, ...(rule ?? {}) };
  const embeddingPolicy = resolveEmbeddingsPolicy(effective.embeddings);
  const alias = normalizeSlashes(effective.alias ?? normalized);
  if (!alias || alias.startsWith('/') || alias.includes('\\') || alias.split('/').includes('..')) {
    throw new Error(`Repository alias is not portable: ${alias}`);
  }
  return {
    classification: rule ? 'configured' : 'unclassified',
    ownership: effective.ownership,
    capability: effective.capability,
    alias,
    enabled: effective.enabled,
    pdg: resolveFeaturePolicy(effective.pdg),
    pdgPolicy: effective.pdg,
    embeddings: embeddingPolicy.enabled,
    embeddingsPolicy: effective.embeddings,
    embeddingAutomatic: embeddingPolicy.automatic,
    embeddingsRequired: embeddingPolicy.required,
    ...(embeddingPolicy.platform ? { embeddingPlatform: embeddingPolicy.platform } : {}),
    ...(embeddingPolicy.limit !== undefined ? { embeddingLimit: embeddingPolicy.limit } : {}),
  };
};

const inspectRepository = async (candidate, context, config, scanRoot) => {
  const marker = await markerType(candidate);
  if (!marker) return null;
  if (marker === 'unsafe-git-link') {
    return { skipped: true, reason: 'git-metadata-link-not-allowed', path: candidate };
  }
  const bareRaw = await gitCapture(candidate, ['rev-parse', '--is-bare-repository'], true);
  const bare = marker === 'bare' || bareRaw === 'true';
  let gitRoot = candidate;
  if (!bare) {
    const top = await gitCapture(candidate, ['rev-parse', '--show-toplevel'], true);
    if (!top) return null;
    gitRoot = resolve(top);
  }
  const canonicalRoot = await realpath(gitRoot);
  if (!isPathInside(scanRoot, canonicalRoot)) {
    return { skipped: true, reason: 'git-root-outside-repositories-root', path: canonicalRoot };
  }
  const commonRaw = await gitCapture(canonicalRoot, ['rev-parse', '--git-common-dir'], true);
  const commonDir = commonRaw
    ? await realpath(isAbsolute(commonRaw) ? commonRaw : resolve(canonicalRoot, commonRaw))
    : null;
  const externalCommonDir = Boolean(commonDir && !isPathInside(context.workspaceRoot, commonDir));
  const relativePath = normalizeSlashes(relative(context.workspaceRoot, canonicalRoot));
  const classification = classifyRepository(relativePath, config.repositories);
  const needsSourceDetection = classification.pdgPolicy === 'auto' ||
    classification.embeddingAutomatic;
  const trackedSource = needsSourceDetection
    ? await repositoryHasTrackedSource(canonicalRoot)
    : undefined;
  if (classification.pdgPolicy === 'auto') classification.pdg = trackedSource;
  if (classification.embeddingAutomatic) classification.embeddings = trackedSource;
  return {
    id: pathId(canonicalRoot),
    relativePath,
    gitRoot: canonicalRoot,
    gitCommonDir: commonDir,
    head: await gitCapture(canonicalRoot, ['rev-parse', 'HEAD'], true),
    branch: await gitCapture(canonicalRoot, ['symbolic-ref', '--short', '-q', 'HEAD'], true),
    bare,
    externalGitCommonDir: externalCommonDir,
    eligible: !bare && (!externalCommonDir ||
      config.repositories.allowExternalGitCommonDir === true),
    ...classification,
    ...(trackedSource !== undefined ? { trackedSource } : {}),
  };
};

export async function discoverRepositories({
  context = createContext(),
  config,
  persist = true,
} = {}) {
  const resolvedConfig = config ?? await loadWorkspaceConfig(context);
  const configuredRoot = resolvedConfig.repositories.root;
  const scanPath = resolve(context.workspaceRoot, configuredRoot);
  if (!isPathInside(context.workspaceRoot, scanPath)) {
    throw new Error(`Repository root escapes the workspace: ${configuredRoot}`);
  }
  const warnings = [];
  const repositories = new Map();
  if (await exists(scanPath)) {
    const scanRoot = await realpath(scanPath);
    if (!isPathInside(context.workspaceRoot, scanRoot)) {
      throw new Error(`Repository root resolves outside the workspace: ${configuredRoot}`);
    }
    const excluded = new Set(resolvedConfig.repositories.excludeDirectoryNames.map((name) =>
      process.platform === 'win32' ? name.toLowerCase() : name));
    const stack = [scanRoot];
    const visited = new Set();
    while (stack.length > 0) {
      const candidate = stack.pop();
      let canonical;
      try {
        canonical = await realpath(candidate);
      } catch (error) {
        warnings.push({ path: candidate, reason: `realpath: ${error.message}` });
        continue;
      }
      const identity = normalizedIdentityPath(canonical);
      if (visited.has(identity)) continue;
      visited.add(identity);
      if (!isPathInside(scanRoot, canonical)) {
        warnings.push({ path: canonical, reason: 'path-escape' });
        continue;
      }
      let inspected;
      try {
        inspected = await inspectRepository(canonical, context, resolvedConfig, scanRoot);
        if (inspected?.skipped) warnings.push(inspected);
        else if (inspected) repositories.set(normalizedIdentityPath(inspected.gitRoot), inspected);
      } catch (error) {
        warnings.push({ path: canonical, reason: `inspect: ${error.message}` });
      }
      if (inspected?.bare) continue;
      let directory;
      try {
        directory = await opendir(canonical);
      } catch (error) {
        warnings.push({ path: canonical, reason: `opendir: ${error.message}` });
        continue;
      }
      for await (const entry of directory) {
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
        const name = process.platform === 'win32' ? entry.name.toLowerCase() : entry.name;
        if (excluded.has(name)) continue;
        const child = join(canonical, entry.name);
        if (entry.isSymbolicLink()) {
          if (!resolvedConfig.repositories.followLinks) continue;
          const target = await realpath(child).catch(() => null);
          if (!target || !isPathInside(scanRoot, target)) {
            warnings.push({ path: child, reason: 'link-target-outside-repositories-root' });
            continue;
          }
        }
        stack.push(child);
      }
    }
  } else {
    warnings.push({ path: configuredRoot, reason: 'missing-repositories-root' });
  }
  const sorted = [...repositories.values()].sort((left, right) =>
    left.relativePath.localeCompare(right.relativePath, 'en', { sensitivity: 'base' }));
  const aliases = new Map();
  for (const repository of sorted.filter((item) => item.enabled && item.eligible)) {
    const key = repository.alias.toLocaleLowerCase('en-US');
    const prior = aliases.get(key);
    if (prior) {
      throw new Error(`Duplicate alias ${repository.alias}: ${prior} and ${repository.relativePath}`);
    }
    aliases.set(key, repository.relativePath);
  }
  const generatedAt = new Date().toISOString();
  const discovered = {
    schemaVersion: 2,
    generatedAt,
    workspaceId: context.workspaceId,
    workspaceRoot: context.workspaceRoot,
    repositoryRoot: configuredRoot,
    platform: context.platform,
    repositories: sorted,
    warnings,
  };
  const effective = {
    schemaVersion: 2,
    generatedAt,
    workspaceId: context.workspaceId,
    repositories: sorted.filter((repository) => repository.eligible && repository.enabled),
  };
  if (persist) {
    await writeJsonAtomic(context.discoveredPath, discovered);
    await writeJsonAtomic(context.effectivePath, effective);
  }
  return { discovered, effective };
}

export const inventoryDigest = (inventory) => createHash('sha256')
  .update(JSON.stringify(inventory.repositories.map((repository) => ({
    id: repository.id,
    alias: repository.alias,
    head: repository.head,
    enabled: repository.enabled,
    pdg: repository.pdg,
    embeddings: repository.embeddings,
    embeddingLimit: repository.embeddingLimit ?? null,
  }))))
  .digest('hex');
