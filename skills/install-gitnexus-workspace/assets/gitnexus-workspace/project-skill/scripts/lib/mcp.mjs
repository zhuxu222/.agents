import { spawn } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  GITNEXUS_VERSION,
  READ_ONLY_MCP_TOOLS,
  SKILL_ROOT,
  normalizeSlashes,
} from './core.mjs';

const MANAGED_CONFIG_BEGIN = '# BEGIN gitnexus-workspace managed';
const MANAGED_CONFIG_END = '# END gitnexus-workspace managed';

const tomlString = (value) => JSON.stringify(normalizeSlashes(value));

const managedCodexBlock = (context) => {
  const launcher = join(SKILL_ROOT, 'scripts', 'mcp-launcher.mjs');
  const tools = READ_ONLY_MCP_TOOLS.map((tool) => `  ${JSON.stringify(tool)}`).join(',\n');
  return `${MANAGED_CONFIG_BEGIN}\n` +
    `[mcp_servers.gitnexus]\n` +
    `command = ${tomlString(process.execPath)}\n` +
    `args = [${tomlString(launcher)}, "--workspace", ${tomlString(context.workspaceRoot)}]\n` +
    `cwd = ${tomlString(context.workspaceRoot)}\n` +
    `startup_timeout_sec = 30\n` +
    `tool_timeout_sec = 120\n` +
    `enabled_tools = [\n${tools}\n]\n` +
    `${MANAGED_CONFIG_END}\n`;
};

export async function configureCodex(context, { dryRun = false } = {}) {
  const configPath = join(context.workspaceRoot, '.codex', 'config.toml');
  const existing = await readFile(configPath, 'utf8').catch((error) => {
    if (error?.code === 'ENOENT') return '';
    throw error;
  });
  const block = managedCodexBlock(context);
  const managedPattern = new RegExp(
    `${MANAGED_CONFIG_BEGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?` +
    `${MANAGED_CONFIG_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\r?\\n?`,
  );
  let next;
  if (managedPattern.test(existing)) next = existing.replace(managedPattern, block);
  else {
    if (/^\s*\[mcp_servers\.gitnexus\]\s*$/m.test(existing)) {
      throw new Error('An unmanaged [mcp_servers.gitnexus] section already exists.');
    }
    next = `${existing.trimEnd()}${existing.trim() ? '\n\n' : ''}${block}`;
  }
  const changed = next !== existing;
  if (!dryRun && changed) {
    await mkdir(dirname(configPath), { recursive: true });
    const temporary = `${configPath}.${process.pid}.tmp`;
    await writeFile(temporary, next, 'utf8');
    await rename(temporary, configPath);
  }
  return { configPath, changed, dryRun, content: next };
}

export const createMcpFrameDecoder = (
  onMessage,
  onError = () => {},
  maxPayloadBytes = 16 * 1024 * 1024,
) => {
  let buffer = Buffer.alloc(0);
  const push = (chunk) => {
    buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    if (buffer.length > maxPayloadBytes + 8192) {
      onError(new Error(`MCP frame buffer exceeds ${maxPayloadBytes} bytes.`));
      buffer = Buffer.alloc(0);
      return;
    }
    while (buffer.length > 0) {
      let payload;
      const text = buffer.toString('utf8');
      if (/^Content-Length:/i.test(text)) {
        const crlfEnd = buffer.indexOf('\r\n\r\n');
        const lfEnd = buffer.indexOf('\n\n');
        const headerEnd = crlfEnd >= 0 && (lfEnd < 0 || crlfEnd <= lfEnd) ? crlfEnd : lfEnd;
        if (headerEnd < 0) break;
        const separatorLength = headerEnd === crlfEnd ? 4 : 2;
        const headers = buffer.subarray(0, headerEnd).toString('ascii');
        const match = headers.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          onError(new Error('MCP Content-Length header is malformed.'));
          buffer = Buffer.alloc(0);
          return;
        }
        const length = Number(match[1]);
        if (!Number.isSafeInteger(length) || length < 0 || length > maxPayloadBytes) {
          onError(new Error(`MCP Content-Length is invalid: ${match[1]}`));
          buffer = Buffer.alloc(0);
          return;
        }
        const payloadStart = headerEnd + separatorLength;
        if (buffer.length < payloadStart + length) break;
        payload = buffer.subarray(payloadStart, payloadStart + length).toString('utf8');
        buffer = buffer.subarray(payloadStart + length);
      } else {
        const lineEnd = buffer.indexOf('\n');
        if (lineEnd < 0) break;
        payload = buffer.subarray(0, lineEnd).toString('utf8').replace(/\r$/, '');
        buffer = buffer.subarray(lineEnd + 1);
        if (!payload.trim()) continue;
      }
      try {
        onMessage(JSON.parse(payload));
      } catch (error) {
        onError(new Error(`Non-JSON MCP payload: ${error.message}`));
      }
    }
  };
  return { push };
};

