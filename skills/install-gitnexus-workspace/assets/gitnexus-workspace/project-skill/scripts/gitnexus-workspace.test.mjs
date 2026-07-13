import assert from 'node:assert/strict';
import {
  access,
  mkdtemp,
  mkdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  GITNEXUS_VERSION,
  READ_ONLY_MCP_TOOLS,
  assertRuntimeReady,
  createContext,
  inspectProcessIdentity,
  recordedMcpIdentityIsLive,
  recordedMcpPidIsLive,
  runProcess,
  withLock,
} from './lib/core.mjs';
import {
  DEFAULT_WORKSPACE_CONFIG,
  MINIMAL_WORKSPACE_CONFIG,
  discoverRepositories,
  initializeWorkspace,
  loadWorkspaceConfig,
  resolveEmbeddingsPolicy,
  validateWorkspaceConfig,
} from './lib/workspace.mjs';
import { indexRepositories, workspaceStatus } from './lib/indexing.mjs';
import { configureCodex, createMcpFrameDecoder, encodeMcpMessage } from './lib/mcp.mjs';

const makeWorkspace = async (prefix) => {
  const root = await mkdtemp(join(tmpdir(), prefix));
  await mkdir(join(root, 'repos'), { recursive: true });
  return root;
};

const gitInit = async (path, bare = false) => {
  await mkdir(dirname(path), { recursive: true });
  await runProcess('git', ['init', ...(bare ? ['--bare'] : []), path], {
    cwd: dirname(path),
    timeoutMs: 30_000,
  });
};

test('minimal schema expands to recursive neutral defaults', () => {
  const config = validateWorkspaceConfig({
    schemaVersion: 2,
    repositories: { root: 'repos' },
  });
  assert.equal(config.repositories.recursive, true);
  assert.equal(config.repositories.defaultPolicy.enabled, true);
  assert.equal(config.repositories.defaultPolicy.ownership, 'unassigned');
  assert.equal(config.repositories.defaultPolicy.capability, 'unclassified');
  assert.equal(config.repositories.rules.length, 0);
  assert.equal(config.search.cjkSegmentation, 'bigram');
});

test('repository root is fixed to portable repos', () => {
  for (const root of ['../repos', 'other', 'repos\\nested', '/repos']) {
    assert.throws(
      () => validateWorkspaceConfig({ schemaVersion: 2, repositories: { root } }),
      /repositories\.root/,
    );
  }
});

test('embedding policy resolves Windows and Ubuntu independently with limits', () => {
  const policy = {
    windows: { enabled: false },
    ubuntu: { enabled: true, limit: 300000 },
  };
  assert.deepEqual(resolveEmbeddingsPolicy(policy, 'win32'), {
    enabled: false,
    automatic: false,
    required: false,
    platform: 'windows',
  });
  assert.deepEqual(resolveEmbeddingsPolicy(policy, 'linux'), {
    enabled: true,
    automatic: false,
    required: true,
    platform: 'ubuntu',
    limit: 300000,
  });
  assert.throws(() => validateWorkspaceConfig({
    schemaVersion: 2,
    repositories: {
      root: 'repos',
      rules: [{ match: 'repos/a', embeddings: { windows: { enabled: false } } }],
    },
  }), /ubuntu/);
});

test('MCP liveness binds PID to birth identity and fails closed when ambiguous', async () => {
  const identity = await inspectProcessIdentity(process.pid);
  assert.match(identity.name, /^node(?:\.exe)?$/i);
  assert.ok(identity.birthId);
  const record = {
    pid: process.pid,
    launcherPid: process.pid,
    launcherBirthId: identity.birthId,
  };
  assert.equal(await recordedMcpPidIsLive(record, process.pid), true);
  assert.equal(recordedMcpIdentityIsLive(
    { ...record, launcherBirthId: `${identity.birthId}-reused` },
    process.pid,
    identity,
  ), false);
  assert.equal(recordedMcpIdentityIsLive(record, process.pid, {
    name: 'Code',
    birthId: identity.birthId,
  }), false);
  assert.equal(recordedMcpIdentityIsLive(record, process.pid, {
    name: null,
    birthId: null,
  }), true);
});

