import { hostname } from 'node:os';
import { pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import {
  copyFile,
  mkdir,
  open,
  opendir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import {
  exists,
  isPathInside,
  readJson,
  replaceDirectoryAtomic,
  runProcess,
  sha256File,
  writeJsonAtomic,
} from './core.mjs';
import { recordedMcpPidIsLive } from '../../assets/gitnexus-workspace/project-skill/scripts/lib/core.mjs';

export const GITNEXUS_VERSION = '1.6.9';
export const NODE_MAJOR = 24;
export const LBUG_MAX_DB_SIZE = 17_179_869_184;

export const assertSupportedHost = () => {
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (nodeMajor !== NODE_MAJOR) {
    throw new Error(`Node.js ${NODE_MAJOR}.x is required; active runtime is ${process.version}.`);
  }
  if (process.arch !== 'x64') throw new Error(`Unsupported architecture ${process.arch}; x64 is required.`);
  if (!['win32', 'linux'].includes(process.platform)) {
    throw new Error(`Unsupported platform ${process.platform}; use Windows or Ubuntu.`);
  }
  if (process.platform === 'linux') {
    const glibc = process.report?.getReport()?.header?.glibcVersionRuntime;
    if (!glibc) throw new Error('Ubuntu/glibc is required; musl is not supported.');
    const [major, minor] = glibc.split('.').map(Number);
    if (major < 2 || (major === 2 && minor < 34)) {
      throw new Error(`glibc 2.34 or newer is required; active version is ${glibc}.`);
    }
  }
};

export const platformKey = () => {
  assertSupportedHost();
  return `${process.platform}-x64-node${NODE_MAJOR}`;
};

export const createRuntimeContext = (workspaceRoot) => {
  const root = resolve(workspaceRoot);
  const stateRoot = join(root, '.workspace', 'gitnexus');
  const platform = platformKey();
  const platformRoot = join(stateRoot, 'platforms', platform);
  const runtimeRoot = join(platformRoot, 'runtime', `gitnexus-${GITNEXUS_VERSION}`);
  return {
    workspaceRoot: root,
    stateRoot,
    workspaceConfigPath: join(stateRoot, 'workspace.json'),
    platform,
    platformRoot,
    runtimeRoot,
    cliPath: join(runtimeRoot, 'node_modules', 'gitnexus', 'dist', 'cli', 'index.js'),
    gitnexusHome: join(platformRoot, 'gitnexus-home'),
    processHome: join(platformRoot, 'process-home'),
    npmCache: join(platformRoot, 'cache', 'npm'),
    hfCache: join(platformRoot, 'cache', 'huggingface'),
    cudaCache: join(platformRoot, 'cache', 'cuda'),
    opensslDir: join(platformRoot, 'native', 'openssl3'),
    tempDir: join(platformRoot, 'tmp'),
    lockDir: join(platformRoot, 'locks'),
    runMcpDir: join(platformRoot, 'run', 'mcp'),
    stateDir: join(platformRoot, 'state'),
    installationPath: join(platformRoot, 'state', 'installation.json'),
    devicePath: join(platformRoot, 'state', 'device.json'),
  };
};

export const ensureRuntimeDirectories = async (context) => {
  const paths = [
    dirname(context.runtimeRoot),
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
  ];
  await Promise.all(paths.map((path) => mkdir(path, { recursive: true })));
  if (process.platform === 'win32') {
    await Promise.all([
      mkdir(join(context.processHome, 'AppData', 'Roaming'), { recursive: true }),
      mkdir(join(context.processHome, 'AppData', 'Local'), { recursive: true }),
    ]);
  } else {
    await Promise.all([
      mkdir(join(context.processHome, '.cache'), { recursive: true }),
      mkdir(join(context.processHome, '.config'), { recursive: true }),
      mkdir(join(context.processHome, '.local', 'share'), { recursive: true }),
    ]);
  }
};

const PASS_ENVIRONMENT = new Set([
  'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'OS',
  'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'USER', 'USERNAME',
  'LOGNAME', 'SHELL', 'LANG', 'TZ', 'LD_LIBRARY_PATH', 'CUDA_PATH',
  'CUDA_HOME', 'CUDNN_PATH', 'CUDA_VISIBLE_DEVICES', 'NVIDIA_VISIBLE_DEVICES',
]);

const cleanEnvironment = (source = process.env) => {
  const output = {};
  for (const [key, value] of Object.entries(source)) {
    if (PASS_ENVIRONMENT.has(key.toUpperCase()) || key.toUpperCase().startsWith('LC_')) output[key] = value;
  }
  return output;
};

const configDevice = (config) => {
  const policy = config.runtime?.embeddingDevice ?? {};
  const configured = process.platform === 'win32'
    ? (policy.windows ?? 'dml')
    : (policy.ubuntu ?? 'cuda');
  if (configured === 'auto') return process.platform === 'win32' ? 'dml' : 'cuda';
  const allowed = process.platform === 'win32' ? ['cpu', 'dml'] : ['cpu', 'cuda'];
  if (!allowed.includes(configured)) {
    throw new Error(`Unsupported embedding device policy: ${configured}`);
  }
  return configured;
};

export const managedEnvironment = async (context, config, { mode = 'install', device } = {}) => {
  await ensureRuntimeDirectories(context);
  const env = cleanEnvironment();
  const actualDevice = device ?? configDevice(config);
  Object.assign(env, {
    GITNEXUS_HOME: context.gitnexusHome,
    GITNEXUS_EMBEDDING_DEVICE: actualDevice,
    GITNEXUS_FTS_CJK_SEGMENTATION: config.search?.cjkSegmentation ?? 'bigram',
    GITNEXUS_LBUG_EXTENSION_INSTALL: mode === 'install' ? 'auto' : 'load-only',
    GITNEXUS_LBUG_MAX_DB_SIZE: String(LBUG_MAX_DB_SIZE),
    HF_HOME: context.hfCache,
    ORT_LOG_LEVEL: '3',
    HOME: context.processHome,
    TEMP: context.tempDir,
    TMP: context.tempDir,
    TMPDIR: context.tempDir,
    SCARF_ANALYTICS: 'false',
    DO_NOT_TRACK: '1',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
  });
  if (process.platform === 'win32') {
    env.USERPROFILE = context.processHome;
    env.APPDATA = join(context.processHome, 'AppData', 'Roaming');
    env.LOCALAPPDATA = join(context.processHome, 'AppData', 'Local');
    const inheritedPath = env.Path ?? env.PATH ?? '';
    env.Path = `${context.opensslDir};${inheritedPath}`;
    delete env.PATH;
  } else {
    env.XDG_CACHE_HOME = join(context.processHome, '.cache');
    env.XDG_CONFIG_HOME = join(context.processHome, '.config');
    env.XDG_DATA_HOME = join(context.processHome, '.local', 'share');
    env.CUDA_CACHE_PATH = context.cudaCache;
  }
  if (config.network?.hfEndpoint) env.HF_ENDPOINT = config.network.hfEndpoint;
  const proxy = config.network?.proxy;
  if (proxy?.http) env.HTTP_PROXY = proxy.http;
  if (proxy?.https) env.HTTPS_PROXY = proxy.https;
  if (proxy?.noProxy) env.NO_PROXY = proxy.noProxy;
  if (mode === 'install') {
    env.npm_config_cache = context.npmCache;
    env.npm_config_userconfig = join(context.platformRoot, 'npmrc');
    if (config.network?.offline === true) env.npm_config_offline = 'true';
    if (process.platform !== 'linux' || actualDevice !== 'cuda') env.ONNXRUNTIME_NODE_INSTALL = 'skip';
    if (proxy?.http) env.GLOBAL_AGENT_HTTP_PROXY = proxy.http;
    if (proxy?.https) env.GLOBAL_AGENT_HTTPS_PROXY = proxy.https;
    if (proxy?.noProxy) env.GLOBAL_AGENT_NO_PROXY = proxy.noProxy;
  }
  return env;
};

export const inspectMcpRecords = async (context) => {
  if (!(await exists(context.runMcpDir))) return { live: [], stale: [] };
  const records = [];
  const directory = await opendir(context.runMcpDir);
  for await (const entry of directory) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const path = join(context.runMcpDir, entry.name);
    const record = await readJson(path, null);
    if (!record) continue;
    const pids = [...new Set([
      record.pid,
      record.launcherPid,
      record.serverPid,
      record.childPid,
    ].filter((pid) => Number.isInteger(pid) && pid > 0))];
    const local = !record.hostname || record.hostname === hostname();
    const livePids = local
      ? (await Promise.all(pids.map(async (pid) =>
        await recordedMcpPidIsLive(record, pid) ? pid : null))).filter(Boolean)
      : [];
    records.push({ ...record, path, live: !local || livePids.length > 0, livePids });
  }
  return { live: records.filter((item) => item.live), stale: records.filter((item) => !item.live) };
};

export const assertNoLiveMcp = async (context, operation) => {
  const { live } = await inspectMcpRecords(context);
  if (live.length > 0) throw new Error(`${operation} requires all workspace GitNexus MCP processes to stop.`);
};

export const withInstallerLock = async (context, operation, callback) => {
  await ensureRuntimeDirectories(context);
  const path = join(context.lockDir, 'installer.lock');
  let handle;
  try {
    handle = await open(path, 'wx');
  } catch (error) {
    if (error?.code === 'EEXIST') throw new Error(`Another GitNexus installation operation is active: ${path}`);
    throw error;
  }
  try {
    await handle.writeFile(`${JSON.stringify({ pid: process.pid, hostname: hostname(), operation, startedAt: new Date().toISOString() })}\n`);
    return await callback();
  } finally {
    await handle.close().catch(() => {});
    await rm(path, { force: true }).catch(() => {});
  }
};

export const resolveNpmCli = async () => {
  const candidates = [
    process.env.npm_execpath,
    join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    resolve(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    resolve(dirname(process.execPath), '..', 'share', 'nodejs', 'npm', 'bin', 'npm-cli.js'),
  ].filter(Boolean);
  const delimiter = process.platform === 'win32' ? ';' : ':';
  for (const directory of (process.env.PATH ?? process.env.Path ?? '').split(delimiter).filter(Boolean)) {
    candidates.push(join(directory, 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  }
  for (const candidate of [...new Set(candidates)]) {
    if (!(await exists(candidate))) continue;
    const result = await runProcess(process.execPath, [candidate, '--version'], {
      allowFailure: true,
      timeoutMs: 30_000,
    });
    if (result.code === 0 && /^\d+\.\d+\.\d+/.test(result.stdout.trim())) {
      return { path: candidate, version: result.stdout.trim() };
    }
  }
  throw new Error('Cannot find npm-cli.js belonging to the active Node.js 24 installation.');
};

const samePath = (left, right) => {
  const a = resolve(left);
  const b = resolve(right);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
};

const safeRealFile = async (path) => {
  if (!(await exists(path))) return false;
  const canonical = await realpath(path).catch(() => null);
  return canonical !== null && samePath(canonical, path);
};

export const runtimeVersion = async (context) => {
  const packagePath = join(context.runtimeRoot, 'node_modules', 'gitnexus', 'package.json');
  if (!await safeRealFile(packagePath) || !await safeRealFile(context.cliPath)) return null;
  const packageJson = await readJson(packagePath);
  return typeof packageJson?.version === 'string' ? packageJson.version : null;
};

const windowsOpenSslFiles = ['libssl-3-x64.dll', 'libcrypto-3-x64.dll'];

const findWindowsOpenSsl = async (context, config) => {
  const candidates = [];
  if (config.windows?.opensslSource) {
    const configured = resolve(context.workspaceRoot, config.windows.opensslSource);
    if (!isPathInside(context.workspaceRoot, configured)) {
      throw new Error('windows.opensslSource must remain inside the workspace when configured.');
    }
    candidates.push(configured);
  }
  const git = await runProcess('git', ['--exec-path'], {
    cwd: context.workspaceRoot,
    allowFailure: true,
    timeoutMs: 30_000,
  });
  if (git.code === 0 && git.stdout.trim()) {
    const execPath = resolve(git.stdout.trim());
    candidates.push(execPath, resolve(execPath, '..', '..', 'bin'));
  }
  for (const candidate of candidates) {
    if ((await Promise.all(windowsOpenSslFiles.map((file) => exists(join(candidate, file))))).every(Boolean)) {
      return candidate;
    }
  }
  return null;
};

const provisionWindowsOpenSsl = async (context, config, dryRun) => {
  if (process.platform !== 'win32') return { required: false };
  const statePath = join(context.stateDir, 'windows-native.json');
  const current = (await Promise.all(windowsOpenSslFiles.map((file) => exists(join(context.opensslDir, file))))).every(Boolean);
  if (current) return { required: true, changed: false };
  const source = await findWindowsOpenSsl(context, config);
  if (!source) throw new Error('OpenSSL 3 x64 DLLs are required; configure windows.opensslSource if Git for Windows does not provide them.');
  if (dryRun) return { required: true, changed: true, source, dryRun: true };
  const files = [];
  for (const name of windowsOpenSslFiles) {
    const target = join(context.opensslDir, name);
    await copyFile(join(source, name), target);
    files.push({ name, sha256: await sha256File(target) });
  }
  await writeJsonAtomic(statePath, { schemaVersion: 1, source, installedAt: new Date().toISOString(), files });
  return { required: true, changed: true, source, files };
};

const verifyNativeRuntime = async (runtimeRoot, workspaceRoot, env) => {
  const cli = join(runtimeRoot, 'node_modules', 'gitnexus', 'dist', 'cli', 'index.js');
  const version = await runProcess(process.execPath, [cli, '--version'], {
    cwd: workspaceRoot,
    env,
    allowFailure: true,
    timeoutMs: 30_000,
  });
  if (version.code !== 0 || version.stdout.trim() !== GITNEXUS_VERSION) return null;
  const ladybugModule = join(runtimeRoot, 'node_modules', '@ladybugdb', 'core', 'index.mjs');
  const ladybugBinary = join(runtimeRoot, 'node_modules', '@ladybugdb', 'core', 'lbugjs.node');
  if (!(await exists(ladybugModule)) || !(await exists(ladybugBinary))) return null;
  const loaded = await runProcess(process.execPath, ['--input-type=module', '--eval', `await import(${JSON.stringify(pathToFileURL(ladybugModule).href)})`], {
    cwd: runtimeRoot,
    env,
    allowFailure: true,
    timeoutMs: 30_000,
  });
  return loaded.code === 0 ? GITNEXUS_VERSION : null;
};

const extensionFailure = (result) =>
  result.stderr.trim() || result.stdout.trim() || `process exited ${result.code}`;

const runFtsExtensionInstaller = async ({
  runtimeRoot,
  workspaceRoot,
  env,
  verifyOnly,
}) => {
  const script = join(
    runtimeRoot,
    'node_modules',
    'gitnexus',
    'scripts',
    'install-duckdb-extension.mjs',
  );
  if (!await safeRealFile(script)) {
    throw new Error(`GitNexus FTS extension installer is missing or unsafe: ${script}`);
  }
  const args = [script, 'fts', String(LBUG_MAX_DB_SIZE)];
  if (verifyOnly) args.push('--verify-only');
  return runProcess(process.execPath, args, {
    cwd: workspaceRoot,
    env: {
      ...env,
      GITNEXUS_LBUG_EXTENSION_INSTALL: verifyOnly ? 'load-only' : 'auto',
      GITNEXUS_LBUG_MAX_DB_SIZE: String(LBUG_MAX_DB_SIZE),
    },
    allowFailure: true,
    timeoutMs: 5 * 60_000,
  });
};

export const provisionFtsExtension = async ({
  runtimeRoot,
  workspaceRoot,
  env,
  allowInstall = true,
}) => {
  const before = await runFtsExtensionInstaller({
    runtimeRoot,
    workspaceRoot,
    env,
    verifyOnly: true,
  });
  if (before.code === 0) {
    return { name: 'fts', verified: true, changed: false, maxDbSize: LBUG_MAX_DB_SIZE };
  }
  if (!allowInstall) {
    throw new Error(
      `The workspace-local FTS extension is unavailable and network.offline forbids installation: ${extensionFailure(before)}`,
    );
  }

  const installed = await runFtsExtensionInstaller({
    runtimeRoot,
    workspaceRoot,
    env,
    verifyOnly: false,
  });
  if (installed.code !== 0) {
    throw new Error(`Failed to install the workspace-local FTS extension: ${extensionFailure(installed)}`);
  }

  const after = await runFtsExtensionInstaller({
    runtimeRoot,
    workspaceRoot,
    env,
    verifyOnly: true,
  });
  if (after.code !== 0) {
    throw new Error(`The installed FTS extension failed LOAD-only verification: ${extensionFailure(after)}`);
  }
  return { name: 'fts', verified: true, changed: true, maxDbSize: LBUG_MAX_DB_SIZE };
};

export const installRuntime = async ({ context, config, packageRoot, dryRun = false }) => {
  assertSupportedHost();
  const packageJson = await readJson(join(packageRoot, 'package.json'));
  if (packageJson.dependencies?.gitnexus !== GITNEXUS_VERSION) {
    throw new Error(`Runtime package must pin gitnexus exactly to ${GITNEXUS_VERSION}.`);
  }
  const lockHash = await sha256File(join(packageRoot, 'package-lock.json'));
  const existing = await runtimeVersion(context);
  const installedLock = join(context.runtimeRoot, 'package-lock.json');
  const installedLockHash = await safeRealFile(installedLock)
    ? await sha256File(installedLock)
    : null;
  const installation = await readJson(context.installationPath, null);
  const trustedState = installation?.schemaVersion === 1 &&
    installation?.manager === 'install-gitnexus-workspace' &&
    installation?.status === 'ready' &&
    installation?.platform === context.platform &&
    installation?.gitnexusVersion === GITNEXUS_VERSION &&
    installation?.runtimePackageLockSha256 === lockHash &&
    samePath(installation?.workspaceRoot ?? '', context.workspaceRoot) &&
    samePath(installation?.runtimeRoot ?? '', context.runtimeRoot);
  const reusable = existing === GITNEXUS_VERSION && installedLockHash === lockHash && trustedState;
  if (dryRun) return {
    changed: !reusable,
    currentVersion: existing,
    expectedVersion: GITNEXUS_VERSION,
    managedState: trustedState,
    lockMatches: installedLockHash === lockHash,
    dryRun: true,
  };
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new Error('Refusing installation with NODE_TLS_REJECT_UNAUTHORIZED=0.');
  }
  await ensureRuntimeDirectories(context);
  const native = await provisionWindowsOpenSsl(context, config, false);
  const env = await managedEnvironment(context, config, { mode: 'install', device: configDevice(config) });
  if (reusable) {
    if (await verifyNativeRuntime(context.runtimeRoot, context.workspaceRoot, env)) {
      const fts = await provisionFtsExtension({
        runtimeRoot: context.runtimeRoot,
        workspaceRoot: context.workspaceRoot,
        env,
        allowInstall: config.network?.offline !== true,
      });
      return { changed: fts.changed, version: existing, runtimeRoot: context.runtimeRoot, lockHash, native, fts };
    }
  }
  const temporary = join(dirname(context.runtimeRoot), `.gitnexus-${GITNEXUS_VERSION}.install-${process.pid}`);
  await rm(temporary, { recursive: true, force: true });
  await mkdir(temporary, { recursive: false });
  let fts;
  try {
    await copyFile(join(packageRoot, 'package.json'), join(temporary, 'package.json'));
    await copyFile(join(packageRoot, 'package-lock.json'), join(temporary, 'package-lock.json'));
    await writeFile(env.npm_config_userconfig, '', 'utf8');
    const npm = await resolveNpmCli();
    await runProcess(process.execPath, [npm.path, 'ci', '--include=optional', '--no-audit', '--no-fund'], {
      cwd: temporary,
      env,
      inherit: true,
    });
    if (await sha256File(join(temporary, 'package-lock.json')) !== lockHash) {
      throw new Error('npm changed the pinned package lock.');
    }
    if (await verifyNativeRuntime(temporary, context.workspaceRoot, env) !== GITNEXUS_VERSION) {
      throw new Error(`Installed runtime did not validate as GitNexus ${GITNEXUS_VERSION}.`);
    }
    fts = await provisionFtsExtension({
      runtimeRoot: temporary,
      workspaceRoot: context.workspaceRoot,
      env,
      allowInstall: config.network?.offline !== true,
    });
    await replaceDirectoryAtomic(temporary, context.runtimeRoot);
  } catch (error) {
    await rm(temporary, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  return {
    changed: true,
    version: GITNEXUS_VERSION,
    runtimeRoot: context.runtimeRoot,
    lockHash,
    native,
    fts,
  };
};

const parseProbe = (stdout) => {
  const line = stdout.split(/\r?\n/).findLast((value) => value.startsWith('GITNEXUS_PROBE_RESULT='));
  return line ? JSON.parse(line.slice('GITNEXUS_PROBE_RESULT='.length)) : null;
};

export const probeEmbedding = async ({ context, config, probePath, dryRun = false }) => {
  const requested = configDevice(config);
  if (dryRun) return { requested, actual: 'not-probed', dryRun: true };
  if (await runtimeVersion(context) !== GITNEXUS_VERSION) throw new Error('Install the pinned runtime before probing embeddings.');
  const attempts = [];
  const fallback = config.runtime?.embeddingDevice?.fallback ?? 'cpu';
  if (fallback !== 'cpu') throw new Error(`Unsupported embedding fallback: ${fallback}`);
  const devices = requested === 'cpu' ? ['cpu'] : [requested, fallback];
  for (const device of [...new Set(devices)]) {
    const env = await managedEnvironment(context, config, { mode: 'probe', device });
    const result = await runProcess(process.execPath, [probePath, context.runtimeRoot, device], {
      cwd: context.workspaceRoot,
      env,
      allowFailure: true,
      timeoutMs: 15 * 60_000,
    });
    const parsed = parseProbe(result.stdout);
    attempts.push({ requested: device, ok: result.code === 0 && parsed?.ok === true, result: parsed, stderr: result.stderr.trim() });
    if (attempts.at(-1).ok) break;
  }
  const success = attempts.find((item) => item.ok);
  if (!success) throw new Error(`Embedding probes failed: ${attempts.map((item) => item.result?.error ?? item.stderr).join(' | ')}`);
  const state = {
    schemaVersion: 1,
    requested,
    actual: success.result.actual,
    dimensions: success.result.dimensions,
    finite: success.result.finite,
    testedAt: new Date().toISOString(),
    attempts: attempts.map((item) => ({ requested: item.requested, ok: item.ok, error: item.result?.error })),
  };
  await writeJsonAtomic(context.devicePath, state);
  return state;
};

export const runtimeDoctor = async (context) => {
  const version = await runtimeVersion(context);
  const installation = await readJson(context.installationPath, null);
  const device = await readJson(context.devicePath, null);
  const mcp = await inspectMcpRecords(context);
  return {
    ok: version === GITNEXUS_VERSION &&
      installation?.status === 'ready' &&
      installation?.ftsExtension?.verified === true &&
      device?.finite === true &&
      device?.dimensions === 384,
    expectedVersion: GITNEXUS_VERSION,
    version,
    installation,
    device,
    liveMcp: mcp.live.length,
    staleMcp: mcp.stale.length,
  };
};
