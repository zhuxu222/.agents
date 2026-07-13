import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import {
  access,
  lstat,
  mkdir,
  opendir,
  readFile,
  realpath,
  rename,
  writeFile,
} from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const GITNEXUS_VERSION = '1.6.9';
export const NODE_MAJOR = 24;
export const JSON_INDENT = 2;
export const READ_ONLY_MCP_TOOLS = Object.freeze([
  'list_repos',
  'query',
  'context',
  'detect_changes',
  'check',
  'impact',
  'explain',
  'pdg_query',
  'route_map',
  'tool_map',
  'shape_check',
  'api_impact',
  'group_list',
  'trace',
]);

const LIB_DIR = dirname(fileURLToPath(import.meta.url));
export const SKILL_ROOT = resolve(LIB_DIR, '..', '..');
export const DEFAULT_WORKSPACE_ROOT = resolve(SKILL_ROOT, '..', '..', '..');

export const normalizeSlashes = (value) => value.replaceAll('\\', '/').replace(/^\.\//, '');

export const normalizedIdentityPath = (value) => {
  const normalized = resolve(value).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
};

export const isPathInside = (parent, child) => {
  const rel = relative(resolve(parent), resolve(child));
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
};

export const pathId = (value) => createHash('sha256')
  .update(normalizedIdentityPath(value))
  .digest('hex')
  .slice(0, 20);

export const exists = async (path) => {
  try {
    await access(path, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
};

export const readJson = async (path, fallback = undefined) => {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (fallback !== undefined && error?.code === 'ENOENT') return fallback;
    throw new Error(`Cannot read JSON ${path}: ${error.message}`);
  }
};

export const writeJsonAtomic = async (path, value) => {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, JSON_INDENT)}\n`, 'utf8');
  await rename(temporary, path);
};

export const sha256File = async (path) => createHash('sha256')
  .update(await readFile(path))
  .digest('hex');

export const assertNodeVersion = () => {
  const major = Number(process.versions.node.split('.')[0]);
  if (major !== NODE_MAJOR) {
    throw new Error(`Node.js ${NODE_MAJOR}.x is required; current runtime is ${process.version}.`);
  }
  if (process.arch !== 'x64') {
    throw new Error(`Unsupported architecture ${process.arch}; use x64.`);
  }
  if (!['win32', 'linux'].includes(process.platform)) {
    throw new Error(`Unsupported platform ${process.platform}; use Windows or Ubuntu.`);
  }
  if (process.platform === 'linux') {
    const glibc = process.report?.getReport()?.header?.glibcVersionRuntime;
    if (!glibc) throw new Error('Ubuntu requires glibc 2.34 or newer.');
    const [majorPart, minorPart] = glibc.split('.').map(Number);
    if (majorPart < 2 || (majorPart === 2 && minorPart < 34)) {
      throw new Error(`glibc 2.34 or newer is required; current runtime is ${glibc}.`);
    }
  }
};

export const platformKey = () => {
  if (process.arch !== 'x64') throw new Error(`Unsupported architecture ${process.arch}; use x64.`);
  if (process.platform === 'win32') return `win32-x64-node${NODE_MAJOR}`;
  if (process.platform === 'linux') return `linux-x64-node${NODE_MAJOR}`;
  throw new Error(`Unsupported platform ${process.platform}; use Windows or Ubuntu.`);
};

export function createContext(workspaceRoot = DEFAULT_WORKSPACE_ROOT) {
  const root = resolve(workspaceRoot);
  const stateRoot = join(root, '.workspace', 'gitnexus');
  const platform = platformKey();
  const platformRoot = join(stateRoot, 'platforms', platform);
  const runtimeRoot = join(platformRoot, 'runtime', `gitnexus-${GITNEXUS_VERSION}`);
  return {
    workspaceRoot: root,
    workspaceId: pathId(root),
    stateRoot,
    configPath: join(stateRoot, 'workspace.json'),
    discoveredPath: join(stateRoot, 'inventory', 'discovered.json'),
    effectivePath: join(stateRoot, 'inventory', 'effective.json'),
    inventoryDir: join(stateRoot, 'inventory'),
    platform,
    platformRoot,
    runtimeRoot,
    cliPath: join(runtimeRoot, 'node_modules', 'gitnexus', 'dist', 'cli', 'index.js'),
    gitnexusHome: join(platformRoot, 'gitnexus-home'),
    processHome: join(platformRoot, 'process-home'),
    hfCache: join(platformRoot, 'cache', 'huggingface'),
    cudaCache: join(platformRoot, 'cache', 'cuda'),
    opensslDir: join(platformRoot, 'native', 'openssl3'),
    tempDir: join(platformRoot, 'tmp'),
    lockDir: join(platformRoot, 'locks'),
    logDir: join(platformRoot, 'logs'),
    runDir: join(platformRoot, 'run'),
    stateDir: join(platformRoot, 'state'),
    repositoryStateDir: join(platformRoot, 'state', 'repositories'),
    installationPath: join(platformRoot, 'state', 'installation.json'),
    devicePath: join(platformRoot, 'state', 'device.json'),
  };
}

export const ensureStateDirectories = async (context) => {
  const directories = [
    context.inventoryDir,
    context.gitnexusHome,
    context.processHome,
    context.hfCache,
    context.cudaCache,
    context.opensslDir,
    context.tempDir,
    context.lockDir,
    context.logDir,
    context.runDir,
    context.stateDir,
    context.repositoryStateDir,
  ];
  await Promise.all(directories.map((path) => mkdir(path, { recursive: true })));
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

const CHILD_ENVIRONMENT_KEYS = new Set([
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'OS',
  'PROCESSOR_ARCHITECTURE',
  'PROCESSOR_IDENTIFIER',
  'NUMBER_OF_PROCESSORS',
  'USER',
  'USERNAME',
  'LOGNAME',
  'SHELL',
  'LANG',
  'TZ',
  'LD_LIBRARY_PATH',
  'LIBRARY_PATH',
  'CUDA_PATH',
  'CUDA_HOME',
  'CUDNN_PATH',
  'CUDA_VISIBLE_DEVICES',
  'NVIDIA_VISIBLE_DEVICES',
  'NO_COLOR',
]);

export const sanitizeEnvironment = (source = process.env) => {
  const environment = {};
  for (const [key, value] of Object.entries(source)) {
    const upper = key.toUpperCase();
    if (CHILD_ENVIRONMENT_KEYS.has(upper) || upper.startsWith('LC_')) environment[key] = value;
  }
  return environment;
};

export const sanitizeGitEnvironment = (source = process.env) => {
  const environment = { ...source };
  for (const key of Object.keys(environment)) {
    const upper = key.toUpperCase();
    if (upper.startsWith('GIT_') || ['SSH_AUTH_SOCK', 'SSH_ASKPASS'].includes(upper)) {
      delete environment[key];
    }
  }
  environment.GIT_TERMINAL_PROMPT = '0';
  return environment;
};

export function runProcess(command, args, options = {}) {
  const {
    cwd = DEFAULT_WORKSPACE_ROOT,
    env = process.env,
    inherit = false,
    input,
    timeoutMs = 0,
    allowFailure = false,
  } = options;
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd,
      env,
      shell: false,
      stdio: inherit ? 'inherit' : ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let timer;
    if (!inherit) {
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk) => { stdout += chunk; });
      child.stderr.on('data', (chunk) => { stderr += chunk; });
      child.stdin.end(input);
    }
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        child.kill();
        rejectPromise(new Error(`Timed out after ${timeoutMs}ms: ${command} ${args.join(' ')}`));
      }, timeoutMs);
    }
    child.on('error', (error) => {
      if (timer) clearTimeout(timer);
      rejectPromise(error);
    });
    child.on('exit', (code, signal) => {
      if (timer) clearTimeout(timer);
      const result = { code: code ?? 1, signal, stdout, stderr };
      if (code === 0 || allowFailure) resolvePromise(result);
      else {
        const detail = stderr.trim() || stdout.trim() || `exit ${code}`;
        rejectPromise(new Error(`${command} ${args.join(' ')} failed: ${detail}`));
      }
    });
  });
}

const verifyWindowsNativeDependencies = async (context) => {
  if (process.platform !== 'win32') return;
  const required = ['libssl-3-x64.dll', 'libcrypto-3-x64.dll'];
  const statePath = join(context.stateDir, 'windows-native.json');
  const state = await readJson(statePath, null);
  const expected = new Map((state?.files ?? []).map((file) => [file.name, file.sha256]));
  for (const name of required) {
    const path = join(context.opensslDir, name);
    const info = await lstat(path).catch(() => null);
    if (!info?.isFile() || info.isSymbolicLink() || !expected.has(name)) {
      throw new Error(
        `Workspace native dependency is missing: ${path}. ` +
        'Run the user-level install-gitnexus-workspace installer repair command.',
      );
    }
    if (await sha256File(path) !== expected.get(name)) {
      throw new Error(
        `Workspace native dependency integrity check failed: ${path}. ` +
        'Run the user-level install-gitnexus-workspace installer repair command.',
      );
    }
  }
};

export const configuredDevice = async (context) => {
  const state = await readJson(context.devicePath, null);
  if (!['cpu', 'dml', 'cuda'].includes(state?.actual) || state.finite !== true ||
      state.dimensions !== 384) {
    throw new Error(
      `Workspace embedding device state is missing or unverified: ${context.devicePath}. ` +
      'Run the user-level install-gitnexus-workspace installer repair command.',
    );
  }
  return state.actual;
};

export const buildManagedEnvironment = async (context, config) => {
  await ensureStateDirectories(context);
  await verifyWindowsNativeDependencies(context);
  const environment = sanitizeEnvironment();
  const device = await configuredDevice(context);
  environment.GITNEXUS_HOME = context.gitnexusHome;
  environment.GITNEXUS_EMBEDDING_DEVICE = device;
  environment.GITNEXUS_FTS_CJK_SEGMENTATION = config.search.cjkSegmentation;
  environment.GITNEXUS_LBUG_EXTENSION_INSTALL = 'load-only';
  environment.HF_HOME = context.hfCache;
  environment.HF_HUB_OFFLINE = '1';
  environment.TRANSFORMERS_OFFLINE = '1';
  environment.ORT_LOG_LEVEL = '3';
  environment.HOME = context.processHome;
  environment.TEMP = context.tempDir;
  environment.TMP = context.tempDir;
  environment.TMPDIR = context.tempDir;
  environment.SCARF_ANALYTICS = 'false';
  environment.DO_NOT_TRACK = '1';
  environment.GIT_CONFIG_NOSYSTEM = '1';
  environment.GIT_TERMINAL_PROMPT = '0';
  environment.NO_PROXY = '*';
  environment.no_proxy = '*';
  if (process.platform === 'win32') {
    environment.USERPROFILE = context.processHome;
    environment.APPDATA = join(context.processHome, 'AppData', 'Roaming');
    environment.LOCALAPPDATA = join(context.processHome, 'AppData', 'Local');
    const inheritedPath = environment.Path ?? environment.PATH ?? '';
    environment.Path = `${context.opensslDir};${inheritedPath}`;
    delete environment.PATH;
  } else {
    environment.XDG_CACHE_HOME = join(context.processHome, '.cache');
    environment.XDG_CONFIG_HOME = join(context.processHome, '.config');
    environment.XDG_DATA_HOME = join(context.processHome, '.local', 'share');
    environment.CUDA_CACHE_PATH = context.cudaCache;
  }
  return environment;
};

export const runtimeVersion = async (context) => {
  const packagePath = join(context.runtimeRoot, 'node_modules', 'gitnexus', 'package.json');
  if (!(await exists(packagePath)) || !(await exists(context.cliPath))) return null;
  const [canonicalPackage, canonicalCli] = await Promise.all([
    realpath(packagePath).catch(() => null),
    realpath(context.cliPath).catch(() => null),
  ]);
  if (!canonicalPackage || !canonicalCli ||
      normalizedIdentityPath(canonicalPackage) !== normalizedIdentityPath(packagePath) ||
      normalizedIdentityPath(canonicalCli) !== normalizedIdentityPath(context.cliPath)) {
    return null;
  }
  const packageJson = await readJson(packagePath, null);
  return typeof packageJson?.version === 'string' ? packageJson.version : null;
};

export const inspectRuntimeInstallation = async (context) => {
  const [actualVersion, installation] = await Promise.all([
    runtimeVersion(context),
    readJson(context.installationPath, null),
  ]);
  const errors = [];
  if (actualVersion !== GITNEXUS_VERSION) {
    errors.push(`runtime version is ${actualVersion ?? 'missing'}`);
  }
  if (installation?.schemaVersion !== 1 ||
      installation?.manager !== 'install-gitnexus-workspace' ||
      installation?.status !== 'ready') {
    errors.push('installer state is missing or not ready');
  } else {
    if (installation.platform !== context.platform) errors.push('installer platform does not match');
    if (installation.gitnexusVersion !== GITNEXUS_VERSION) {
      errors.push('installer GitNexus version does not match');
    }
    if (normalizedIdentityPath(installation.workspaceRoot ?? '') !==
        normalizedIdentityPath(context.workspaceRoot)) {
      errors.push('installer workspace root does not match');
    }
    if (normalizedIdentityPath(installation.runtimeRoot ?? '') !==
        normalizedIdentityPath(context.runtimeRoot)) {
      errors.push('installer runtime root does not match');
    }
    const installedLock = join(context.runtimeRoot, 'package-lock.json');
    const canonicalLock = await realpath(installedLock).catch(() => null);
    if (!canonicalLock ||
        normalizedIdentityPath(canonicalLock) !== normalizedIdentityPath(installedLock) ||
        await sha256File(installedLock).catch(() => null) !== installation.runtimePackageLockSha256) {
      errors.push('installer runtime package lock does not match');
    }
  }
  return { ok: errors.length === 0, actualVersion, installation, errors };
};

export const assertRuntimeReady = async (context) => {
  const inspection = await inspectRuntimeInstallation(context);
  if (!inspection.ok) {
    throw new Error(
      `Workspace-local GitNexus ${GITNEXUS_VERSION} is not available at ${context.runtimeRoot} ` +
      `(${inspection.errors.join('; ')}). Run the user-level install-gitnexus-workspace ` +
      'installer install or repair command. This project Skill never installs a runtime.',
    );
  }
  return inspection.actualVersion;
};

export const withLock = async (context, name, command, action) => {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error(`Invalid lock name: ${name}`);
  await mkdir(context.lockDir, { recursive: true });
  const lockPath = join(context.lockDir, `${name}.lock`);
  try {
    await mkdir(lockPath);
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
    const owner = await readJson(join(lockPath, 'owner.json'), {});
    throw new Error(
      `${name} lock is held by pid ${owner.pid ?? '?'} on ${owner.hostname ?? '?'} ` +
      `since ${owner.startedAt ?? '?'}, command ${owner.command ?? '?'}.`,
    );
  }
  try {
    const birthId = await currentProcessBirthId();
    await writeJsonAtomic(join(lockPath, 'owner.json'), {
      pid: process.pid,
      birthId,
      hostname: hostname(),
      platform: context.platform,
      startedAt: new Date().toISOString(),
      command,
    });
    return await action();
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(lockPath, { recursive: true, force: true });
  }
};

export const processAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
};

const expectedMcpProcessName = (name) =>
  typeof name === 'string' && /^node(?:\.exe)?$/i.test(name.trim());

export const inspectProcessIdentity = async (pid) => {
  if (process.platform === 'linux') {
    try {
      const [name, stat, bootId] = await Promise.all([
        readFile(`/proc/${pid}/comm`, 'utf8'),
        readFile(`/proc/${pid}/stat`, 'utf8'),
        readFile('/proc/sys/kernel/random/boot_id', 'utf8'),
      ]);
      const fields = stat.slice(stat.lastIndexOf(')') + 1).trim().split(/\s+/);
      const startTicks = fields[19];
      return {
        name: name.trim(),
        birthId: startTicks ? `linux:${bootId.trim()}:${startTicks}` : null,
      };
    } catch {
      return { name: null, birthId: null };
    }
  }
  const systemRoot = process.env.SystemRoot ?? process.env.WINDIR ?? 'C:\\Windows';
  const powershell = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script =
    `$p=Get-Process -Id ${pid} -ErrorAction Stop; ` +
    `$birth=$null; try {$birth=$p.StartTime.ToFileTimeUtc().ToString()} catch {}; ` +
    `[pscustomobject]@{name=$p.ProcessName;birthId=$birth}|ConvertTo-Json -Compress`;
  const result = await runProcess(powershell, [
    '-NoLogo',
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    script,
  ], {
    allowFailure: true,
    timeoutMs: 5_000,
    env: sanitizeEnvironment(),
  }).catch(() => null);
  if (result?.code !== 0) return { name: null, birthId: null };
  try {
    const parsed = JSON.parse(result.stdout.trim());
    return {
      name: typeof parsed.name === 'string' ? parsed.name : null,
      birthId: parsed.birthId ? `windows:${parsed.birthId}` : null,
    };
  } catch {
    return { name: null, birthId: null };
  }
};

let selfBirthId;
export const currentProcessBirthId = async () => {
  if (selfBirthId) return selfBirthId;
  const identity = await inspectProcessIdentity(process.pid);
  if (!identity.birthId || !expectedMcpProcessName(identity.name)) {
    throw new Error('Cannot establish the current Node.js process birth identity.');
  }
  selfBirthId = identity.birthId;
  return selfBirthId;
};

const recordedBirthId = (record, pid) => {
  if (pid === record.childPid || pid === record.serverPid) return record.childBirthId;
  if (pid === record.launcherPid || pid === record.pid) return record.launcherBirthId;
  return undefined;
};

export const recordedMcpIdentityIsLive = (record, pid, identity) => {
  if (identity.name !== null && !expectedMcpProcessName(identity.name)) return false;
  const expectedBirthId = recordedBirthId(record, pid);
  if (expectedBirthId && identity.birthId && expectedBirthId !== identity.birthId) return false;
  return true;
};

export const recordedMcpPidIsLive = async (record, pid) => {
  if (!processAlive(pid)) return false;
  const identity = await inspectProcessIdentity(pid);
  return recordedMcpIdentityIsLive(record, pid, identity);
};

export const verifySkillBundle = async () => {
  const manifestPath = join(SKILL_ROOT, 'package', 'bundle-manifest.json');
  const manifest = await readJson(manifestPath);
  if (manifest.schemaVersion !== 1 || manifest.gitnexusVersion !== GITNEXUS_VERSION) {
    throw new Error(`Unsupported project Skill bundle manifest: ${manifestPath}`);
  }
  if (!manifest.files || typeof manifest.files !== 'object') {
    throw new Error(`Project Skill bundle manifest has no file hashes: ${manifestPath}`);
  }
  const expectedPaths = new Set(Object.keys(manifest.files));
  for (const [relativePath, expected] of Object.entries(manifest.files)) {
    const parts = relativePath.split('/');
    if (!relativePath || relativePath.includes('\\') || relativePath.startsWith('/') ||
        parts.some((part) => !part || part === '.' || part === '..') ||
        !/^[a-f0-9]{64}$/.test(expected)) {
      throw new Error(`Project Skill manifest path is not portable: ${relativePath}`);
    }
    const filePath = resolve(SKILL_ROOT, ...relativePath.split('/'));
    if (!isPathInside(SKILL_ROOT, filePath)) {
      throw new Error(`Project Skill manifest path escapes the bundle: ${relativePath}`);
    }
    if (await sha256File(filePath) !== expected) {
      throw new Error(`Project Skill integrity mismatch: ${relativePath}`);
    }
  }
  const actualPaths = [];
  const visit = async (directory) => {
    const entries = await opendir(directory);
    for await (const entry of entries) {
      const absolute = join(directory, entry.name);
      const info = await lstat(absolute);
      if (info.isSymbolicLink()) {
        throw new Error(`Project Skill contains a symbolic link: ${absolute}`);
      }
      if (info.isDirectory()) await visit(absolute);
      else if (info.isFile()) actualPaths.push(relative(SKILL_ROOT, absolute).split(sep).join('/'));
      else throw new Error(`Project Skill contains an unsupported entry: ${absolute}`);
    }
  };
  await visit(SKILL_ROOT);
  const extras = actualPaths.filter((path) =>
    path !== 'package/bundle-manifest.json' && !expectedPaths.has(path));
  if (extras.length > 0) {
    throw new Error(`Project Skill contains unmanifested files: ${extras.sort().join(', ')}`);
  }
  return {
    bundleVersion: manifest.bundleVersion,
    gitnexusVersion: manifest.gitnexusVersion,
    fileCount: Object.keys(manifest.files).length,
  };
};

export const assertWorkspaceRoot = async (context) => {
  const info = await lstat(context.workspaceRoot).catch(() => null);
  if (!info?.isDirectory()) throw new Error(`Workspace root does not exist: ${context.workspaceRoot}`);
  const canonical = await realpath(context.workspaceRoot);
  if (normalizedIdentityPath(canonical) !== normalizedIdentityPath(context.workspaceRoot)) {
    throw new Error(`Workspace root must be canonical: ${context.workspaceRoot} resolves to ${canonical}`);
  }
  return canonical;
};

export const currentUserHome = () => homedir();
