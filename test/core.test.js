import assert from 'node:assert/strict';
import { test } from 'node:test';
import koffi from 'koffi';
import { parseCliArgs } from '../src/cli-args.js';
import { parseGuid, formatHwnd, parseHwnd, rectToBox } from '../src/win32.js';
import { INPUT, parseKeyCombo, toAbsoluteMouseCoords } from '../src/input.js';
import { encodePng, bgraToRgba, cropRgba, scaleRgba, annotateRgba, placeAnnotationLabels } from '../src/png.js';
import { isRef, normalizeRef, saveSnapshotState, getSavedRef, saveLastScreenshot, mapScreenshotPoint, parseCoordinateNumber, parseRegion } from '../src/refs.js';
import { formatSnapshotText } from '../src/uia.js';
import { temporary, removeTemporary } from './helpers.js';

test('CLI parser handles flags, negative coordinates, -- separator, and rejects unknown options', () => {
  const parsed = parseCliArgs(['click', '-500', '300', '--right', '--from-screenshot']);
  assert.deepEqual(parsed.positional, ['click', '-500', '300']);
  assert.equal(parsed.flags['--right'], true);
  assert.equal(parsed.flags['--from-screenshot'], true);

  const shot = parseCliArgs(['screenshot', '-o', 'out.png', '--max-width', '1280', '--annotate']);
  assert.equal(shot.flags['--out'], 'out.png');
  assert.equal(shot.flags['--max-width'], '1280');
  assert.equal(shot.flags['--annotate'], true);

  const dashed = parseCliArgs(['type', '--', '--literal-flag']);
  assert.deepEqual(dashed.positional, ['type', '--literal-flag']);

  assert.throws(() => parseCliArgs(['--unknown']));
  assert.throws(() => parseCliArgs(['screenshot', '--out']));
});

test('Win32 helpers parse GUIDs, HWNDs, and bounding boxes cleanly', () => {
  const g = parseGuid('{ff48dba4-60ef-4201-aa87-54103eef594e}');
  assert.equal(g.Data1, 0xff48dba4);
  assert.equal(g.Data2, 0x60ef);
  assert.equal(g.Data3, 0x4201);
  assert.deepEqual(g.Data4, [0xaa, 0x87, 0x54, 0x10, 0x3e, 0xef, 0x59, 0x4e]);
  assert.throws(() => parseGuid('not-a-guid'));

  assert.equal(formatHwnd(0x1234n), '0x00001234');
  assert.equal(parseHwnd('0x00001234'), 0x1234n);
  assert.equal(parseHwnd('Notepad'), null);
  assert.throws(() => parseHwnd('0x0'));

  assert.deepEqual(rectToBox({ left: 10, top: 20, right: 110, bottom: 70 }), {
    x: 10, y: 20, width: 100, height: 50, right: 110, bottom: 70, center: { x: 60, y: 45 }
  });
});

test('SendInput struct layout, key combos, and multi-monitor absolute coordinates match Win64 ABI', () => {
  assert.equal(koffi.sizeof(INPUT), 40);
  const combo = parseKeyCombo('ctrl+shift+s');
  assert.deepEqual(combo.map(k => k.vk), [0x11, 0x10, 0x53]);
  assert.equal(parseKeyCombo('win+left')[0].extended, true);
  assert.equal(parseKeyCombo('win+left')[1].extended, true);
  assert.equal(parseKeyCombo('+')[0].vk, 0xBB);
  assert.throws(() => parseKeyCombo('ctrl+notakey'));

  const desktop = { x: -1920, y: 0, width: 3840, height: 1080 };
  assert.deepEqual(toAbsoluteMouseCoords(-1920, 0, desktop), { dx: 0, dy: 0 });
  assert.deepEqual(toAbsoluteMouseCoords(1919, 1079, desktop), { dx: 65535, dy: 65535 });
  assert.deepEqual(toAbsoluteMouseCoords(0, 540, desktop), { dx: 32776, dy: 32798 });
});

