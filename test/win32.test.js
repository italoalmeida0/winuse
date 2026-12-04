import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { temporary, removeTemporary, cli } from './helpers.js';

test('doctor, monitors, windows, desktop snapshot, and region screenshot work as standard user', { timeout: 30000 }, async () => {
  const home = temporary();
  try {
    const doctor = JSON.parse((await cli(home, ['doctor', '--json'])).stdout);
    assert.equal(doctor.platform, 'win32');
    assert.equal(doctor.elevated, false);
    assert.equal(doctor.uia.available, true);
    assert.ok(doctor.monitors.length >= 1);
    assert.ok(doctor.virtualDesktop.width > 0 && doctor.virtualDesktop.height > 0);

    const monitors = JSON.parse((await cli(home, ['monitors', '--json'])).stdout);
    assert.ok(monitors.monitors.some(m => m.primary));

    const wins = JSON.parse((await cli(home, ['windows', '--json'])).stdout);
    assert.equal(Array.isArray(wins.windows), true);

    const snap = JSON.parse((await cli(home, ['snapshot', '--desktop', '--depth', '1', '--limit', '10', '--all', '--json'])).stdout);
    assert.equal(Array.isArray(snap.elements), true);
    assert.equal(fs.existsSync(path.join(home, 'state', 'snapshot.json')), true);

    const refs = JSON.parse((await cli(home, ['refs', '--json'])).stdout);
    assert.equal(refs.elements.length, snap.elements.length);

    const snapHelp = (await cli(home, ['snapshot', '--help'])).stdout;
    assert.match(snapHelp, /--depth <n>/);
    const shotHelp = (await cli(home, ['screenshot', '--help'])).stdout;
    assert.match(shotHelp, /--max-width <px>/);

    const outPng = path.join(home, 'region.png');
    const shot = JSON.parse((await cli(home, ['screenshot', '--region', '0,0,160,120', '--max-width', '80', '--out', outPng, '--json'])).stdout);
    assert.equal(shot.path, outPng);
    assert.deepEqual(shot.captureSize, { width: 160, height: 120 });
    assert.deepEqual(shot.imageSize, { width: 80, height: 60 });
    const bytes = fs.readFileSync(outPng);
    assert.deepEqual(Array.from(bytes.slice(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(bytes.readUInt32BE(16), 80);
    assert.equal(bytes.readUInt32BE(20), 60);

    // Non-interactive secondary user stations on Windows Server CI may have no rendered UI shell.
    const desk = doctor.virtualDesktop;
    const hitTarget = snap.elements.find(el =>
      el.rect.width > 0 && el.rect.height > 0 &&
      el.center.x >= desk.x && el.center.x < desk.right &&
      el.center.y >= desk.y && el.center.y < desk.bottom
    );
    if (hitTarget) {
      const at = JSON.parse((await cli(home, ['at', String(hitTarget.center.x), String(hitTarget.center.y), '--json'])).stdout);
      assert.equal(typeof at.element.controlType, 'string');
    }

    const skill = (await cli(home, ['skill'])).stdout;
    assert.match(skill, /winuse snapshot/);
  } finally { removeTemporary(home); }
});

test('interactive clipboard round-trip restores original contents', { skip: process.env.WINUSE_UI_TEST !== '1', timeout: 15000 }, async () => {
  const home = temporary();
  const original = JSON.parse((await cli(home, ['clipboard', 'get', '--json'])).stdout).text;
  try {
    const sample = 'winuse unicode \u00e7 \u{1f30d} test';
    await cli(home, ['clipboard', 'set', sample]);
    const read = JSON.parse((await cli(home, ['clipboard', 'get', '--json'])).stdout).text;
    assert.equal(read, sample);
  } finally {
    await cli(home, ['clipboard', 'set', original]);
    removeTemporary(home);
  }
});

test('interactive Notepad Unicode typing and Calculator UIA + click flow work end-to-end', { skip: process.env.WINUSE_UI_TEST !== '1', timeout: 45000 }, async () => {
  const home = temporary();
  const original = JSON.parse((await cli(home, ['clipboard', 'get', '--json'])).stdout).text;
  let calcOpened = false, notepadOpened = false;
  try {
    // Calculator: UIA invoke + physical click + annotated screenshot
    await cli(home, ['launch', 'calc.exe', '--wait', '4000']);
    calcOpened = true;
    const shotPath = path.join(home, 'calc-annotated.png');
    const shot = JSON.parse((await cli(home, ['screenshot', '--window', 'Calculator', '--max-width', '400', '--annotate', '--out', shotPath, '--json'])).stdout);
    assert.ok(shot.annotatedCount >= 20);
    assert.equal(fs.existsSync(shotPath), true);
    const num7 = shot.elements.find(e => e.automationId === 'num7Button');
    const mul = shot.elements.find(e => e.automationId === 'multiplyButton');
    const num6 = shot.elements.find(e => e.automationId === 'num6Button');
    const eq = shot.elements.find(e => e.automationId === 'equalButton');
    assert.ok(num7 && mul && num6 && eq);
    await cli(home, ['invoke', num7.ref]);
    await cli(home, ['invoke', mul.ref]);
    await cli(home, ['click', num6.ref]);
    await cli(home, ['click', eq.ref]);
    const display = JSON.parse((await cli(home, ['find', '--window', 'Calculator', '--id', 'CalculatorResults', '--json'])).stdout);
    assert.match(display.elements[0].name, /42/);
    await cli(home, ['window', 'close', 'Calculator']);
    calcOpened = false;

    // Notepad: lossless Unicode typing (including dead-key chars + emoji) + --paste
    await cli(home, ['launch', 'notepad.exe', '--wait', '4000']);
    notepadOpened = true;
    await cli(home, ['sleep', '400']);
    await cli(home, ['find', '--window', 'Notepad', '--type', 'Document']);
    const sample = "Hello 12345! Ol\u00e1 \u00e7 \u00e3 'quote' ~tilde~ \u{1f680}";
    await cli(home, ['type', '@e1', sample, '--clear']);
    await cli(home, ['sleep', '150']);
    await cli(home, ['key', 'ctrl+a', 'ctrl+c']);
    assert.equal(JSON.parse((await cli(home, ['clipboard', 'get', '--json'])).stdout).text, sample);
    await cli(home, ['type', '@e1', 'Pasted: \u00e7 \u00e3!', '--clear', '--paste']);
    await cli(home, ['sleep', '150']);
    await cli(home, ['key', 'ctrl+a', 'ctrl+c']);
    assert.equal(JSON.parse((await cli(home, ['clipboard', 'get', '--json'])).stdout).text, 'Pasted: \u00e7 \u00e3!');
    await cli(home, ['key', 'ctrl+a', 'backspace']);
    await cli(home, ['sleep', '100']);
    await cli(home, ['window', 'close', 'Notepad']);
    notepadOpened = false;
  } finally {
    if (calcOpened) { try { await cli(home, ['window', 'close', 'Calculator']); } catch { /* ignore */ } }
    if (notepadOpened) { try { await cli(home, ['window', 'close', 'Notepad']); } catch { /* ignore */ } }
    await cli(home, ['clipboard', 'set', original]);
    removeTemporary(home);
  }
});
