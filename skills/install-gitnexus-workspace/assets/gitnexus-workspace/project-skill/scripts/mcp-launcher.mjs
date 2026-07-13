#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { access, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import {
  GITNEXUS_VERSION,
  READ_ONLY_MCP_TOOLS,
  assertNodeVersion,
  assertRuntimeReady,
  buildManagedEnvironment,
  createContext,
  inspectProcessIdentity,
  verifySkillBundle,
} from './lib/core.mjs';
import { assertWorkspaceReadyForMcp } from './lib/indexing.mjs';
import { createMcpFrameDecoder, encodeMcpMessage } from './lib/mcp.mjs';
import { loadWorkspaceConfig } from './lib/workspace.mjs';

const workspaceOption = (() => {
  const index = process.argv.indexOf('--workspace');
  if (index < 0) return undefined;
  if (!process.argv[index + 1]) throw new Error('--workspace requires a value.');
  return process.argv[index + 1];
})();

assertNodeVersion();
await verifySkillBundle();
const context = createContext(workspaceOption);
const config = await loadWorkspaceConfig(context);
await assertRuntimeReady(context);
await assertWorkspaceReadyForMcp(context, config);
const environment = await buildManagedEnvironment(context, config);

const mcpRunDir = join(context.runDir, 'mcp');
const recordPath = join(mcpRunDir, `${process.pid}.json`);
const writerLock = join(context.lockDir, 'writer.lock');
const writerActive = async () => access(writerLock).then(() => true).catch(() => false);
const startedAt = new Date().toISOString();
const launcherIdentity = await inspectProcessIdentity(process.pid);
if (!launcherIdentity.birthId) {
  throw new Error('Cannot establish the MCP launcher process birth identity.');
}
const writeRecord = async (childIdentity) => {
  const temporary = `${recordPath}.tmp`;
  await writeFile(temporary, `${JSON.stringify({
    pid: process.pid,
    launcherPid: process.pid,
    launcherBirthId: launcherIdentity.birthId,
    ...(Number.isInteger(childIdentity?.pid) ? {
      childPid: childIdentity.pid,
      ...(childIdentity.birthId ? { childBirthId: childIdentity.birthId } : {}),
    } : {}),
    hostname: hostname(),
    startedAt,
    workspaceRoot: context.workspaceRoot,
    workspaceId: context.workspaceId,
    platform: context.platform,
    version: GITNEXUS_VERSION,
    device: environment.GITNEXUS_EMBEDDING_DEVICE,
  }, null, 2)}\n`, 'utf8');
  await rename(temporary, recordPath);
};

if (await writerActive()) {
  process.stderr.write('[gitnexus-workspace] A workspace writer is active; MCP startup refused.\n');
  process.exit(1);
}
await mkdir(mcpRunDir, { recursive: true });
await writeRecord();
if (await writerActive()) {
  await rm(recordPath, { force: true });
  process.stderr.write('[gitnexus-workspace] A workspace writer started during MCP startup.\n');
  process.exit(1);
}

const child = spawn(process.execPath, [context.cliPath, 'mcp'], {
  cwd: context.workspaceRoot,
  env: environment,
  shell: false,
  stdio: ['pipe', 'pipe', 'inherit'],
  windowsHide: true,
});
try {
  const childIdentity = await inspectProcessIdentity(child.pid);
  await writeRecord({ pid: child.pid, birthId: childIdentity.birthId });
} catch (error) {
  if (!child.killed) child.kill();
  await rm(recordPath, { force: true });
  throw error;
}

let exiting = false;
const allowedTools = new Set(READ_ONLY_MCP_TOOLS);
const toolsListRequests = new Set();
const writeClientMessage = (message) =>
  process.stdout.write(encodeMcpMessage(message, 'ndjson'));
const failProxy = (error) => {
  process.stderr.write(`[gitnexus-workspace] Read-only MCP proxy failed: ${error.message}\n`);
  process.exitCode = 1;
  if (!child.killed) child.kill();
};
const clientDecoder = createMcpFrameDecoder((message) => {
  if (Array.isArray(message)) {
    writeClientMessage({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'JSON-RPC batch requests are disabled.' },
    });
    return;
  }
  if (message?.method === 'tools/call') {
    const toolName = message.params?.name;
    if (!allowedTools.has(toolName)) {
      if (message.id !== undefined) {
        writeClientMessage({
          jsonrpc: '2.0',
          id: message.id,
          error: {
            code: -32602,
            message: `Tool is disabled by workspace read-only policy: ${toolName ?? 'unknown'}`,
          },
        });
      }
      return;
    }
  }
  if (message?.method === 'tools/list' && message.id !== undefined) {
    toolsListRequests.add(message.id);
  }
  child.stdin.write(encodeMcpMessage(message));
}, failProxy);
const serverDecoder = createMcpFrameDecoder((message) => {
  if (Array.isArray(message)) {
    failProxy(new Error('GitNexus returned an unsupported JSON-RPC batch response.'));
    return;
  }
  if (message?.id !== undefined && toolsListRequests.delete(message.id) &&
      Array.isArray(message.result?.tools)) {
    message.result.tools = message.result.tools.filter((tool) => allowedTools.has(tool.name));
  }
  writeClientMessage(message);
}, failProxy);

process.stdin.on('data', clientDecoder.push);
process.stdin.on('end', () => child.stdin.end());
process.stdin.on('error', failProxy);
child.stdout.on('data', serverDecoder.push);
child.stdout.on('error', failProxy);

const cleanup = async () => {
  if (exiting) return;
  exiting = true;
  await rm(recordPath, { force: true });
};
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (!child.killed) child.kill(signal);
  });
}
child.on('error', async (error) => {
  process.stderr.write(`[gitnexus-workspace] MCP spawn failed: ${error.message}\n`);
  await cleanup();
  process.exitCode = 1;
});
child.on('exit', async (code, signal) => {
  await cleanup();
  if (signal) process.stderr.write(`[gitnexus-workspace] MCP exited on ${signal}.\n`);
  process.exitCode = code ?? 1;
});
process.on('exit', () => {
  try {
    rmSync(recordPath, { force: true });
  } catch {
    // A later cleanup --stale command can remove an interrupted record.
  }
});
