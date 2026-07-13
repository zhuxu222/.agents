#!/usr/bin/env node

import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [runtimeArgument, deviceArgument] = process.argv.slice(2);
const requested = deviceArgument?.toLowerCase();
const emit = (result) => process.stdout.write(`GITNEXUS_PROBE_RESULT=${JSON.stringify(result)}\n`);

if (!runtimeArgument || !['cpu', 'dml', 'cuda'].includes(requested)) {
  emit({ ok: false, requested, error: 'Usage: probe-embedding.mjs <runtime-root> <cpu|dml|cuda>' });
  process.exitCode = 2;
} else {
  const modulePath = join(
    resolve(runtimeArgument),
    'node_modules',
    'gitnexus',
    'dist',
    'core',
    'embeddings',
    'embedder.js',
  );
  process.env.GITNEXUS_EMBEDDING_DEVICE = requested;
  let dispose;
  try {
    const embedder = await import(pathToFileURL(modulePath).href);
    dispose = embedder.disposeEmbedder;
    await embedder.initEmbedder();
    const vector = await embedder.embedText('GitNexus isolated workspace embedding probe');
    const actual = embedder.getCurrentDevice();
    const dimensions = vector?.length ?? 0;
    const finite = dimensions > 0 && Array.from(vector).every(Number.isFinite);
    const ok = actual === requested && dimensions === 384 && finite;
    emit({
      ok,
      requested,
      actual,
      dimensions,
      finite,
      error: ok ? undefined : 'Execution provider or embedding validation mismatch',
    });
    if (!ok) process.exitCode = 1;
  } catch (error) {
    emit({ ok: false, requested, error: error instanceof Error ? error.message : String(error) });
    process.exitCode = 1;
  } finally {
    if (typeof dispose === 'function') await dispose().catch(() => {});
  }
}
