#!/usr/bin/env node

import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listFiles, sha256File, writeJsonAtomic } from './lib/core.mjs';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const skillRoot = resolve(scriptDir, '..');
const userRoot = resolve(skillRoot, '..', '..');
const projectRoot = join(
  skillRoot,
  'assets',
  'gitnexus-workspace',
  'project-skill',
);
const BUNDLE_VERSION = '2.1.4';
const GITNEXUS_VERSION = '1.6.9';

const portable = (from, path) => relative(from, path).split(sep).join('/');

const hashesFor = async (root, excluded) => {
  const output = {};
  for (const path of await listFiles(root)) {
    if (excluded.has(path)) continue;
    output[path] = await sha256File(join(root, ...path.split('/')));
  }
  return output;
};

const projectManifestPath = join(projectRoot, 'package', 'bundle-manifest.json');
const projectFiles = await hashesFor(projectRoot, new Set(['package/bundle-manifest.json']));
await writeJsonAtomic(projectManifestPath, {
  schemaVersion: 1,
  bundleVersion: BUNDLE_VERSION,
  gitnexusVersion: GITNEXUS_VERSION,
  files: projectFiles,
});

const installerManifestPath = join(skillRoot, 'package', 'bundle-manifest.json');
await writeJsonAtomic(installerManifestPath, {
  schemaVersion: 1,
  bundleVersion: BUNDLE_VERSION,
  gitnexusVersion: GITNEXUS_VERSION,
  files: await hashesFor(skillRoot, new Set(['package/bundle-manifest.json'])),
});

const userManifestPath = join(userRoot, 'user-root-manifest.json');
const userFiles = {};
for (const path of await listFiles(skillRoot)) {
  const absolute = join(skillRoot, ...path.split('/'));
  userFiles[portable(userRoot, absolute)] = await sha256File(absolute);
}
await writeJsonAtomic(userManifestPath, {
  schemaVersion: 1,
  bundleVersion: BUNDLE_VERSION,
  manager: 'install-gitnexus-workspace',
  files: userFiles,
});

process.stdout.write(`${JSON.stringify({
  bundleVersion: BUNDLE_VERSION,
  projectManifestPath,
  installerManifestPath,
  userManifestPath,
  projectFiles: Object.keys(projectFiles).length,
  userFiles: Object.keys(userFiles).length,
}, null, 2)}\n`);
