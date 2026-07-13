#!/usr/bin/env node

import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lstat, readFile, realpath, rm } from 'node:fs/promises';
import {
  assertNoSymlinkPath,
  exists,
  parseArgs,
  printResult,
  readJson,
  sha256File,
  writeJsonAtomic,
  writeTextAtomic,
} from './lib/core.mjs';
import {
  deployProjectSkill,
  ensureWorkspaceConfig,
  verifyStaticSkill,
} from './lib/deployment.mjs';
import {
  GITNEXUS_VERSION,
  assertNoLiveMcp,
  assertSupportedHost,
  createRuntimeContext,
  installRuntime,
  probeEmbedding,
  runtimeDoctor,
  withInstallerLock,
} from './lib/runtime.mjs';
import { validateWorkspaceConfig } from '../assets/gitnexus-workspace/project-skill/scripts/lib/workspace.mjs';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const skillRoot = resolve(scriptDir, '..');
const assetsRoot = join(skillRoot, 'assets', 'gitnexus-workspace');
const projectSkillSource = join(assetsRoot, 'project-skill');
const defaultsPath = join(assetsRoot, 'defaults', 'workspace.json');
const runtimePackageRoot = join(assetsRoot, 'runtime');
const probePath = join(scriptDir, 'probe-embedding.mjs');
const commands = ['install', 'update', 'repair', 'doctor', 'uninstall'];
const MCP_BEGIN = '# BEGIN gitnexus-workspace managed';
const MCP_END = '# END gitnexus-workspace managed';

const usage = () => process.stdout.write(
  `Usage: node install-workspace.mjs <${commands.join('|')}> [--workspace <path>] [--dry-run] [--force] [--keep-runtime] [--json]\n` +
  'This installer deploys and maintains the isolated runtime; it never discovers or indexes repositories.\n',
);

const canonicalWorkspace = async (input) => {
  const requested = resolve(input);
  const info = await lstat(requested).catch(() => null);
  if (!info?.isDirectory() || info.isSymbolicLink()) throw new Error(`Workspace must be a real directory: ${requested}`);
  return realpath(requested);
};

const isManagedState = (state, workspaceRoot) =>
  state?.schemaVersion === 1 &&
  state?.manager === 'install-gitnexus-workspace' &&
  resolve(state.workspaceRoot ?? '') === resolve(workspaceRoot);

const removeManagedMcpBlock = async (workspaceRoot, dryRun) => {
  const path = join(workspaceRoot, '.codex', 'config.toml');
  if (!(await exists(path))) return { changed: false, path };
  const content = await readFile(path, 'utf8');
  const start = content.indexOf(MCP_BEGIN);
  const end = content.indexOf(MCP_END);
  if (start < 0 && end < 0) return { changed: false, path };
  if (start < 0 || end < start) throw new Error(`Malformed managed MCP block in ${path}`);
  const after = end + MCP_END.length;
  const next = `${content.slice(0, start).trimEnd()}\n${content.slice(after).trimStart()}`.trim();
  if (!dryRun) await writeTextAtomic(path, next ? `${next}\n` : '');
  return { changed: true, dryRun, path };
};

