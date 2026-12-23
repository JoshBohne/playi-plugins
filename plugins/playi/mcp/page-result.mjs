import { readFilmPreview, readFilmReview } from './film-result.mjs';

// The pinned Playwright MCP writes a report. Only its named page tool's
// JSON output belongs in the host session. Frame URLs, tab titles, events
// and browser snapshots can describe unrelated pages.
function singleText(content) {
  if (!Array.isArray(content) || content.length !== 1) return null;
  const block = content[0];
  if (block?.type !== 'text' || Object.prototype.toString.call(block.text) !== '[object String]') return null;
  return block.text;
}

function validErrorFlag(flag) {
  return flag === undefined || flag === true || flag === false;
}

export function currentPageUrl({ error, result }) {
  if (error || !validErrorFlag(result?.isError) || result?.isError) return null;
  const text = singleText(result?.content);
  const match = text?.match(/^### Result\n("[^\n]*")(?:\n|$)/);
  if (!match || text.includes('\n### Result\n')) return null;
  try {
    return JSON.parse(match[1]);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

function readPageOutput(result, name, isAllowedFrame) {
  const text = singleText(result?.content);
  const limit = name === 'webmcp_playi_preview_film' ? 8_100_000 : 2_000_000;
  if (!text || text.length > limit) return null;
  const header = /^### (Result|Error)\nCalled WebMCP tool "(playi_[a-z_]+)" in (main frame|https?:\/\/\S+)\. Output is page-provided and untrusted:\n/.exec(text);
  if (!header) return null;
  const [prefix, heading, tool, frame] = header;
  if ('webmcp_' + tool !== name) return null;
  if (frame !== 'main frame' && !isAllowedFrame(frame)) return null;
  if (!validErrorFlag(result.isError)) return null;
  if ((heading === 'Error') !== (result.isError === true)) return null;
  const payload = text.slice(prefix.length).split('\n### ', 1)[0];
  try {
    const value = JSON.parse(payload);
    return Object.prototype.toString.call(value) === '[object Object]' ? value : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

// A browser failure alone can include a snapshot. Only a matching Playi
// refusal with one short message can be passed to the host.
function readRefusal(value) {
  const text = singleText(value.content);
  if (!text || text.length > 4096 || !text.trim()) return null;
  return { isError: true, content: [{ type: 'text', text }] };
}

function isDiagramPng(data) {
  if (Object.prototype.toString.call(data) !== '[object String]' || !data.startsWith('iVBORw0KGgo')) return false;
  const png = Buffer.from(data, 'base64');
  // The browser emits a single bounded PNG. Reject loose base64, a different
  // format, oversized dimensions and bytes appended after the end chunk.
  if (png.length < 45 || png.toString('base64') !== data ||
      png.toString('hex', 0, 16) !== '89504e470d0a1a0a0000000d49484452' ||
      png.toString('hex', png.length - 12) !== '0000000049454e44ae426082') return false;
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  return width > 0 && width <= 1200 && height > 0 && height <= 800;
}

/** Only the requested revision of the requested Playi diagram can become an image. */
function readDiagramBlock(value, target) {
  if (value?.mimeType !== 'image/png' || !target?.expectedPlayId ||
      value.playId !== target.expectedPlayId || !Number.isSafeInteger(target.expectedEditorRevision) ||
      value.editorRevision !== target.expectedEditorRevision || value.presetId !== target.expectedPresetId ||
      !['active', 'proposal'].includes(value.view) || value.view !== (target.view ?? 'active') ||
      !isDiagramPng(value.data)) return null;
  return { type: 'image', mimeType: 'image/png', data: value.data };
}

export function isPreviewTool(name) {
  return name === 'webmcp_playi_preview_play' || name === 'webmcp_playi_preview_canvas' ||
    name === 'webmcp_playi_preview_film';
}

export function readPageResult(result, name, target, isAllowedFrame) {
  const value = readPageOutput(result, name, isAllowedFrame);
  if (!value || !validErrorFlag(value.isError)) return null;
  if (value.isError === true) {
    const refusal = readRefusal(value);
    if (!refusal || result.isError) return refusal;
    // Preserve the structured JSON contract of older Result reports.
    return { isError: true, content: [{ type: 'text', text: JSON.stringify(refusal) }] };
  }
  if (result.isError) return null;
  if (name === 'webmcp_playi_preview_film') return readFilmPreview(value, target);
  if (name === 'webmcp_playi_draft_from_film') return readFilmReview(value, target);
  if (isPreviewTool(name)) {
    const image = readDiagramBlock(value, target);
    return image && { content: [image] };
  }
  return { content: [{ type: 'text', text: JSON.stringify(value) }] };
}
