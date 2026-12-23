#!/usr/bin/env node
/**
 * Playi WebMCP bridge: a stdio MCP server that exposes the tools Playi registers
 * through WebMCP (`document.modelContext`) to Claude Code, Codex, and other MCP hosts.
 *
 * It runs a pinned Playwright MCP server, which opens Chrome with WebMCP enabled
 * and surfaces each page tool as `webmcp_<name>`, and filters that server down to
 * the Playi tools plus browser navigation. Playwright's click, type,
 * fill, read, and evaluate tools would let text on a page (a community play name, an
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
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { currentPageUrl, isPreviewTool, readPageResult } from './page-result.mjs';

export const PLAYWRIGHT_MCP_PACKAGE = '@playwright/mcp@0.0.87';

const ALLOWED_BROWSER_TOOLS = new Set(['browser_navigate']);
const ALLOWED_PROTOCOL_METHODS = new Set([
  'initialize',
  'notifications/initialized',
  'notifications/cancelled',
  'ping',
]);
const DEFAULT_ALLOWED_HOSTS = ['playi.app', 'www.playi.app'];
const PLAYI_START_URL = 'https://www.playi.app/playbook?surface=conversation';
const BLOCKED_TOOL_ERROR = -32601;
const INVALID_PARAMS_ERROR = -32602;
// Only discovery of a missing read can wait. A dispatched tool is never retried.
const DISCOVERY_DELAYS_MS = [200, 450, 950, 1800];
const PAGE_TOOLS_MISSING_MESSAGE =
  `Playi's tools are not on the page yet. Call browser_navigate with ${PLAYI_START_URL}. ` +
  'If the page asks the coach to sign in, ask them to sign in in the Chrome window, then try again.';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

export function loadPlayiTools() {
  return JSON.parse(fs.readFileSync(path.join(moduleDir, 'playi-tools.json'), 'utf8'));
}

export function isAllowedTool(name, playiToolNames = new Set(loadPlayiTools().map((tool) => tool.name))) {
  return ALLOWED_BROWSER_TOOLS.has(name) || playiToolNames.has(name);
}

/** Hostnames are exact unless a developer explicitly opts in to a wildcard. */
export function isAllowedNavigation(url, allowedHosts) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (parsed.protocol === 'http:' && !isLoopbackHost(parsed.hostname)) return false;
  return allowedHosts.some((host) =>
    host.startsWith('*.')
      ? parsed.hostname.endsWith(`.${host.slice(2)}`)
      : parsed.hostname === host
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
  if (message?.method !== 'tools/call') {
    if (ALLOWED_PROTOCOL_METHODS.has(message?.method)) return { forward: message };
    if (message?.id === undefined) return { drop: true };
    return { reply: errorResponse(message.id, BLOCKED_TOOL_ERROR,
      `The Playi plugin does not expose ${String(message?.method)}.`) };
  }
  return screenToolCall(message, state);
}

function screenToolCall(message, state) {
  // A tools/call without an id cannot be answered or screened with a reply, so it never reaches the browser.
  if (!isRequest(message, 'tools/call')) return { drop: true };

  const name = message.params?.name;
  if (!isAllowedTool(name, state.playiToolNames)) {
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
  return { forward: message };
}

/** Allowed live tools, plus every Playi tool the page has not registered yet. */
function mergeToolList(liveTools, state) {
  return [
    ...liveTools.filter((tool) => ALLOWED_BROWSER_TOOLS.has(tool?.name)),
    ...state.playiTools,
  ];
}

function stableSchema(value) {
  if (Array.isArray(value)) return value.map(stableSchema);
  if (Object.prototype.toString.call(value) === '[object Object]') {
    return Object.fromEntries(
      Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [key, stableSchema(nested)])
    );
  }
  return value;
}