const installOrUpdate = async ({ command, options, workspaceRoot, context, installerBundle }) => {
  const prior = await readJson(context.installationPath, null);
  const managed = isManagedState(prior, workspaceRoot);
  if (command === 'update' && !managed && !options.force) {
    throw new Error('No managed installation exists. Run install, or use --force to adopt an existing project Skill.');
  }

  const run = async () => {
    if (!options['dry-run']) await assertNoLiveMcp(context, `${command} operation`);
    const configResult = await ensureWorkspaceConfig({
      defaultsPath,
      configPath: context.workspaceConfigPath,
      dryRun: options['dry-run'] === true,
    });
    const config = configResult.created && options['dry-run']
      ? await readJson(defaultsPath)
      : await readJson(context.workspaceConfigPath);
    const runtime = await installRuntime({
      context,
      config,
      packageRoot: runtimePackageRoot,
      dryRun: options['dry-run'] === true,
    });
    const device = await probeEmbedding({
      context,
      config,
      probePath,
      dryRun: options['dry-run'] === true,
    });
    const project = await deployProjectSkill({
      source: projectSkillSource,
      workspaceRoot,
      dryRun: options['dry-run'] === true,
      force: options.force === true,
      managed,
    });
    if (!options['dry-run']) {
      await writeJsonAtomic(context.installationPath, {
        schemaVersion: 1,
        manager: 'install-gitnexus-workspace',
        status: 'ready',
        workspaceRoot,
        platform: context.platform,
        nodeVersion: process.version,
        nodePath: process.execPath,
        gitnexusVersion: GITNEXUS_VERSION,
        runtimeRoot: context.runtimeRoot,
        runtimePackageLockSha256: await sha256File(join(runtimePackageRoot, 'package-lock.json')),
        installerBundleVersion: installerBundle.bundleVersion,
        projectBundleVersion: project.bundleVersion,
        device: device.actual,
        ftsExtension: runtime.fts,
        installedAt: prior?.installedAt ?? new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    return {
      ok: true,
      command,
      dryRun: options['dry-run'] === true,
      config: configResult,
      runtime,
      device,
      project,
      indexed: false,
      next: `Run ${join(workspaceRoot, '.agents', 'skills', 'gitnexus-workspace', 'scripts', 'gitnexus-workspace.mjs')} init; repository discovery and indexing are intentionally separate.`,
    };
  };
  return options['dry-run'] ? run() : withInstallerLock(context, command, run);
};

const repairInstallation = async ({ options, workspaceRoot, context, installerBundle }) => {
  const prior = await readJson(context.installationPath, null);
  if (!isManagedState(prior, workspaceRoot) && !options.force) {
    throw new Error('No managed installation exists. Use --force only to adopt a known workspace installation.');
  }
  return installOrUpdate({ command: 'repair', options: { ...options, force: true }, workspaceRoot, context, installerBundle });
};

const doctorInstallation = async ({ workspaceRoot, context, installerBundle }) => {
  const checks = { installerBundle: { ok: true, ...installerBundle } };
  const capture = async (name, action) => {
    try {
      checks[name] = { ok: true, ...await action() };
    } catch (error) {
      checks[name] = { ok: false, error: error.message };
    }
  };
  await capture('configuration', async () => {
    const config = validateWorkspaceConfig(await readJson(context.workspaceConfigPath));
    return { path: context.workspaceConfigPath, schemaVersion: config.schemaVersion };
  });
  await capture('projectSkill', async () => {
    const [expected, actual] = await Promise.all([
      verifyStaticSkill(projectSkillSource),
      verifyStaticSkill(join(workspaceRoot, '.agents', 'skills', 'gitnexus-workspace')),
    ]);
    if (actual.bundleVersion !== expected.bundleVersion ||
        actual.gitnexusVersion !== expected.gitnexusVersion) {
      throw new Error(
        `Project Skill bundle ${actual.bundleVersion} does not match expected ${expected.bundleVersion}.`,
      );
    }
    return actual;
  });
  await capture('runtime', async () => runtimeDoctor(context));
  const ok = Object.values(checks).every((check) => check.ok && check.ok !== false) && checks.runtime?.ok === true;
  return { ok, command: 'doctor', workspaceRoot, checks, indexed: 'not-checked' };
};

const uninstallInstallation = async ({ options, workspaceRoot, context }) => {
  const prior = await readJson(context.installationPath, null);
  const managed = isManagedState(prior, workspaceRoot);
  if (!managed && !options.force) throw new Error('Refusing to uninstall an unmanaged workspace.');
  const projectTarget = join(workspaceRoot, '.agents', 'skills', 'gitnexus-workspace');
  await assertNoSymlinkPath(workspaceRoot, projectTarget);
  const run = async () => {
    if (!options['dry-run']) await assertNoLiveMcp(context, 'uninstall operation');
    const result = {
      projectSkill: { changed: await exists(projectTarget), path: projectTarget },
      runtime: { changed: !options['keep-runtime'] && await exists(context.runtimeRoot), path: context.runtimeRoot },
      mcp: await removeManagedMcpBlock(workspaceRoot, options['dry-run'] === true),
    };
    if (!options['dry-run']) {
      if (result.projectSkill.changed) await rm(projectTarget, { recursive: true, force: true });
      if (result.runtime.changed) await rm(context.runtimeRoot, { recursive: true, force: true });
      await writeJsonAtomic(context.installationPath, {
        ...(prior ?? {}),
        schemaVersion: 1,
        manager: 'install-gitnexus-workspace',
        status: 'uninstalled',
        workspaceRoot,
        runtimePreserved: options['keep-runtime'] === true,
        uninstalledAt: new Date().toISOString(),
      });
    }
    return {
      ok: true,
      command: 'uninstall',
      dryRun: options['dry-run'] === true,
      ...result,
      preserved: [
        context.workspaceConfigPath,
        join(context.stateRoot, 'inventory'),
        context.gitnexusHome,
        '<repository>/.gitnexus',
      ],
    };
  };
  return options['dry-run'] ? run() : withInstallerLock(context, 'uninstall', run);
};

export async function main(argv = process.argv.slice(2)) {
  if (argv.includes('--help') || argv.includes('-h') || argv.length === 0) return usage();
  const { command, options } = parseArgs(argv, commands);
  assertSupportedHost();
  const workspaceRoot = await canonicalWorkspace(options.workspace ?? process.cwd());
  const context = createRuntimeContext(workspaceRoot);
  await assertNoSymlinkPath(workspaceRoot, join(workspaceRoot, '.agents'));
  await assertNoSymlinkPath(workspaceRoot, context.stateRoot);
  await Promise.all([
    context.runtimeRoot,
    context.gitnexusHome,
    context.processHome,
    context.npmCache,
    context.hfCache,
    context.cudaCache,
    context.opensslDir,
    context.tempDir,
    context.lockDir,
    context.runMcpDir,
    context.stateDir,
  ].map((path) => assertNoSymlinkPath(workspaceRoot, path)));
  const installerBundle = await verifyStaticSkill(skillRoot);
  let result;
  if (command === 'install' || command === 'update') {
    result = await installOrUpdate({ command, options, workspaceRoot, context, installerBundle });
  } else if (command === 'repair') {
    result = await repairInstallation({ options, workspaceRoot, context, installerBundle });
  } else if (command === 'doctor') {
    result = await doctorInstallation({ workspaceRoot, context, installerBundle });
    if (!result.ok) process.exitCode = 1;
  } else {
    result = await uninstallInstallation({ options, workspaceRoot, context });
  }
  printResult({
    ...result,
    message: `${command}${result.dryRun ? ' dry-run' : ''} ${result.ok ? 'completed' : 'reported problems'} for ${workspaceRoot}.`,
  }, options.json === true);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`ERROR: ${error.message}\n`);
    process.exitCode = 1;
  });
}