test('init creates configuration once and preserves existing policy', async () => {
  const root = await makeWorkspace('gitnexus-init-');
  try {
    const context = createContext(root);
    const first = await initializeWorkspace(context);
    assert.equal(first.created, true);
    const stored = JSON.parse(await readFile(context.configPath, 'utf8'));
    assert.deepEqual(stored, MINIMAL_WORKSPACE_CONFIG);
    assert.deepEqual(first.config, DEFAULT_WORKSPACE_CONFIG);
    stored.repositories.rules = [{ match: 'repos/a', enabled: false }];
    await writeFile(context.configPath, `${JSON.stringify(stored, null, 2)}\n`, 'utf8');
    const second = await initializeWorkspace(context);
    assert.equal(second.created, false);
    assert.equal((await loadWorkspaceConfig(context)).repositories.rules.length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('discovery persists inventory without rewriting minimal workspace policy', async () => {
  const root = await makeWorkspace('gitnexus-policy-boundary-');
  try {
    const context = createContext(root);
    await initializeWorkspace(context);
    await gitInit(join(root, 'repos', 'team', 'service'));
    const before = await readFile(context.configPath, 'utf8');
    const result = await discoverRepositories({ context, persist: true });
    const after = await readFile(context.configPath, 'utf8');
    assert.equal(after, before);
    assert.deepEqual(result.effective.repositories.map((repository) => repository.alias), [
      'repos/team/service',
    ]);
    assert.equal(result.effective.repositories[0].enabled, true);
    assert.equal(result.effective.repositories[0].classification, 'unclassified');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('recursive discovery finds nested and bare repositories with stable full-path aliases', async () => {
  const root = await makeWorkspace('gitnexus-discovery-');
  try {
    await gitInit(join(root, 'repos', 'outer'));
    await gitInit(join(root, 'repos', 'outer', 'vendor', 'inner'));
    await gitInit(join(root, 'repos', 'archive.git'), true);
    await gitInit(join(root, 'repos', 'outer', 'node_modules', 'ignored'));
    const context = createContext(root);
    const config = validateWorkspaceConfig({ schemaVersion: 2, repositories: { root: 'repos' } });
    const result = await discoverRepositories({ context, config, persist: false });
    assert.deepEqual(result.discovered.repositories.map((repository) => repository.relativePath), [
      'repos/archive.git',
      'repos/outer',
      'repos/outer/vendor/inner',
    ]);
    const outer = result.effective.repositories.find((repository) =>
      repository.relativePath === 'repos/outer');
    assert.equal(outer.alias, 'repos/outer');
    assert.equal(outer.ownership, 'unassigned');
    assert.equal(outer.capability, 'unclassified');
    assert.equal(outer.classification, 'unclassified');
    assert.equal(outer.enabled, true);
    assert.equal(result.discovered.repositories[0].bare, true);
    assert.equal(result.discovered.repositories[0].eligible, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('auto features enable only when a repository tracks source code', async () => {
  const root = await makeWorkspace('gitnexus-auto-features-');
  try {
    const docs = join(root, 'repos', 'docs-only');
    const code = join(root, 'repos', 'code');
    await gitInit(docs);
    await gitInit(code);
    await writeFile(join(docs, 'README.md'), '# Documentation\n', 'utf8');
    await writeFile(join(code, 'main.py'), 'def main():\n    return 0\n', 'utf8');
    await runProcess('git', ['-C', docs, 'add', 'README.md']);
    await runProcess('git', ['-C', code, 'add', 'main.py']);
    const config = validateWorkspaceConfig(MINIMAL_WORKSPACE_CONFIG);
    const { effective } = await discoverRepositories({
      context: createContext(root),
      config,
      persist: false,
    });
    const docsRepository = effective.repositories.find((repository) =>
      repository.relativePath === 'repos/docs-only');
    const codeRepository = effective.repositories.find((repository) =>
      repository.relativePath === 'repos/code');
    assert.equal(docsRepository.trackedSource, false);
    assert.equal(docsRepository.pdg, false);
    assert.equal(docsRepository.embeddings, false);
    assert.equal(docsRepository.embeddingsRequired, false);
    assert.equal(codeRepository.trackedSource, true);
    assert.equal(codeRepository.pdg, true);
    assert.equal(codeRepository.embeddings, true);
    assert.equal(codeRepository.embeddingsRequired, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('first matching rule overlays ownership and function without requiring alias', async () => {
  const root = await makeWorkspace('gitnexus-rules-');
  try {
    await gitInit(join(root, 'repos', 'platform', 'api'));
    const config = validateWorkspaceConfig({
      schemaVersion: 2,
      repositories: {
        root: 'repos',
        rules: [{
          match: 'repos/platform/**',
          ownership: 'platform',
          capability: 'service',
          embeddings: false,
        }],
      },
    });
    const result = await discoverRepositories({ context: createContext(root), config, persist: false });
    const repository = result.effective.repositories[0];
    assert.equal(repository.alias, 'repos/platform/api');
    assert.equal(repository.ownership, 'platform');
    assert.equal(repository.capability, 'service');
    assert.equal(repository.embeddings, false);
    assert.equal(repository.classification, 'configured');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('configured aliases remain unique without case sensitivity', async () => {
  const root = await makeWorkspace('gitnexus-alias-');
  try {
    await gitInit(join(root, 'repos', 'a'));
    await gitInit(join(root, 'repos', 'b'));
    const config = validateWorkspaceConfig({
      schemaVersion: 2,
      repositories: {
        root: 'repos',
        rules: [
          { match: 'repos/a', alias: 'Team/API' },
          { match: 'repos/b', alias: 'team/api' },
        ],
      },
    });
    await assert.rejects(
      discoverRepositories({ context: createContext(root), config, persist: false }),
      /Duplicate alias/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('dry-run index plan is index-only and does not require runtime', async () => {
  const root = await makeWorkspace('gitnexus-plan-');
  try {
    await gitInit(join(root, 'repos', 'a'));
    const context = createContext(root);
    const config = validateWorkspaceConfig({ schemaVersion: 2, repositories: { root: 'repos' } });
    const plan = await indexRepositories(context, config, { dryRun: true });
    assert.deepEqual(plan.map((item) => ({ command: item.command, indexOnly: item.indexOnly })), [
      { command: 'analyze', indexOnly: true },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('runtime absence fails with user installer remediation and never mutates state', async () => {
  const root = await makeWorkspace('gitnexus-runtime-');
  try {
    const context = createContext(root);
    await assert.rejects(assertRuntimeReady(context), /user-level install-gitnexus-workspace/);
    await assert.rejects(access(context.runtimeRoot), { code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('status reports missing installer-owned runtime without failing discovery', async () => {
  const root = await makeWorkspace('gitnexus-status-');
  try {
    const context = createContext(root);
    const config = validateWorkspaceConfig({ schemaVersion: 2, repositories: { root: 'repos' } });
    const status = await workspaceStatus(context, config);
    assert.equal(status.runtime.ready, false);
    assert.match(status.runtime.remediation, /user-level install-gitnexus-workspace/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('status never executes a preexisting workspace CLI', async () => {
  const root = await makeWorkspace('gitnexus-untrusted-runtime-');
  try {
    const context = createContext(root);
    const packagePath = join(context.runtimeRoot, 'node_modules', 'gitnexus', 'package.json');
    const sentinel = join(root, 'executed.txt');
    await mkdir(dirname(context.cliPath), { recursive: true });
    await writeFile(packagePath, JSON.stringify({ version: GITNEXUS_VERSION }));
    await writeFile(context.cliPath, `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(sentinel)}, 'executed');`);
    const config = validateWorkspaceConfig({ schemaVersion: 2, repositories: { root: 'repos' } });
    const status = await workspaceStatus(context, config);
    assert.equal(status.runtime.ready, false);
    await assert.rejects(access(sentinel), { code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Codex configuration is idempotent, preserves settings, and lists only read-only tools', async () => {
  const root = await makeWorkspace('gitnexus-config-');
  try {
    const context = createContext(root);
    await mkdir(join(root, '.codex'), { recursive: true });
    const configPath = join(root, '.codex', 'config.toml');
    await writeFile(configPath, 'model = "gpt-5"\n', 'utf8');
    const first = await configureCodex(context);
    assert.equal(first.changed, true);
    const once = await readFile(configPath, 'utf8');
    assert.match(once, /model = "gpt-5"/);
    assert.match(once, /--workspace/);
    for (const tool of READ_ONLY_MCP_TOOLS) assert.match(once, new RegExp(`"${tool}"`));
    assert.doesNotMatch(once, /"cypher"|"rename"|"group_sync"/);
    const beforeSecondRun = (await stat(configPath)).mtimeMs;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 25));
    const second = await configureCodex(context);
    assert.equal(second.changed, false);
    assert.equal(await readFile(configPath, 'utf8'), once);
    assert.equal((await stat(configPath)).mtimeMs, beforeSecondRun);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('writer lock is exclusive and removed after the action', async () => {
  const root = await makeWorkspace('gitnexus-lock-');
  try {
    const context = createContext(root);
    await withLock(context, 'writer', 'outer', async () => {
      await assert.rejects(
        withLock(context, 'writer', 'inner', async () => {}),
        /writer lock is held/,
      );
    });
    await withLock(context, 'writer', 'after-release', async () => {});
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('MCP framing accepts Content-Length and NDJSON while allowlist excludes raw mutation surfaces', () => {
  const messages = [];
  const decoder = createMcpFrameDecoder((message) => messages.push(message), (error) => {
    throw error;
  });
  const first = encodeMcpMessage({ jsonrpc: '2.0', id: 1, result: {} });
  decoder.push(first.slice(0, 12));
  decoder.push(first.slice(12));
  decoder.push(encodeMcpMessage({ jsonrpc: '2.0', id: 2, result: {} }, 'ndjson'));
  assert.deepEqual(messages.map((message) => message.id), [1, 2]);
  assert.equal(READ_ONLY_MCP_TOOLS.includes('cypher'), false);
  assert.equal(READ_ONLY_MCP_TOOLS.includes('rename'), false);
  assert.equal(READ_ONLY_MCP_TOOLS.includes('group_sync'), false);
});

test('project scripts have no network or package-manager execution implementation', async () => {
  const scriptRoot = dirname(new URL(import.meta.url).pathname.replace(/^\/(.:)/, '$1'));
  const files = [
    'gitnexus-workspace.mjs',
    'mcp-launcher.mjs',
    'lib/core.mjs',
    'lib/workspace.mjs',
    'lib/indexing.mjs',
    'lib/mcp.mjs',
    'lib/recovery.mjs',
  ];
  const source = (await Promise.all(files.map((file) =>
    readFile(join(scriptRoot, ...file.split('/')), 'utf8')))).join('\n');
  assert.doesNotMatch(source, /from ['"]node:https?['"]|\bfetch\s*\(|\bexec\s*\(/);
  assert.doesNotMatch(source, /['"](?:npm|npx)['"]\s*,\s*\[/);
  assert.doesNotMatch(source, /function\s+(?:install|download)|installRuntime|probeEmbedding/);
});