test('pure-JS PNG encoder, scaler, cropper, and @eN annotator produce valid PNG bytes', () => {
  const bgra = Buffer.alloc(16 * 12 * 4);
  for (let i = 0; i < bgra.length; i += 4) {
    bgra[i] = 10;     // B
    bgra[i + 1] = 20; // G
    bgra[i + 2] = 30; // R
    bgra[i + 3] = 0;
  }
  const rgba = bgraToRgba(bgra, 16, 12);
  assert.deepEqual(Array.from(rgba.slice(0, 4)), [30, 20, 10, 255]);

  const cropped = cropRgba(rgba, 16, 12, 2, 2, 10, 8);
  assert.equal(cropped.width, 10);
  assert.equal(cropped.height, 8);

  const scaled = scaleRgba(cropped.rgba, 10, 8, 20, 16);
  const drawn = annotateRgba(scaled.rgba, scaled.width, scaled.height, [
    { ref: '@e1', rect: { x: 2, y: 2, width: 12, height: 10 } }
  ]);
  assert.equal(drawn, 1);

  const png = encodePng(scaled.rgba, scaled.width, scaled.height);
  assert.deepEqual(Array.from(png.slice(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.slice(12, 16).toString('ascii'), 'IHDR');
  assert.equal(png.readUInt32BE(16), 20);
  assert.equal(png.readUInt32BE(20), 16);
  assert.equal(png.slice(-8, -4).toString('ascii'), 'IEND');

  // Verify compact scale at 1280px and collision avoidance between neighboring controls.
  const placed = placeAnnotationLabels([
    { x: 100, y: 40, rw: 26, rh: 24, label: '@e1' },
    { x: 128, y: 40, rw: 26, rh: 24, label: '@e2' },
    { x: 156, y: 40, rw: 26, rh: 24, label: '@e3' }
  ], 1280, 720);
  assert.equal(placed[0].scale, 1);
  const overlap12 = Math.max(0, Math.min(placed[0].x + placed[0].w, placed[1].x + placed[1].w) - Math.max(placed[0].x, placed[1].x))
    * Math.max(0, Math.min(placed[0].y + placed[0].h, placed[1].y + placed[1].h) - Math.max(placed[0].y, placed[1].y));
  assert.equal(overlap12, 0);
});

test('ref store persists snapshot elements and maps scaled screenshot coordinates', () => {
  const home = temporary();
  try {
    assert.equal(isRef('@e12'), true);
    assert.equal(isRef('e12'), false);
    assert.equal(normalizeRef('@E3'), '@e3');
    assert.throws(() => normalizeRef('@bad'));
    assert.deepEqual(parseRegion('10,-20,300,200'), { x: 10, y: -20, width: 300, height: 200 });
    assert.throws(() => parseRegion('10,20,0,100'));
    assert.equal(parseCoordinateNumber('-42.6', 'x'), -43);

    const snapshot = {
      capturedAt: '2026-01-01T00:00:00.000Z',
      window: { hwnd: '0x00001234', pid: 42, title: 'Demo', bounds: { x: 0, y: 0, width: 800, height: 600 } },
      truncated: false,
      elements: [{
        ref: '@e1', controlType: 'Button', name: 'Save', automationId: 'btnSave',
        enabled: true, focused: false, offscreen: false, depth: 1,
        rect: { x: 100, y: 200, width: 80, height: 30 }, center: { x: 140, y: 215 }, runtimeId: [42, 1]
      }]
    };
    saveSnapshotState(home, snapshot);
    assert.equal(getSavedRef(home, '@e1').element.name, 'Save');
    assert.throws(() => getSavedRef(home, '@e99'), /1 element saved/);

    const text = formatSnapshotText({ ...snapshot, truncated: true, truncatedBy: ['depth'] });
    assert.match(text, /Window: Demo/);
    assert.match(text, /truncated by depth/);
    assert.match(text, /@e1 \[Button\] "Save"/);

    saveLastScreenshot(home, {
      path: 'shot.png',
      origin: { x: 100, y: 50 },
      scaleX: 2,
      scaleY: 2
    });
    const mapped = mapScreenshotPoint(home, 50, 25);
    assert.deepEqual({ x: mapped.x, y: mapped.y }, { x: 200, y: 100 });
  } finally { removeTemporary(home); }
});