export const encodeMcpMessage = (message, framing = 'content-length') => {
  const json = JSON.stringify(message);
  if (framing === 'ndjson') return `${json}\n`;
  if (framing !== 'content-length') throw new Error(`Unsupported MCP framing: ${framing}`);
  return `Content-Length: ${Buffer.byteLength(json, 'utf8')}\r\n\r\n${json}`;
};

const collectMcpMessages = (child, timeoutMs = 30_000) => {
  const waiters = new Map();
  const decoder = createMcpFrameDecoder((message) => {
    if (message.id !== undefined && waiters.has(message.id)) {
      waiters.get(message.id).resolve(message);
      waiters.delete(message.id);
    }
  }, (error) => {
    for (const waiter of waiters.values()) waiter.reject(error);
    waiters.clear();
  });
  child.stdout.on('data', decoder.push);
  const waitFor = (id) => new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      waiters.delete(id);
      rejectPromise(new Error(`Timed out waiting for MCP response ${id}.`));
    }, timeoutMs);
    waiters.set(id, {
      resolve: (value) => { clearTimeout(timer); resolvePromise(value); },
      reject: (error) => { clearTimeout(timer); rejectPromise(error); },
    });
  });
  return { waitFor };
};

const extractFirstJsonValue = (text) => {
  if (typeof text !== 'string') throw new Error('MCP tool content is not text.');
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (start < 0) {
      if (character === '{' || character === '[') {
        start = index;
        depth = 1;
      }
      continue;
    }
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else if (character === '{' || character === '[') depth += 1;
    else if (character === '}' || character === ']') {
      depth -= 1;
      if (depth === 0) return JSON.parse(text.slice(start, index + 1));
    }
  }
  throw new Error('No complete JSON value found in MCP tool content.');
};

const toolResultJson = (response, toolName) => {
  if (response.error) throw new Error(`${toolName} RPC failed: ${JSON.stringify(response.error)}`);
  if (response.result?.isError === true) {
    throw new Error(`${toolName} returned an MCP error: ${JSON.stringify(response.result)}`);
  }
  const text = response.result?.content?.find((item) => item.type === 'text')?.text;
  return extractFirstJsonValue(text);
};

export async function validateMcp(context) {
  const launcher = join(SKILL_ROOT, 'scripts', 'mcp-launcher.mjs');
  const child = spawn(process.execPath, [launcher, '--workspace', context.workspaceRoot], {
    cwd: context.workspaceRoot,
    env: process.env,
    shell: false,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const stderr = [];
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => stderr.push(chunk));
  const protocol = collectMcpMessages(child);
  const send = (message) => child.stdin.write(encodeMcpMessage(message));
  try {
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'gitnexus-workspace-validator', version: '2.1.4' },
      },
    });
    const initialized = await protocol.waitFor(1);
    if (initialized.error) throw new Error(`MCP initialize failed: ${JSON.stringify(initialized.error)}`);
    if (initialized.result?.serverInfo?.name !== 'gitnexus' ||
        initialized.result?.serverInfo?.version !== GITNEXUS_VERSION) {
      throw new Error(`Unexpected MCP serverInfo: ${JSON.stringify(initialized.result?.serverInfo)}`);
    }
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const listed = await protocol.waitFor(2);
    if (listed.error) throw new Error(`MCP tools/list failed: ${JSON.stringify(listed.error)}`);
    const names = (listed.result?.tools ?? []).map((tool) => tool.name);
    if (JSON.stringify([...names].sort()) !== JSON.stringify([...READ_ONLY_MCP_TOOLS].sort())) {
      throw new Error(`Unexpected MCP tool set: ${JSON.stringify(names)}`);
    }
    send({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'list_repos', arguments: { limit: 200, offset: 0 } },
    });
    const repositories = toolResultJson(await protocol.waitFor(3), 'list_repos');
    if (!Array.isArray(repositories.repositories)) {
      throw new Error(`Invalid list_repos payload: ${JSON.stringify(repositories)}`);
    }
    send({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'rename', arguments: {} },
    });
    const blocked = await protocol.waitFor(4);
    if (blocked.error?.code !== -32602) {
      throw new Error(`Read-only proxy did not reject rename: ${JSON.stringify(blocked)}`);
    }
    return {
      ok: true,
      protocolVersion: initialized.result?.protocolVersion,
      tools: names,
      repositories: repositories.repositories,
      blockedWrite: blocked.error,
      stderr: stderr.join('').trim(),
    };
  } finally {
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((resolvePromise) => child.once('exit', resolvePromise));
      const graceful = await Promise.race([
        exited.then(() => true),
        new Promise((resolvePromise) => setTimeout(() => resolvePromise(false), 5_000)),
      ]);
      if (!graceful && child.exitCode === null && child.signalCode === null) child.kill();
    }
  }
}
