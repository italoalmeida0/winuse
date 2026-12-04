import { snapshotFile, lastScreenshotFile, readJson, writeJson } from './paths.js';

export const isRef = token => typeof token === 'string' && /^@?e\d+$/i.test(token.trim()) && token.trim().startsWith('@');

export function normalizeRef(token) {
  const clean = String(token).trim().toLowerCase();
  if (!/^@e\d+$/.test(clean)) throw new Error(`Invalid element ref: ${token}. Expected @e1, @e2, etc.`);
  return clean;
}

export function saveSnapshotState(home, snapshot) {
  writeJson(snapshotFile(home), {
    schema: 1,
    capturedAt: snapshot.capturedAt,
    window: snapshot.window,
    elements: snapshot.elements
  });
}

export function loadSnapshotState(home) {
  return readJson(snapshotFile(home), null);
}

export function getSavedRef(home, token) {
  const ref = normalizeRef(token);
  const state = loadSnapshotState(home);
  if (!state || !Array.isArray(state.elements)) {
    throw new Error('No saved snapshot found. Run "winuse snapshot" first.');
  }
  const element = state.elements.find(item => item.ref === ref);
  if (!element) {
    const count = state.elements.length;
    throw new Error(`Element ${ref} not found in the last snapshot (${count} element${count === 1 ? '' : 's'} saved). Run "winuse snapshot" again.`);
  }
  return { element, window: state.window, capturedAt: state.capturedAt };
}

export function saveLastScreenshot(home, meta) {
  writeJson(lastScreenshotFile(home), { schema: 1, ...meta });
}

export function loadLastScreenshot(home) {
  return readJson(lastScreenshotFile(home), null);
}

export function mapScreenshotPoint(home, x, y) {
  const meta = loadLastScreenshot(home);
  if (!meta) throw new Error('No saved screenshot metadata found. Run "winuse screenshot" first.');
  const screenX = Math.round(meta.origin.x + x * meta.scaleX);
  const screenY = Math.round(meta.origin.y + y * meta.scaleY);
  return { x: screenX, y: screenY, source: { x, y }, screenshot: meta.path };
}

export function parseCoordinateNumber(raw, label) {
  const text = String(raw).trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) throw new Error(`Invalid ${label} coordinate: ${raw}`);
  const value = Number(text);
  if (!Number.isFinite(value)) throw new Error(`Invalid ${label} coordinate: ${raw}`);
  return Math.round(value);
}

export function parseRegion(spec) {
  const parts = String(spec).split(',').map(part => part.trim());
  if (parts.length !== 4 || parts.some(p => !/^-?\d+$/.test(p))) {
    throw new Error(`Invalid region "${spec}". Expected x,y,width,height.`);
  }
  const [x, y, width, height] = parts.map(Number);
  if (width <= 0 || height <= 0) throw new Error('Region width and height must be positive integers.');
  return { x, y, width, height };
}
