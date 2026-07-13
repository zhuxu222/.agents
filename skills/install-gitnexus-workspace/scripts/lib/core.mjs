import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import {
  access,
  copyFile,
  lstat,
  mkdir,
  opendir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export const JSON_INDENT = 2;

export const exists = async (path) => {
  try {
    await access(path, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
};

export const normalizeRelativePath = (value) => {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\\')) {
    throw new Error(`Manifest path must be a non-empty POSIX path: ${String(value)}`);
  }
  const parts = value.replace(/^\.\//, '').split('/');
  if (value.startsWith('/') || parts.some((part) => !part || part === '.' || part === '..')) {
    throw new Error(`Manifest path is not portable: ${value}`);
  }
  return parts.join('/');
};

export const isPathInside = (parent, child) => {
  const rel = relative(resolve(parent), resolve(child));
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
};

export const resolveInside = (root, portablePath) => {
  const normalized = normalizeRelativePath(portablePath);
  const result = resolve(root, ...normalized.split('/'));
  if (!isPathInside(root, result)) throw new Error(`Path escapes root: ${portablePath}`);
  return result;
};

export const assertNoSymlinkPath = async (root, descendant) => {
  const canonicalRoot = resolve(root);
  const target = resolve(descendant);
  if (!isPathInside(canonicalRoot, target)) throw new Error(`Path escapes workspace: ${target}`);
  const rel = relative(canonicalRoot, target);
  let current = canonicalRoot;
  for (const part of rel.split(sep).filter(Boolean)) {
    current = join(current, part);
    const info = await lstat(current).catch((error) => error?.code === 'ENOENT' ? null : Promise.reject(error));
    if (!info) break;
    if (info.isSymbolicLink()) throw new Error(`Symbolic links are forbidden in managed paths: ${current}`);
  }
};

const sameResolvedPath = (left, right) => {
  const a = resolve(left);
  const b = resolve(right);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
};

export const assertNoSymlinkAncestors = async (target) => {
  let existing = resolve(target);
  while (true) {
    const info = await lstat(existing).catch((error) =>
      error?.code === 'ENOENT' ? null : Promise.reject(error));
    if (info) {
      if (info.isSymbolicLink()) {
        throw new Error(`Symbolic links are forbidden in managed paths: ${existing}`);
      }
      const canonical = await realpath(existing);
      if (!sameResolvedPath(canonical, existing)) {
        throw new Error(`Managed path resolves through a link or junction: ${existing}`);
      }
      await assertNoSymlinkPath(existing, target);
      return;
    }
    const parent = dirname(existing);
    if (parent === existing) throw new Error(`Cannot resolve an existing ancestor for ${target}`);
    existing = parent;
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
  const temporary = join(dirname(path), `.${randomUUID()}.tmp`);
  await writeFile(temporary, `${JSON.stringify(value, null, JSON_INDENT)}\n`, 'utf8');
  await rename(temporary, path);
};

export const writeTextAtomic = async (path, value) => {
  await mkdir(dirname(path), { recursive: true });
  const temporary = join(dirname(path), `.${randomUUID()}.tmp`);
  await writeFile(temporary, value, 'utf8');
  await rename(temporary, path);
};

export const sha256File = async (path) =>
  createHash('sha256').update(await readFile(path)).digest('hex');

export const listFiles = async (root, current = root) => {
  const output = [];
  const directory = await opendir(current);
  for await (const entry of directory) {
    const absolute = join(current, entry.name);
    const info = await lstat(absolute);
    if (info.isSymbolicLink()) throw new Error(`Symbolic links are forbidden in payloads: ${absolute}`);
    if (info.isDirectory()) output.push(...await listFiles(root, absolute));
    else if (info.isFile()) output.push(relative(root, absolute).split(sep).join('/'));
    else throw new Error(`Unsupported payload entry: ${absolute}`);
  }
  return output.sort();
};

export const parseFileManifest = (manifest, { schemaVersion = 1 } = {}) => {
  if (manifest?.schemaVersion !== schemaVersion) {
    throw new Error(`Unsupported manifest schemaVersion: ${manifest?.schemaVersion}`);
  }
  const source = manifest.files;
  const entries = Array.isArray(source)
    ? source.map((entry) => [entry.path, entry.sha256])
    : Object.entries(source ?? {});
  if (entries.length === 0) throw new Error('Manifest must declare at least one file.');
  const files = new Map();
  for (const [rawPath, hash] of entries) {
    const path = normalizeRelativePath(rawPath);
    if (!/^[a-f0-9]{64}$/.test(hash ?? '')) throw new Error(`Invalid SHA-256 for ${path}`);
    if (files.has(path)) throw new Error(`Duplicate manifest path: ${path}`);
    files.set(path, hash);
  }
  return files;
};

export const verifyManifest = async (
  root,
  manifest,
  { allowExtra = [], manifestPath = undefined } = {},
) => {
  const expected = parseFileManifest(manifest);
  for (const [portablePath, hash] of expected) {
    const absolute = resolveInside(root, portablePath);
    const info = await lstat(absolute).catch(() => null);
    if (!info?.isFile() || info.isSymbolicLink()) throw new Error(`Missing or unsafe file: ${portablePath}`);
    const actual = await sha256File(absolute);
    if (actual !== hash) throw new Error(`Integrity mismatch: ${portablePath}`);
  }
  const ignored = new Set(allowExtra.map(normalizeRelativePath));
  if (manifestPath) ignored.add(normalizeRelativePath(manifestPath));
  const actualFiles = await listFiles(root);
  const extras = actualFiles.filter((path) => !expected.has(path) && !ignored.has(path));
  if (extras.length > 0) throw new Error(`Payload contains unmanifested files: ${extras.join(', ')}`);
  return { fileCount: expected.size, files: expected };
};

export const copyFiles = async (sourceRoot, targetRoot, portablePaths) => {
  for (const portablePath of portablePaths) {
    const source = resolveInside(sourceRoot, portablePath);
    const target = resolveInside(targetRoot, portablePath);
    const info = await lstat(source);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error(`Refusing unsafe source: ${source}`);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(source, target, fsConstants.COPYFILE_EXCL);
  }
};

export const copyTree = async (sourceRoot, targetRoot) => {
  const files = await listFiles(sourceRoot);
  await copyFiles(sourceRoot, targetRoot, files);
  return files;
};

export const replaceDirectoryAtomic = async (stage, target) => {
  if (resolve(dirname(stage)) !== resolve(dirname(target))) {
    throw new Error('Stage and target must share a parent for atomic replacement.');
  }
  const backup = join(dirname(target), `.${target.split(/[\\/]/).at(-1)}.backup-${randomUUID()}`);
  const hadTarget = await exists(target);
  try {
    if (hadTarget) await rename(target, backup);
    await rename(stage, target);
    if (hadTarget) await rm(backup, { recursive: true, force: true });
  } catch (error) {
    if (!(await exists(target)) && hadTarget && await exists(backup)) await rename(backup, target);
    throw error;
  } finally {
    await rm(stage, { recursive: true, force: true }).catch(() => {});
    await rm(backup, { recursive: true, force: true }).catch(() => {});
  }
};

export const runProcess = (command, args, options = {}) => {
  const {
    cwd = process.cwd(),
    env = process.env,
    inherit = false,
    timeoutMs = 0,
    allowFailure = false,
  } = options;
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    if (!inherit) {
      child.stdout?.setEncoding('utf8');
      child.stderr?.setEncoding('utf8');
      child.stdout?.on('data', (value) => { stdout += value; });
      child.stderr?.on('data', (value) => { stderr += value; });
    }
    let timer;
    if (timeoutMs > 0) timer = setTimeout(() => child.kill(), timeoutMs);
    child.once('error', (error) => {
      if (timer) clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code, signal) => {
      if (timer) clearTimeout(timer);
      const result = { code: code ?? 1, signal, stdout, stderr };
      if (!allowFailure && result.code !== 0) {
        reject(new Error(`${command} exited ${result.code}: ${stderr.trim() || stdout.trim()}`));
      } else resolvePromise(result);
    });
  });
};

export const parseArgs = (argv, commands) => {
  const args = [...argv];
  const command = args.shift();
  if (!commands.includes(command)) throw new Error(`Expected command: ${commands.join(' | ')}`);
  const options = {};
  while (args.length > 0) {
    const token = args.shift();
    if (!token.startsWith('--')) throw new Error(`Unexpected argument: ${token}`);
    const key = token.slice(2);
    if (['dry-run', 'force', 'json', 'keep-runtime'].includes(key)) options[key] = true;
    else {
      const value = args.shift();
      if (!value || value.startsWith('--')) throw new Error(`Option --${key} requires a value.`);
      options[key] = value;
    }
  }
  return { command, options };
};

export const printResult = (result, json = false) => {
  process.stdout.write(json
    ? `${JSON.stringify(result, null, JSON_INDENT)}\n`
    : `${result.message ?? JSON.stringify(result)}\n`);
};
