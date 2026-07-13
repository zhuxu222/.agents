import { randomUUID } from 'node:crypto';
import { lstat, mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import {
  assertNoSymlinkAncestors,
  assertNoSymlinkPath,
  copyFiles,
  copyTree,
  exists,
  parseFileManifest,
  readJson,
  replaceDirectoryAtomic,
  resolveInside,
  sha256File,
  verifyManifest,
  writeJsonAtomic,
} from './core.mjs';
import { validateWorkspaceConfig } from '../../assets/gitnexus-workspace/project-skill/scripts/lib/workspace.mjs';

export const PROJECT_SKILL_NAME = 'gitnexus-workspace';

export const verifyStaticSkill = async (skillRoot) => {
  const relativeManifest = 'package/bundle-manifest.json';
  const manifestPath = join(skillRoot, 'package', 'bundle-manifest.json');
  const manifest = await readJson(manifestPath);
  const { fileCount } = await verifyManifest(skillRoot, manifest, { manifestPath: relativeManifest });
  return {
    fileCount,
    bundleVersion: manifest.bundleVersion,
    gitnexusVersion: manifest.gitnexusVersion,
    manifestPath,
  };
};

export const deployProjectSkill = async ({
  source,
  workspaceRoot,
  dryRun = false,
  force = false,
  managed = false,
}) => {
  const verified = await verifyStaticSkill(source);
  const skillsRoot = join(workspaceRoot, '.agents', 'skills');
  const target = join(skillsRoot, PROJECT_SKILL_NAME);
  await assertNoSymlinkPath(workspaceRoot, target);
  const present = await exists(target);
  if (present && !managed && !force) {
    throw new Error(`Refusing to replace unmanaged project Skill: ${target}. Re-run with --force to adopt it.`);
  }
  if (dryRun) {
    return { changed: true, dryRun: true, source, target, ...verified };
  }
  await mkdir(skillsRoot, { recursive: true });
  const stage = join(skillsRoot, `.${PROJECT_SKILL_NAME}.stage-${randomUUID()}`);
  await rm(stage, { recursive: true, force: true });
  await mkdir(stage, { recursive: false });
  try {
    await copyTree(source, stage);
    await verifyStaticSkill(stage);
    await replaceDirectoryAtomic(stage, target);
  } catch (error) {
    await rm(stage, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  return { changed: true, target, ...verified };
};

export const ensureWorkspaceConfig = async ({ defaultsPath, configPath, dryRun = false }) => {
  let rawDefaults;
  let defaults;
  try {
    rawDefaults = await readJson(defaultsPath);
    defaults = validateWorkspaceConfig(rawDefaults);
  } catch (error) {
    throw new Error(`Default workspace configuration is invalid: ${defaultsPath}: ${error.message}`);
  }
  if (await exists(configPath)) {
    let current;
    try {
      current = validateWorkspaceConfig(await readJson(configPath));
    } catch (error) {
      throw new Error(
        `Unsupported workspace configuration at ${configPath}; ` +
        `migrate it explicitly to schemaVersion 2: ${error.message}`,
      );
    }
    return { created: false, configPath, schemaVersion: current.schemaVersion };
  }
  if (!dryRun) await writeJsonAtomic(configPath, rawDefaults);
  return { created: true, dryRun, configPath, schemaVersion: defaults.schemaVersion };
};

export const publishUserRoot = async ({
  sourceRoot,
  manifestPath,
  targetAgentsRoot,
  dryRun = false,
  force = false,
}) => {
  await assertNoSymlinkAncestors(targetAgentsRoot);
  const targetRootInfo = await lstat(targetAgentsRoot).catch((error) => error?.code === 'ENOENT' ? null : Promise.reject(error));
  if (targetRootInfo?.isSymbolicLink() || (targetRootInfo && !targetRootInfo.isDirectory())) {
    throw new Error(`Target user .agents root must be a real directory: ${targetAgentsRoot}`);
  }
  const manifest = await readJson(manifestPath);
  const files = parseFileManifest(manifest);
  const prefix = 'skills/install-gitnexus-workspace/';
  for (const path of files.keys()) {
    if (!path.startsWith(prefix)) {
      throw new Error(`User-root manifest may only manage ${prefix}: ${path}`);
    }
    const actual = await sha256File(resolveInside(sourceRoot, path));
    if (actual !== files.get(path)) throw new Error(`Source integrity mismatch: ${path}`);
  }

  const sourceSkillRoot = join(sourceRoot, 'skills', 'install-gitnexus-workspace');
  const targetSkillRoot = join(targetAgentsRoot, 'skills', 'install-gitnexus-workspace');
  await assertNoSymlinkAncestors(targetSkillRoot);
  if (resolve(sourceSkillRoot) === resolve(targetSkillRoot)) {
    return { changed: false, reason: 'source-is-target', target: targetSkillRoot };
  }
  const statePath = join(targetAgentsRoot, '.managed', 'install-gitnexus-workspace.json');
  await assertNoSymlinkAncestors(statePath);
  const priorState = await readJson(statePath, null);
  const present = await exists(targetSkillRoot);
  const sourceManifestSha256 = await sha256File(manifestPath);
  const relativeFiles = [...files.keys()].map((path) => path.slice(prefix.length));
  const sourceFileHashes = Object.fromEntries(relativeFiles.map((path) => [path, files.get(`${prefix}${path}`)]));
  let priorManaged = false;
  if (priorState?.schemaVersion === 1 &&
      priorState?.manager === 'install-gitnexus-workspace' &&
      resolve(priorState?.target ?? '') === resolve(targetSkillRoot) &&
      /^[a-f0-9]{64}$/.test(priorState?.sourceManifestSha256 ?? '') &&
      priorState?.files && !Array.isArray(priorState.files)) {
    try {
      parseFileManifest({ schemaVersion: 1, files: priorState.files });
      priorManaged = true;
    } catch {
      priorManaged = false;
    }
  }
  if (present && !priorManaged && !force) {
    throw new Error(`Refusing to replace unmanaged user Skill: ${targetSkillRoot}. Use --force to adopt it.`);
  }
  if (present && priorManaged && !force) {
    try {
      await verifyManifest(targetSkillRoot, { schemaVersion: 1, files: priorState.files });
    } catch (error) {
      throw new Error(`Managed user Skill drifted: ${error.message}. Use --force only after reviewing the changes.`);
    }
  }
  let targetMatchesSource = false;
  if (present) {
    targetMatchesSource = await verifyManifest(
      targetSkillRoot,
      { schemaVersion: 1, files: sourceFileHashes },
    ).then(() => true, () => false);
  }
  const stateMatchesSource = priorManaged &&
    priorState.sourceManifestSha256 === sourceManifestSha256 &&
    JSON.stringify(priorState.files) === JSON.stringify(sourceFileHashes);
  if (targetMatchesSource && stateMatchesSource) {
    return { changed: false, target: targetSkillRoot, fileCount: files.size, statePath };
  }
  if (dryRun) {
    return { changed: true, dryRun: true, target: targetSkillRoot, fileCount: files.size };
  }

  const targetSkillsRoot = dirname(targetSkillRoot);
  await mkdir(targetSkillsRoot, { recursive: true });
  await mkdir(dirname(statePath), { recursive: true });
  await assertNoSymlinkAncestors(targetSkillRoot);
  await assertNoSymlinkAncestors(statePath);
  const stage = join(targetSkillsRoot, `.install-gitnexus-workspace.stage-${randomUUID()}`);
  await mkdir(stage, { recursive: false });
  const backup = join(targetSkillsRoot, `.install-gitnexus-workspace.backup-${randomUUID()}`);
  const hadTarget = await exists(targetSkillRoot);
  let cleanupWarning = null;
  try {
    await copyFiles(sourceSkillRoot, stage, relativeFiles);
    for (const path of relativeFiles) {
      const expected = files.get(`${prefix}${path}`);
      if (await sha256File(resolveInside(stage, path)) !== expected) {
        throw new Error(`Staged user Skill integrity mismatch: ${path}`);
      }
    }
    if (hadTarget) await rename(targetSkillRoot, backup);
    await rename(stage, targetSkillRoot);
    try {
      await writeJsonAtomic(statePath, {
        schemaVersion: 1,
        manager: 'install-gitnexus-workspace',
        sourceManifestSha256,
        installedAt: new Date().toISOString(),
        target: targetSkillRoot,
        files: sourceFileHashes,
      });
    } catch (stateError) {
      await rm(targetSkillRoot, { recursive: true, force: true }).catch(() => {});
      if (hadTarget && await exists(backup)) await rename(backup, targetSkillRoot);
      if (priorState) await writeJsonAtomic(statePath, priorState).catch(() => {});
      else await rm(statePath, { force: true }).catch(() => {});
      throw stateError;
    }
    if (hadTarget) {
      await rm(backup, { recursive: true, force: true }).catch((error) => {
        cleanupWarning = `Published successfully but could not remove backup ${backup}: ${error.message}`;
      });
    }
  } catch (error) {
    await rm(stage, { recursive: true, force: true }).catch(() => {});
    if (!(await exists(targetSkillRoot)) && hadTarget && await exists(backup)) {
      await rename(backup, targetSkillRoot).catch(() => {});
    }
    throw error;
  }
  return {
    changed: true,
    target: targetSkillRoot,
    fileCount: files.size,
    statePath,
    warnings: cleanupWarning ? [cleanupWarning] : [],
  };
};