function recordLivePageTools(tools, state) {
  state.livePageTools.clear();
  state.schemaDrift.clear();
  for (const tool of tools) {
    const expected = state.playiTools.find((candidate) => candidate.name === tool?.name);
    if (!expected) continue;
    if (JSON.stringify(stableSchema(expected.inputSchema)) !== JSON.stringify(stableSchema(tool.inputSchema))) {
      state.schemaDrift.add(tool.name);
    } else {
      state.livePageTools.add(tool.name);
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

function isFilmTool(name) {
  return name === 'webmcp_playi_preview_film' || name === 'webmcp_playi_draft_from_film';
}

function missingToolMessage(name) {
  return isFilmTool(name)
    ? 'Film tools are unavailable in this tab. Keep any unsaved work open. ' +
      'Check for an update to Playi and the plugin. After saving your work, reopen Playi ' +
      'from the plugin and have the coach create a new request.'
    : PAGE_TOOLS_MISSING_MESSAGE;
}

function missingPageTool({ id, params }) {
  const text = missingToolMessage(params.name);
  return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError: true } };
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
    interruptible: new Set(playiTools
      .filter(({ annotations }) => annotations?.readOnlyHint && !annotations.consequentialHint)
      .map(({ name }) => name)),
    livePageTools: new Set(),
    pendingToolLists: new Set(),
    schemaDrift: new Set(),
    internalRequests: new Map(),
    queuedCalls: [],
    activeCall: null,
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
  // A host request spans several child requests. Private IDs let us abandon
  // any phase without waiting for a reply or forwarding a late browser report.
  const internalPrefix = `playi-webmcp-${randomUUID()}-`;
  let sequence = 0;
  const requestInternal = (kind, params, context) => {
    const id = internalPrefix + ++sequence;
    if (context) state.activeCall.childId = id;
    state.internalRequests.set(id, { kind, context });
    send(child.stdin, { jsonrpc: '2.0', id, method: kind === 'list' ? 'tools/list' : 'tools/call', params });
  };
  const requestLiveTools = () => {
    requestInternal('list', {});
  };
  const checkOrigin = (phase, context) => {
    requestInternal('origin', {
      name: 'browser_evaluate',
      arguments: { function: '() => window.location.href' },
    }, { phase, ...context });
  };
  const forwardCall = (call) => requestInternal('tool', call.params, { call });
  const stopDiscovery = () => clearTimeout(state.activeCall?.discoveryTimer);
  const finishCall = () => {
    stopDiscovery();
    state.activeCall = null;
    if (state.queuedCalls.length) globalThis.queueMicrotask(startNextCall);
  };
  // Check the manifest when a call leaves the queue and each time discovery
  // returns. Nothing reaches a page tool until its origin and schema agree.
  const dispatchCall = (context) => {
    const { call, phase } = context;
    const { name } = call.params;
    if (state.schemaDrift.has(name)) {
      send(output, errorResponse(call.id, INVALID_PARAMS_ERROR,
        `${name} does not match the Playi plugin manifest. Update the plugin before calling it.`));
      finishCall();
    } else if (name === 'browser_navigate') forwardCall(call);
    else if (!phase) checkOrigin('before', context);
    else if (state.livePageTools.has(name)) forwardCall(call);
    else discoverMissingTool(context);
  };
  const startNextCall = () => {
    if (state.activeCall || !state.queuedCalls.length) return;
    const call = state.queuedCalls.shift();
    state.activeCall = { id: call.id };
    dispatchCall({ call });
  };
  const dispatchClient = (message) => {
    if (message?.method === 'notifications/cancelled' && message.id === undefined) {
      const requestId = message.params?.requestId;
      if (state.activeCall && state.activeCall.id === requestId) {
        const { childId } = state.activeCall;
        const pending = state.internalRequests.get(childId);
        // A dispatched save or navigation can finish even after cancellation.
        // Drain it privately before letting another call observe the page.
        if (pending?.kind === 'tool' && !state.interruptible.has(pending.context.call.params.name)) {
          pending.discard = true;
          return { drop: true };
        }
        if (pending) {
          state.internalRequests.delete(childId);
          send(child.stdin, { ...message, params: { ...message.params, requestId: childId } });
        }
        finishCall();
        return { drop: true };
      }
      const queued = state.queuedCalls.findIndex((call) => call.id === requestId);
      if (queued >= 0) {
        state.queuedCalls.splice(queued, 1);
        return { drop: true };
      }
    }
    const decision = screenClientMessage(message, state);
    if (!decision.forward || message.method !== 'tools/call') return decision;
    state.queuedCalls.push(message);
    startNextCall();
    return { drop: true };
  };

  const isAllowedFrame = (url) => isAllowedNavigation(url, state.allowedHosts);
  const answerVerifiedCall = ({ reply, name, target }) => {
    if (name !== 'browser_navigate') {
      const result = !reply.error && readPageResult(reply.result, name, target, isAllowedFrame);
      if (!result && isFilmTool(name)) {
        send(output, errorResponse(reply.id, -32603,
          'The film result could not be verified. Check the review in Playi before requesting new frames.'));
        return finishCall();
      }
      send(output, result
        ? { jsonrpc: '2.0', id: reply.id, result }
        : errorResponse(reply.id, -32603, isPreviewTool(name)
          ? 'Read fresh Playi context and confirm the requested diagram is available.'
          : 'Could not verify the Playi result. Check the play in Playi before repeating a call.'));

    } else if (reply.error || reply.result?.isError) {
      send(output, errorResponse(reply.id, -32603, 'Could not open the Playi page.'));
    } else {
      // Navigation responses may contain an untrusted redirect page. A fresh
      // snapshot is gated separately, so return only a verified success signal.
      send(output, { jsonrpc: '2.0', id: reply.id,
        result: { content: [{ type: 'text', text: 'Opened a verified Playi page.' }] } });
    }
    finishCall();
  };

  const discoverMissingTool = ({ call, snapshots = 0, waited = false }) => {
    // Playwright discovers tools on snapshots. Login or hydration can finish
    // after the first one. Recheck the origin after each wait, before sampling.
    if (snapshots === 0 || waited) {
      requestInternal('refresh', { name: 'browser_snapshot', arguments: { depth: 1 } },
        { call, snapshots: snapshots + 1 });
      return;
    }
    const delay = DISCOVERY_DELAYS_MS[snapshots - 1];
    if (delay && state.interruptible.has(call.params.name)) {
      state.activeCall.discoveryTimer = setTimeout(() => {
        checkOrigin('before', { call, snapshots, waited: true });
      }, delay);
      return;
    }
    send(output, missingPageTool(call));
    finishCall();
  };

  const handleInternalResponse = (message, { kind, context, discard }) => {
    if (discard) return finishCall();
    if (kind === 'tool') {
      const { call } = context;
      const { name, arguments: args } = call.params;
      return checkOrigin('after', {
        reply: { ...message, id: call.id }, name, target: args,
      });
    }
    // Keep snapshots private. Only consume the refreshed tool schemas.
    if (kind === 'refresh') return requestInternal('list', {}, context);
    if (kind === 'list') {
      recordLivePageTools(Array.isArray(message.result?.tools) ? message.result.tools : [], state);
      if (context?.call) checkOrigin('before', context);
      return;
    }
    if (!isAllowedFrame(currentPageUrl(message))) {
      state.livePageTools.clear();
      const before = context.phase === 'before';
      const { id } = before ? context.call : context.reply;
      const reason = before ? missingToolMessage(context.call.params.name)
        : 'Playi could not verify the result. Do not repeat the call. Check the play in Playi first.';
      send(output, errorResponse(id, INVALID_PARAMS_ERROR, reason));
      finishCall();
    } else if (context.phase === 'before') dispatchCall(context);
    else answerVerifiedCall(context);
  };

  const handleChildMessage = (message) => {
    if (message?.method === 'notifications/tools/list_changed') requestLiveTools();
    if (message?.id === undefined) return message;
    if (Object.prototype.toString.call(message.id) === '[object String]' && message.id.startsWith(internalPrefix)) {
      const internal = state.internalRequests.get(message.id);
      if (!internal) return null;
      state.internalRequests.delete(message.id);
      handleInternalResponse(message, internal);
      return null;
    }
    if (state.pendingToolLists.delete(JSON.stringify(message.id))) return answerToolList(message, state);
    return message;
  };

  onLines(input, (line) => {
    const parsed = parseJson(line);
    if (!parsed.ok) {
      child.stdin.write(`${line}\n`);
      return;
    }
    const messages = Array.isArray(parsed.value) ? parsed.value : [parsed.value];
    const decisions = messages.map(dispatchClient);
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
  input.on('end', () => {
    stopDiscovery();
    child.stdin.end();
  });
  child.once('exit', stopDiscovery);

  // Anything on the child's stdout that is not JSON (npx notices) is dropped.
  onLines(child.stdout, (line) => {
    const parsed = parseJson(line);
    if (!parsed.ok) return;
    const handled = (Array.isArray(parsed.value) ? parsed.value : [parsed.value])
      .map(handleChildMessage)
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

// Older Node releases lack import.meta.main. A host's plugin cache may be symlinked.
const entry = process.argv[1];
if (
  import.meta.main ??
  (entry && fs.existsSync(entry) && fs.realpathSync(entry) === fileURLToPath(import.meta.url))
) {
  main(process.argv.slice(2));
}
