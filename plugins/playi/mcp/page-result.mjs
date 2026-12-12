// The pinned Playwright MCP writes a report. Only its named page tool's
// JSON output belongs in the host session. Frame URLs, tab titles, events
// and browser snapshots can describe unrelated pages.
function readPageOutput(result,name) {
  const content = result?.content;
  if (result?.isError || !Array.isArray(content) || content.length !== 1) return null;
  const block = content[0];
  if (block?.type !== 'text' || Object.prototype.toString.call(block.text) !== '[object String]') return null;
  const text = block.text;
  if (text.length > 2_000_000) return null;
  const header = /^### Result\nCalled WebMCP tool "(playi_[a-z_]+)" in [^\r\n]+\. Output is page-provided and untrusted:\n/.exec(text);
  if (!header || 'webmcp_' + header[1] !== name) return null;
  const payload = text.slice(header[0].length).split('\n### ', 1)[0];
  try {
    const value = JSON.parse(payload);
    return Object.prototype.toString.call(value) === '[object Object]' ? value : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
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
      value.editorRevision !== target.expectedEditorRevision ||
      !['active', 'proposal'].includes(value.view) || value.view !== (target.view ?? 'active') ||
      !isDiagramPng(value.data)) return null;
  return { type: 'image', mimeType: 'image/png', data: value.data };
}

export function readPageResult(result, name, target) {
  const value = readPageOutput(result, name);
  if (!value) return null;
  if (name === 'webmcp_playi_preview_play') {
    const image = readDiagramBlock(value, target);
    return image && { content: [image] };
  }
  return {
    content: [{ type: 'text', text: JSON.stringify(value) }],
    ...(value.isError === true && { isError: true }),
  };
}
