import fs from 'node:fs';
import path from 'node:path';
import koffi from 'koffi';
import { user32, gdi32, ensureDpiAwareness } from './win32.js';
import { getVirtualDesktopBounds, getMonitor } from './monitors.js';
import { resolveWindow, stripHandle } from './windows.js';
import { bgraToRgba, cropRgba, scaleRgba, annotateRgba, encodePng } from './png.js';
import { stateDir } from './paths.js';
import { saveLastScreenshot, saveSnapshotState } from './refs.js';
import { takeSnapshotReady } from './uia.js';

const BITMAPINFOHEADER = koffi.struct('BITMAPINFOHEADER', {
  biSize: 'uint32',
  biWidth: 'int32',
  biHeight: 'int32',
  biPlanes: 'uint16',
  biBitCount: 'uint16',
  biCompression: 'uint32',
  biSizeImage: 'uint32',
  biXPelsPerMeter: 'int32',
  biYPelsPerMeter: 'int32',
  biClrUsed: 'uint32',
  biClrImportant: 'uint32'
});

const GetDC = user32.func('void* __stdcall GetDC(void*)');
const ReleaseDC = user32.func('int32 __stdcall ReleaseDC(void*, void*)');
const PrintWindow = user32.func('int32 __stdcall PrintWindow(void*, void*, uint32)');
const CreateCompatibleDC = gdi32.func('void* __stdcall CreateCompatibleDC(void*)');
const CreateCompatibleBitmap = gdi32.func('void* __stdcall CreateCompatibleBitmap(void*, int32, int32)');
const SelectObject = gdi32.func('void* __stdcall SelectObject(void*, void*)');
const BitBlt = gdi32.func('int32 __stdcall BitBlt(void*, int32, int32, int32, int32, void*, int32, int32, uint32)');
const GetDIBits = gdi32.func('int32 __stdcall GetDIBits(void*, void*, uint32, uint32, void*, _Inout_ BITMAPINFOHEADER*, uint32)');
const DeleteObject = gdi32.func('int32 __stdcall DeleteObject(void*)');
const DeleteDC = gdi32.func('int32 __stdcall DeleteDC(void*)');

const SRCCOPY = 0x00CC0020;
const CAPTUREBLT = 0x40000000;
const BI_RGB = 0;
const DIB_RGB_COLORS = 0;
const PW_RENDERFULLCONTENT = 0x00000002;

function readBitmapRgba(memDC, bitmap, width, height) {
  const header = {
    biSize: koffi.sizeof(BITMAPINFOHEADER),
    biWidth: width,
    biHeight: -height, // top-down DIB
    biPlanes: 1,
    biBitCount: 32,
    biCompression: BI_RGB,
    biSizeImage: 0,
    biXPelsPerMeter: 0,
    biYPelsPerMeter: 0,
    biClrUsed: 0,
    biClrImportant: 0
  };
  const bgra = Buffer.allocUnsafe(width * height * 4);
  const lines = GetDIBits(memDC, bitmap, 0, height, bgra, header, DIB_RGB_COLORS);
  if (!lines) throw new Error('GetDIBits failed while capturing screen pixels.');
  return bgraToRgba(bgra, width, height);
}

export function captureRegionRgba(x, y, width, height) {
  ensureDpiAwareness();
  if (width <= 0 || height <= 0) throw new Error(`Invalid capture dimensions: ${width}x${height}`);
  const screenDC = GetDC(null);
  if (!screenDC) throw new Error('GetDC(NULL) failed.');
  let memDC = null, bitmap = null, prev = null;
  try {
    memDC = CreateCompatibleDC(screenDC);
    if (!memDC) throw new Error('CreateCompatibleDC failed.');
    bitmap = CreateCompatibleBitmap(screenDC, width, height);
    if (!bitmap) throw new Error('CreateCompatibleBitmap failed.');
    prev = SelectObject(memDC, bitmap);
    if (!BitBlt(memDC, 0, 0, width, height, screenDC, x, y, SRCCOPY | CAPTUREBLT)) {
      throw new Error('BitBlt screen capture failed.');
    }
    return readBitmapRgba(memDC, bitmap, width, height);
  } finally {
    if (prev && memDC) SelectObject(memDC, prev);
    if (bitmap) DeleteObject(bitmap);
    if (memDC) DeleteDC(memDC);
    ReleaseDC(null, screenDC);
  }
}

function isBlankRgba(rgba) {
  // Sample stride to check whether PrintWindow yielded an all-black surface.
  const step = Math.max(4, Math.floor(rgba.length / 4096) * 4);
  for (let i = 0; i < rgba.length; i += step) {
    if (rgba[i] !== 0 || rgba[i + 1] !== 0 || rgba[i + 2] !== 0) return false;
  }
  return true;
}

