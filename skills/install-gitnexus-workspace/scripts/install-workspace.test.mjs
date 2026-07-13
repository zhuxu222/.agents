import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  exists,
  parseFileManifest,
  verifyManifest,
} from './lib/core.mjs';
import {
  deployProjectSkill,
  ensureWorkspaceConfig,
  publishUserRoot,
  verifyStaticSkill,
} from './lib/deployment.mjs';
import {
  GITNEXUS_VERSION,
  LBUG_MAX_DB_SIZE,
  createRuntimeContext,
  installRuntime,
  provisionFtsExtension,
  resolveNpmCli,
} from './lib/runtime.mjs';

const hash = (value) => createHash('sha256').update(value).digest('hex');

const temporary = async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gitnexus-installer-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
};

test('manifest verification rejects unlisted and non-portable files', async (t) => {
  const root = await temporary(t);
  await writeFile(join(root, 'a.txt'), 'a');
  await verifyManifest(root, { schemaVersion: 1, files: { 'a.txt': hash('a') } });
  await writeFile(join(root, 'extra.txt'), 'extra');
  await assert.rejects(
    verifyManifest(root, { schemaVersion: 1, files: { 'a.txt': hash('a') } }),
    /unmanifested/,
  );
  assert.throws(
    () => parseFileManifest({ schemaVersion: 1, files: { '../escape': hash('x') } }),
    /portable/,
  );
});

test('user publisher replaces only its managed Skill and preserves siblings', async (t) => {
  const root = await temporary(t);
  const source = join(root, 'source');
  const target = join(root, 'home', '.agents');
  const relative = 'skills/install-gitnexus-workspace/SKILL.md';
  await mkdir(join(source, 'skills', 'install-gitnexus-workspace'), { recursive: true });
  await writeFile(join(source, ...relative.split('/')), 'managed');
  const manifestPath = join(source, 'user-root-manifest.json');
  await writeFile(manifestPath, JSON.stringify({ schemaVersion: 1, files: { [relative]: hash('managed') } }));
  await mkdir(join(target, 'skills', 'other-skill'), { recursive: true });
  await writeFile(join(target, 'skills', 'other-skill', 'SKILL.md'), 'preserve');

  const dryRun = await publishUserRoot({ sourceRoot: source, manifestPath, targetAgentsRoot: target, dryRun: true });
  assert.equal(dryRun.dryRun, true);
  await publishUserRoot({ sourceRoot: source, manifestPath, targetAgentsRoot: target });
  assert.equal(await readFile(join(target, ...relative.split('/')), 'utf8'), 'managed');
  assert.equal(await readFile(join(target, 'skills', 'other-skill', 'SKILL.md'), 'utf8'), 'preserve');
  const unchanged = await publishUserRoot({ sourceRoot: source, manifestPath, targetAgentsRoot: target });
  assert.equal(unchanged.changed, false);
  const state = JSON.parse(await readFile(join(target, '.managed', 'install-gitnexus-workspace.json'), 'utf8'));
  assert.deepEqual(state.files, { 'SKILL.md': hash('managed') });
  await writeFile(join(target, ...relative.split('/')), 'drifted');
  await assert.rejects(
    publishUserRoot({ sourceRoot: source, manifestPath, targetAgentsRoot: target }),
    /Managed user Skill drifted/,
  );
});

test('project deployment validates manifest and atomically adopts with force', async (t) => {
  const root = await temporary(t);
  const source = join(root, 'payload');
  const workspace = join(root, 'workspace');
  await mkdir(join(source, 'package'), { recursive: true });
  await mkdir(workspace, { recursive: true });
  await writeFile(join(source, 'SKILL.md'), 'project');
  await writeFile(join(source, 'package', 'bundle-manifest.json'), JSON.stringify({
    schemaVersion: 1,
    bundleVersion: 'test',
    gitnexusVersion: GITNEXUS_VERSION,
    files: { 'SKILL.md': hash('project') },
  }));
  assert.equal((await verifyStaticSkill(source)).bundleVersion, 'test');
  await deployProjectSkill({ source, workspaceRoot: workspace, force: true });
  assert.equal(
    await readFile(join(workspace, '.agents', 'skills', 'gitnexus-workspace', 'SKILL.md'), 'utf8'),
    'project',
  );
});

test('workspace configuration accepts only schema 2 with the fixed repos root', async (t) => {
  const root = await temporary(t);
  const defaultsPath = join(root, 'defaults.json');
  const configPath = join(root, 'workspace.json');
  await writeFile(defaultsPath, JSON.stringify({
    schemaVersion: 2,
    repositories: { root: 'repos' },
  }));
  await writeFile(configPath, JSON.stringify({
    schemaVersion: 1,
    discovery: { roots: ['repos'] },
  }));
  await assert.rejects(
    ensureWorkspaceConfig({ defaultsPath, configPath }),
    /migrate it explicitly to schemaVersion 2/,
  );

  await rm(configPath, { force: true });
  const created = await ensureWorkspaceConfig({ defaultsPath, configPath });
  assert.equal(created.created, true);
  assert.deepEqual(JSON.parse(await readFile(configPath, 'utf8')), {
    schemaVersion: 2,
    repositories: { root: 'repos' },
  });
});

