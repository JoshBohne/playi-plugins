import { createHash } from 'node:crypto';

// This reader runs in the standalone plugin. Only Chrome's selected contact
// sheet can cross the browser boundary, never links, audio or page metadata.
const idFormat = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const isText = (value) => Object.prototype.toString.call(value) === '[object String]';
const isId = (id) => isText(id) && idFormat.test(id);

function matchesCanvas(bytes, pos, length) {
  return length === 17 && bytes[pos + 4] === 8 && bytes[pos + 9] === 3 &&
    bytes.readUInt16BE(pos + 5) === 1422 && bytes.readUInt16BE(pos + 7) === 1536;
}

// The default sRGB Chrome canvas emits this JFIF header and a fixed color
// profile. Do not pass through arbitrary APP bytes, including a second profile.
const jfif = Buffer.from('ffe000104a46494600010100000100010000', 'hex');
const srgbProfile = 'f47e7d60d3b19f2dd03dd94389d6a19b9b6b06b0524aa2304e7e481e935fddb1';
function allowedSegment(bytes, tag, pos, length) {
  if (tag === 0xffe0) return pos === 2 && bytes.subarray(pos, pos + 2 + length).equals(jfif);
  if (tag === 0xffe2) {
    if (pos !== 2 + jfif.length || length !== 472) return false;
    return createHash('sha256').update(bytes.subarray(pos, pos + 2 + length)).digest('hex') === srgbProfile;
  }
  return tag === 0xffdb || tag === 0xffc4;
}

// In a single baseline scan, FF inside compressed data must be followed
// by a zero byte. Another marker would mean a second scan or trailing data.
function singleScan(bytes, start) {
  for (let i = start; i < bytes.length - 2; i++) {
    if (bytes[i] === 0xff && bytes[i + 1] !== 0) return false;
  }
  return true;
}

function baselineSheet(bytes) {
  let frame = false;
  for (let pos = 2; pos + 4 < bytes.length - 2;) {
    const tag = bytes.readUInt16BE(pos);
    const length = bytes.readUInt16BE(pos + 2);
    const next = pos + 2 + length;
    if (length < 2 || next >= bytes.length - 2) return false;
    if (tag === 0xffc0) {
      if (frame || !matchesCanvas(bytes, pos, length)) return false;
      frame = true;
    } else if (tag === 0xffda) {
      return frame && length === 12 && singleScan(bytes, next);
    } else if (!allowedSegment(bytes, tag, pos, length)) return false;
    pos = next;
  }
  return false;
}

function selectedSheet(data) {
  if (!isText(data) || !data.startsWith('/9j/') || data.length > 8_000_000) return false;
  const bytes = Buffer.from(data, 'base64');
  if (bytes.toString('base64') !== data || bytes.length < 64 ||
      bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return false;
  return baselineSheet(bytes);
}

export function selectedClip(input) {
  const { kind, snapMs, endMs, direction } = input ?? {};
  if (kind !== 'film' || !Number.isSafeInteger(snapMs) || !Number.isSafeInteger(endMs) ||
      snapMs < 0 || endMs > 86_400_000 || endMs - snapMs < 500 || endMs - snapMs > 12_000 ||
      !['up', 'down', 'left', 'right'].includes(direction)) return null;
  return { kind, snapMs, endMs, direction };
}

export function readFilmPreview(value, target) {
  const { requestId, reviewId, focus, data, mimeType } = value;
  if (!isId(requestId) || requestId !== target?.requestId || requestId === reviewId ||
      !isId(reviewId) || !isText(focus) || focus.length > 500) return null;
  const clip = selectedClip(value.clip);
  if (!clip || mimeType !== 'image/jpeg' || !selectedSheet(data)) return null;
  return { content: [
    { type: 'text', text: JSON.stringify({ reviewId, clip, focus }) },
    { type: 'image', mimeType, data },
  ] };
}

export function readFilmReview(value, target) {
  const { reviewId, status, saved, offense, defense, warnings } = value;
  if (!isId(reviewId) || reviewId !== target?.reviewId || status !== 'review_ready' || saved !== false ||
      !Number.isSafeInteger(offense) || offense < 1 || offense > 22 ||
      !Number.isSafeInteger(defense) || defense < 0 || defense > 22 ||
      !Number.isSafeInteger(warnings) || warnings < 0) return null;
  return { content: [{ type: 'text', text: JSON.stringify({ status, saved, offense, defense, warnings }) }] };
}