function captureWindowRgba(win) {
  ensureDpiAwareness();
  const fw = win.frame.width;
  const fh = win.frame.height;
  if (fw > 0 && fh > 0 && !win.minimized) {
    const screenDC = GetDC(null);
    if (screenDC) {
      let memDC = null, bitmap = null, prev = null;
      try {
        memDC = CreateCompatibleDC(screenDC);
        bitmap = memDC ? CreateCompatibleBitmap(screenDC, fw, fh) : null;
        if (memDC && bitmap) {
          prev = SelectObject(memDC, bitmap);
          if (PrintWindow(win.handle, memDC, PW_RENDERFULLCONTENT)) {
            const full = readBitmapRgba(memDC, bitmap, fw, fh);
            if (!isBlankRgba(full)) {
              const offsetX = Math.max(0, win.bounds.x - win.frame.x);
              const offsetY = Math.max(0, win.bounds.y - win.frame.y);
              return cropRgba(full, fw, fh, offsetX, offsetY, win.bounds.width, win.bounds.height);
            }
          }
        }
      } finally {
        if (prev && memDC) SelectObject(memDC, prev);
        if (bitmap) DeleteObject(bitmap);
        if (memDC) DeleteDC(memDC);
        ReleaseDC(null, screenDC);
      }
    }
  }
  const rgba = captureRegionRgba(win.bounds.x, win.bounds.y, win.bounds.width, win.bounds.height);
  return { rgba, width: win.bounds.width, height: win.bounds.height };
}

export async function captureScreenshot({
  home,
  out = null,
  window = null,
  monitor = null,
  region = null,
  scale = null,
  maxWidth = null,
  annotate = false,
  interactive = true
} = {}) {
  ensureDpiAwareness();
  let originX, originY, captureW, captureH, rgba;
  let targetWindow = null;
  let targetKind = 'desktop';

  if (region) {
    targetKind = 'region';
    originX = region.x;
    originY = region.y;
    captureW = region.width;
    captureH = region.height;
    rgba = captureRegionRgba(originX, originY, captureW, captureH);
  } else if (window) {
    targetKind = 'window';
    const win = resolveWindow(window);
    if (win.minimized) throw new Error(`Window "${win.title}" (${win.hwnd}) is minimized. Focus or restore it first.`);
    if (win.bounds.width <= 0 || win.bounds.height <= 0) throw new Error(`Window "${win.title}" has empty bounds.`);
    targetWindow = stripHandle(win);
    const captured = captureWindowRgba(win);
    originX = win.bounds.x;
    originY = win.bounds.y;
    captureW = captured.width;
    captureH = captured.height;
    rgba = captured.rgba;
  } else if (monitor !== null && monitor !== undefined) {
    targetKind = 'monitor';
    const mon = getMonitor(monitor);
    originX = mon.bounds.x;
    originY = mon.bounds.y;
    captureW = mon.bounds.width;
    captureH = mon.bounds.height;
    rgba = captureRegionRgba(originX, originY, captureW, captureH);
  } else {
    const desk = getVirtualDesktopBounds();
    originX = desk.x;
    originY = desk.y;
    captureW = desk.width;
    captureH = desk.height;
    rgba = captureRegionRgba(originX, originY, captureW, captureH);
  }

  let dstW = captureW;
  let dstH = captureH;
  if (scale !== null && scale !== undefined) {
    if (!Number.isFinite(scale) || scale <= 0 || scale > 4) throw new Error('Scale must be between 0 and 4.');
    dstW = Math.max(1, Math.round(captureW * scale));
    dstH = Math.max(1, Math.round(captureH * scale));
  } else if (maxWidth !== null && maxWidth !== undefined) {
    if (!Number.isInteger(maxWidth) || maxWidth <= 0) throw new Error('--max-width must be a positive integer.');
    if (captureW > maxWidth) {
      dstW = maxWidth;
      dstH = Math.max(1, Math.round((captureH * maxWidth) / captureW));
    }
  }

  const scaled = scaleRgba(rgba, captureW, captureH, dstW, dstH);
  const scaleX = captureW / scaled.width;
  const scaleY = captureH / scaled.height;

  let annotatedCount = 0;
  let annotatedElements = null;
  if (annotate) {
    const snap = await takeSnapshotReady({
      window: window || 'active',
      interactive,
      maxDepth: 12,
      maxNodes: 150
    });
    if (home) saveSnapshotState(home, snap);
    annotatedCount = annotateRgba(scaled.rgba, scaled.width, scaled.height, snap.elements, {
      originX,
      originY,
      scaleX,
      scaleY
    });
    annotatedElements = snap.elements.map(({ ref, controlType, name, automationId, rect, center }) => ({
      ref,
      controlType,
      name,
      ...(automationId ? { automationId } : {}),
      rect,
      center
    }));
  }

  const png = encodePng(scaled.rgba, scaled.width, scaled.height);
  const outputPath = out
    ? path.resolve(out)
    : path.join(stateDir(home), `screenshot-${Date.now()}.png`);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, png);

  const meta = {
    path: outputPath,
    bytes: png.length,
    target: targetKind,
    window: targetWindow,
    origin: { x: originX, y: originY },
    captureSize: { width: captureW, height: captureH },
    imageSize: { width: scaled.width, height: scaled.height },
    scaleX,
    scaleY,
    annotated: annotate,
    annotatedCount,
    capturedAt: new Date().toISOString()
  };

  if (home) saveLastScreenshot(home, meta);
  return annotatedElements ? { ...meta, elements: annotatedElements } : meta;
}