test('runtime context is workspace-local and npm belongs to active Node', async (t) => {
  const root = await temporary(t);
  const context = createRuntimeContext(root);
  assert.match(context.runtimeRoot.replaceAll('\\', '/'), /\.workspace\/gitnexus\/platforms\/.+\/runtime\/gitnexus-1\.6\.9$/);
  const npm = await resolveNpmCli();
  assert.match(npm.version, /^\d+\.\d+\.\d+/);
});

test('runtime dry-run never executes a preexisting workspace CLI', async (t) => {
  const root = await temporary(t);
  const context = createRuntimeContext(root);
  const packageRoot = join(root, 'payload');
  const packagePath = join(context.runtimeRoot, 'node_modules', 'gitnexus', 'package.json');
  const sentinel = join(root, 'executed.txt');
  await mkdir(join(context.runtimeRoot, 'node_modules', 'gitnexus', 'dist', 'cli'), { recursive: true });
  await mkdir(packageRoot, { recursive: true });
  await writeFile(packagePath, JSON.stringify({ version: GITNEXUS_VERSION }));
  await writeFile(context.cliPath, `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(sentinel)}, 'executed');`);
  await writeFile(join(context.runtimeRoot, 'package-lock.json'), '{}');
  await writeFile(join(packageRoot, 'package.json'), JSON.stringify({ dependencies: { gitnexus: GITNEXUS_VERSION } }));
  await writeFile(join(packageRoot, 'package-lock.json'), '{}');
  const result = await installRuntime({
    context,
    config: { runtime: { embeddingDevice: { windows: 'cpu', ubuntu: 'cpu', fallback: 'cpu' } } },
    packageRoot,
    dryRun: true,
  });
  assert.equal(result.dryRun, true);
  assert.equal(await exists(sentinel), false);
});

test('FTS provisioning installs once and proves LOAD-only availability', async (t) => {
  const root = await temporary(t);
  const runtimeRoot = join(root, 'runtime');
  const script = join(runtimeRoot, 'node_modules', 'gitnexus', 'scripts', 'install-duckdb-extension.mjs');
  const marker = join(root, 'fts-installed.txt');
  const calls = join(root, 'fts-calls.jsonl');
  await mkdir(join(runtimeRoot, 'node_modules', 'gitnexus', 'scripts'), { recursive: true });
  await writeFile(script, `
    import { appendFile, access, writeFile } from 'node:fs/promises';
    const verifyOnly = process.argv.includes('--verify-only');
    await appendFile(process.env.FTS_TEST_CALLS, JSON.stringify({
      args: process.argv.slice(2),
      mode: process.env.GITNEXUS_LBUG_EXTENSION_INSTALL,
      maxDbSize: process.env.GITNEXUS_LBUG_MAX_DB_SIZE,
    }) + '\\n');
    if (verifyOnly) {
      try { await access(process.env.FTS_TEST_MARKER); }
      catch { process.exitCode = 7; }
    } else {
      await writeFile(process.env.FTS_TEST_MARKER, 'installed');
    }
  `);
  const env = {
    ...process.env,
    FTS_TEST_MARKER: marker,
    FTS_TEST_CALLS: calls,
    GITNEXUS_LBUG_EXTENSION_INSTALL: 'auto',
  };

  const installed = await provisionFtsExtension({ runtimeRoot, workspaceRoot: root, env });
  assert.equal(installed.changed, true);
  assert.equal(installed.verified, true);
  const reused = await provisionFtsExtension({ runtimeRoot, workspaceRoot: root, env });
  assert.equal(reused.changed, false);

  const records = (await readFile(calls, 'utf8')).trim().split(/\r?\n/).map(JSON.parse);
  assert.deepEqual(records.map((record) => record.mode), ['load-only', 'auto', 'load-only', 'load-only']);
  assert.ok(records.every((record) => record.args[0] === 'fts'));
  assert.ok(records.every((record) => record.args[1] === String(LBUG_MAX_DB_SIZE)));
  assert.deepEqual(records.map((record) => record.args.includes('--verify-only')), [true, false, true, true]);
});

test('offline FTS provisioning verifies but never attempts installation', async (t) => {
  const root = await temporary(t);
  const runtimeRoot = join(root, 'runtime');
  const script = join(runtimeRoot, 'node_modules', 'gitnexus', 'scripts', 'install-duckdb-extension.mjs');
  const calls = join(root, 'fts-calls.txt');
  await mkdir(join(runtimeRoot, 'node_modules', 'gitnexus', 'scripts'), { recursive: true });
  await writeFile(script, `
    import { appendFile } from 'node:fs/promises';
    await appendFile(process.env.FTS_TEST_CALLS, process.argv.slice(2).join(' ') + '\\n');
    process.exitCode = 7;
  `);
  await assert.rejects(
    provisionFtsExtension({
      runtimeRoot,
      workspaceRoot: root,
      env: { ...process.env, FTS_TEST_CALLS: calls },
      allowInstall: false,
    }),
    /network\.offline forbids installation/,
  );
  const records = (await readFile(calls, 'utf8')).trim().split(/\r?\n/);
  assert.equal(records.length, 1);
  assert.match(records[0], /--verify-only/);
});
