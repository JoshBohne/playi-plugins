#!/usr/bin/env node
/**
 * Playi WebMCP bridge: a stdio MCP server that exposes the tools Playi registers
 * through WebMCP (`document.modelContext`) to Claude Code, Codex, and other MCP hosts.
 *
 * It runs a pinned Playwright MCP server, which opens Chrome with WebMCP enabled
 * and surfaces each page tool as `webmcp_<name>`, and filters that server down to
 * the Playi tools plus a few read-only browser tools. Playwright's click, type,
 * fill, and evaluate tools would let text on a page (a community play name, an
 * uploaded document) steer the signed-in coach's browser, so they are hidden from
 * `tools/list` and refused at `tools/call` without reaching the child.
 * `browser_navigate` is limited to Playi hosts for the same reason.
 *
 * Page tools only exist once a signed-in Playi page is open, and some hosts
 * (Codex) never re-list tools after `notifications/tools/list_changed`. So the
 * bridge always advertises the Playi tools from `playi-tools.json`, which is
 * generated from the web app's tool definitions, and re-lists the child itself
 * on every change to learn which page tools are live.
 *
 * MCP stdio carries one JSON-RPC message per line. The proxy never writes to
 * stdout except protocol messages; the child's stderr passes through.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLAYWRIGHT_MCP_PACKAGE = '@playwright/mcp@0.0.82';

const ALLOWED_BROWSER_TOOLS = new Set([
  'browser_close',
  'browser_navigate',
  'browser_navigate_back',
  'browser_snapshot',
  'browser_tabs',
  'browser_take_screenshot',
  'browser_wait_for',
]);
const PLAYI_WEBMCP_TOOL_PREFIX = 'webmcp_playi_';
const DEFAULT_ALLOWED_HOSTS = ['playi.app', 'localhost'];
const PLAYI_START_URL = 'https://www.playi.app/dashboard';
const INTERNAL_ID_PREFIX = 'playi-webmcp-internal-';
const BLOCKED_TOOL_ERROR = -32601;
const INVALID_PARAMS_ERROR = -32602;
const PAGE_TOOLS_MISSING_MESSAGE =
  `Playi's tools are not on the page yet. Call browser_navigate with ${PLAYI_START_URL}. ` +
  'If the page asks the coach to sign in, ask them to sign in in the Chrome window, then try again.';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

export function loadPlayiTools() {
  return JSON.parse(fs.readFileSync(path.join(moduleDir, 'playi-tools.json'), 'utf8'));
}

export function isAllowedTool(name) {
  return ALLOWED_BROWSER_TOOLS.has(name) || String(name).startsWith(PLAYI_WEBMCP_TOOL_PREFIX);
}

/** A host is allowed when it equals an allowed host or is a subdomain of one. */
export function isAllowedNavigation(url, allowedHosts) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (parsed.protocol === 'http:' && !isLoopbackHost(parsed.hostname)) return false;
  return allowedHosts.some(
    (host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`)
  );
}

function isLoopbackHost(hostname) {
  return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1';
}

function errorResponse(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function isRequest(message, method) {
  return message?.method === method && message.id !== undefined && message.id !== null;
}

/**
 * Decide what happens to one client→server message: forward it, or answer it
 * locally with an error. Remembers which responses need rewriting on the way back.
 */
function screenClientMessage(message, state) {
  if (isRequest(message, 'tools/list')) {
    state.pendingToolLists.add(JSON.stringify(message.id));
    return { forward: message };
  }
  if (message?.method !== 'tools/call') return { forward: message };
  // A tools/call without an id cannot be answered or screened with a reply, so it never reaches the browser.
  if (!isRequest(message, 'tools/call')) return { drop: true };

  const name = message.params?.name;
  if (!isAllowedTool(name)) {
    return {
      reply: errorResponse(
        message.id,
        BLOCKED_TOOL_ERROR,
        `The Playi plugin does not expose ${String(name)}. Use the webmcp_playi_* tools to change plays.`
      ),
    };
  }
  if (name === 'browser_navigate') {
    const url = message.params?.arguments?.url;
    if (!isAllowedNavigation(url, state.allowedHosts)) {
      return {
        reply: errorResponse(
          message.id,
          INVALID_PARAMS_ERROR,
          `The Playi plugin only opens Playi pages (${state.allowedHosts.join(', ')}). Refused: ${String(url)}`
        ),
      };
    }
  }
  if (state.playiToolNames.has(name)) state.pendingPlayiCalls.set(JSON.stringify(message.id), name);
  return { forward: message };
}

/** Allowed live tools, plus every Playi tool the page has not registered yet. */
function mergeToolList(liveTools, state) {
  const allowed = liveTools.filter((tool) => isAllowedTool(tool?.name));
  const liveNames = new Set(allowed.map((tool) => tool.name));
  return [...allowed, ...state.playiTools.filter((tool) => !liveNames.has(tool.name))];
}

function recordLivePageTools(tools, state) {
  state.livePageTools = new Set(
    tools.map((tool) => tool?.name).filter((name) => state.playiToolNames.has(name))
  );
  for (const tool of tools) {
    const expected = state.playiTools.find((candidate) => candidate.name === tool?.name);
    if (!expected || state.warnedSchemaDrift.has(tool.name)) continue;
    if (JSON.stringify(expected.inputSchema) !== JSON.stringify(tool.inputSchema)) {
      state.warnedSchemaDrift.add(tool.name);
      process.stderr.write(
        `playi-webmcp: ${tool.name} input schema on the page differs from playi-tools.json; regenerate the plugin manifest.\n`
      );
    }
  }
}

/** A client's tools/list answer, merged with the Playi tools the page has not registered. */
function answerToolList(message, state) {
  if (!Array.isArray(message.result?.tools)) return message;
  recordLivePageTools(message.result.tools, state);
  return {
    ...message,
    result: { ...message.result, tools: mergeToolList(message.result.tools, state) },
  };
}

/** A Playi call that failed because the page had not registered the tool gets sign-in guidance. */
function answerPlayiCall(message, key, state) {
  const playiTool = state.pendingPlayiCalls.get(key);
  state.pendingPlayiCalls.delete(key);
  const failed = message.error !== undefined || message.result?.isError === true;
  if (!playiTool || !failed || state.livePageTools.has(playiTool)) return message;
  return {
    jsonrpc: '2.0',
    id: message.id,
    result: { content: [{ type: 'text', text: PAGE_TOOLS_MISSING_MESSAGE }], isError: true },
  };
}

/**
 * Handle one server→client message. Returns the message to send to the client,
 * or null when the message answered one of the bridge's own requests.
 */
function handleServerMessage(message, state, requestLiveTools) {
  if (message?.method === 'notifications/tools/list_changed') requestLiveTools();
  if (message?.id === undefined) return message;

  const key = JSON.stringify(message.id);
  if (state.internalRequestIds.delete(key)) {
    if (Array.isArray(message.result?.tools)) recordLivePageTools(message.result.tools, state);
    return null;
  }
  if (state.pendingToolLists.delete(key)) return answerToolList(message, state);
  return answerPlayiCall(message, key, state);
}

/** Split a stream into newline-delimited lines, holding partial chunks until complete. */
function onLines(stream, handleLine) {
  let buffered = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    buffered += chunk;
    let newline = buffered.indexOf('\n');
    while (newline !== -1) {
      const line = buffered.slice(0, newline).replace(/\r$/, '');
      buffered = buffered.slice(newline + 1);
      if (line.trim() !== '') handleLine(line);
      newline = buffered.indexOf('\n');
    }
  });
  stream.on('end', () => {
    if (buffered.trim() !== '') handleLine(buffered);
    buffered = '';
  });
}

function parseJson(line) {
  try {
    return { ok: true, value: JSON.parse(line) };
  } catch {
    return { ok: false };
  }
}

/**
 * Connect a client (input/output) to a child MCP server process, filtering
 * the traffic. Returns the child so callers can observe its lifecycle.
 */
export function startProxy({
  command,
  args,
  input,
  output,
  allowedHosts = DEFAULT_ALLOWED_HOSTS,
  playiTools = loadPlayiTools(),
}) {
  const state = {
    allowedHosts,
    playiTools,
    playiToolNames: new Set(playiTools.map((tool) => tool.name)),
    livePageTools: new Set(),
    pendingToolLists: new Set(),
    pendingPlayiCalls: new Map(),
    warnedSchemaDrift: new Set(),
    internalRequestIds: new Set(),
  };
  const child = spawn(command, args, {
    stdio: ['pipe', 'pipe', 'inherit'],
    shell: process.platform === 'win32',
  });
  // A write can race the child's exit; the exit handler owns shutdown, so report and move on.
  child.stdin.on('error', (error) => {
    process.stderr.write(`playi-webmcp: browser server input closed: ${error.message}\n`);
  });
  const send = (stream, message) => stream.write(`${JSON.stringify(message)}\n`);
  let internalRequests = 0;
  const requestLiveTools = () => {
    internalRequests += 1;
    const id = `${INTERNAL_ID_PREFIX}${internalRequests}`;
    state.internalRequestIds.add(JSON.stringify(id));
    send(child.stdin, { jsonrpc: '2.0', id, method: 'tools/list', params: {} });
  };

  onLines(input, (line) => {
    const parsed = parseJson(line);
    if (!parsed.ok) {
      child.stdin.write(`${line}\n`);
      return;
    }
    const messages = Array.isArray(parsed.value) ? parsed.value : [parsed.value];
    const decisions = messages.map((message) => screenClientMessage(message, state));
    const forwarded = decisions.filter((d) => 'forward' in d).map((d) => d.forward);
    const replies = decisions.filter((d) => 'reply' in d).map((d) => d.reply);
    if (Array.isArray(parsed.value)) {
      if (forwarded.length > 0) send(child.stdin, forwarded);
      if (replies.length > 0) send(output, replies);
      return;
    }
    if (forwarded.length > 0) send(child.stdin, forwarded[0]);
    if (replies.length > 0) send(output, replies[0]);
  });
  input.on('end', () => child.stdin.end());

  // Anything on the child's stdout that is not JSON (npx notices) is dropped.
  onLines(child.stdout, (line) => {
    const parsed = parseJson(line);
    if (!parsed.ok) return;
    const handled = (Array.isArray(parsed.value) ? parsed.value : [parsed.value])
      .map((message) => handleServerMessage(message, state, requestLiveTools))
      .filter((message) => message !== null);
    if (handled.length === 0) return;
    send(output, Array.isArray(parsed.value) ? handled : handled[0]);
  });

  return child;
}

function readFlag(argv, flag) {
  const index = argv.indexOf(flag);
  return index === -1 ? undefined : argv[index + 1];
}

function readAllFlags(argv, flag) {
  return argv.flatMap((value, index) =>
    value === flag && argv[index + 1] ? [argv[index + 1]] : []
  );
}

function main(argv) {
  // Claude Code sets CLAUDE_PLUGIN_DATA to a directory that survives plugin updates.
  // Codex does not pass it to MCP servers, so it uses the fallback.
  const dataDir =
    readFlag(argv, '--data-dir') ??
    process.env.CLAUDE_PLUGIN_DATA ??
    path.join(os.homedir(), '.playi', 'webmcp');
  const allowedHosts = [...DEFAULT_ALLOWED_HOSTS, ...readAllFlags(argv, '--allow-host')];

  const child = startProxy({
    command: 'npx',
    args: [
      '-y',
      PLAYWRIGHT_MCP_PACKAGE,
      '--config',
      path.join(moduleDir, 'playwright-mcp.config.json'),
      // The Chrome profile keeps the coach signed in between sessions.
      '--user-data-dir',
      path.join(dataDir, 'chrome-profile'),
      // Snapshots and screenshots stay out of the coach's working directory.
      '--output-dir',
      path.join(dataDir, 'output'),
    ],
    input: process.stdin,
    output: process.stdout,
    allowedHosts,
  });

  const stop = () => {
    if (child.exitCode === null) child.kill('SIGTERM');
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  process.on('exit', stop);
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
  child.on('error', (error) => {
    process.stderr.write(
      `playi-webmcp: could not start ${PLAYWRIGHT_MCP_PACKAGE}: ${error.message}\n`
    );
    process.exit(1);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
