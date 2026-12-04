import { setTimeout as delay } from 'node:timers/promises';
import koffi from 'koffi';
import { user32, POINT, ensureDpiAwareness, isInputDesktopAccessible } from './win32.js';
import { getVirtualDesktopBounds } from './monitors.js';

const MOUSEINPUT = koffi.struct('MOUSEINPUT', {
  dx: 'int32',
  dy: 'int32',
  mouseData: 'uint32',
  dwFlags: 'uint32',
  time: 'uint32',
  dwExtraInfo: 'uintptr_t'
});

const KEYBDINPUT = koffi.struct('KEYBDINPUT', {
  wVk: 'uint16',
  wScan: 'uint16',
  dwFlags: 'uint32',
  time: 'uint32',
  dwExtraInfo: 'uintptr_t'
});

const HARDWAREINPUT = koffi.struct('HARDWAREINPUT', {
  uMsg: 'uint32',
  wParamL: 'uint16',
  wParamH: 'uint16'
});

const INPUT_UNION = koffi.union('INPUT_UNION', {
  mi: MOUSEINPUT,
  ki: KEYBDINPUT,
  hi: HARDWAREINPUT
});

export const INPUT = koffi.struct('INPUT', {
  type: 'uint32',
  u: INPUT_UNION
});

const SendInput = user32.func('uint32 __stdcall SendInput(uint32, const INPUT*, int32)');
const GetCursorPos = user32.func('int32 __stdcall GetCursorPos(_Out_ POINT*)');
const SetCursorPos = user32.func('int32 __stdcall SetCursorPos(int32, int32)');

const INPUT_MOUSE = 0;
const INPUT_KEYBOARD = 1;

const MOUSEEVENTF_MOVE = 0x0001;
const MOUSEEVENTF_LEFTDOWN = 0x0002;
const MOUSEEVENTF_LEFTUP = 0x0004;
const MOUSEEVENTF_RIGHTDOWN = 0x0008;
const MOUSEEVENTF_RIGHTUP = 0x0010;
const MOUSEEVENTF_MIDDLEDOWN = 0x0020;
const MOUSEEVENTF_MIDDLEUP = 0x0040;
const MOUSEEVENTF_WHEEL = 0x0800;
const MOUSEEVENTF_HWHEEL = 0x1000;
const MOUSEEVENTF_VIRTUALDESK = 0x4000;
const MOUSEEVENTF_ABSOLUTE = 0x8000;

const KEYEVENTF_EXTENDEDKEY = 0x0001;
const KEYEVENTF_KEYUP = 0x0002;
const KEYEVENTF_UNICODE = 0x0004;
const WHEEL_DELTA = 120;

export const KEY_MAP = {
  backspace: 0x08, bs: 0x08,
  tab: 0x09,
  enter: 0x0D, return: 0x0D,
  shift: 0x10, lshift: 0xA0, rshift: 0xA1,
  ctrl: 0x11, control: 0x11, lctrl: 0xA2, rctrl: 0xA3,
  alt: 0x12, menu: 0x12, lalt: 0xA4, ralt: 0xA5,
  pause: 0x13,
  capslock: 0x14,
  esc: 0x1B, escape: 0x1B,
  space: 0x20,
  pageup: 0x21, pgup: 0x21,
  pagedown: 0x22, pgdn: 0x22,
  end: 0x23,
  home: 0x24,
  left: 0x25,
  up: 0x26,
  right: 0x27,
  down: 0x28,
  printscreen: 0x2C, prtsc: 0x2C,
  insert: 0x2D, ins: 0x2D,
  delete: 0x2E, del: 0x2E,
  win: 0x5B, lwin: 0x5B, meta: 0x5B, super: 0x5B, cmd: 0x5B,
  rwin: 0x5C,
  apps: 0x5D, contextmenu: 0x5D,
  numlock: 0x90,
  scrolllock: 0x91,
  mute: 0xAD, volumemute: 0xAD,
  voldown: 0xAE, volumedown: 0xAE,
  volup: 0xAF, volumeup: 0xAF,
  ';': 0xBA, semicolon: 0xBA,
  '=': 0xBB, equal: 0xBB, equals: 0xBB, plus: 0xBB,
  ',': 0xBC, comma: 0xBC,
  '-': 0xBD, minus: 0xBD,
  '.': 0xBE, period: 0xBE, dot: 0xBE,
  '/': 0xBF, slash: 0xBF,
  '`': 0xC0, backquote: 0xC0, grave: 0xC0,
  '[': 0xDB, lbracket: 0xDB,
  '\\': 0xDC, backslash: 0xDC,
  ']': 0xDD, rbracket: 0xDD,
  "'": 0xDE, quote: 0xDE
};

for (let i = 1; i <= 24; i++) KEY_MAP[`f${i}`] = 0x6F + i;
for (let i = 0; i <= 9; i++) KEY_MAP[String(i)] = 0x30 + i;
for (let i = 0; i < 26; i++) KEY_MAP[String.fromCharCode(97 + i)] = 0x41 + i;

const EXTENDED_VKS = new Set([
  0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28,
  0x2C, 0x2D, 0x2E, 0x5B, 0x5C, 0x5D, 0xA3, 0xA5
]);

export function parseKeyCombo(combo) {
  const raw = String(combo).trim();
  if (!raw) throw new Error('Empty key combination.');
  const parts = raw === '+' ? ['plus'] : raw.split('+').map(p => p.trim()).filter(Boolean);
  if (!parts.length) throw new Error(`Invalid key combination: ${combo}`);
  return parts.map(part => {
    const key = part.toLowerCase();
    const vk = KEY_MAP[key];
    if (vk === undefined) throw new Error(`Unknown key name "${part}" in "${combo}".`);
    return { name: key, vk, extended: EXTENDED_VKS.has(vk) };
  });
}

export function toAbsoluteMouseCoords(x, y, desktop = getVirtualDesktopBounds()) {
  const dx = Math.round(((x - desktop.x) * 65535) / Math.max(1, desktop.width - 1));
  const dy = Math.round(((y - desktop.y) * 65535) / Math.max(1, desktop.height - 1));
  return {
    dx: Math.max(0, Math.min(65535, dx)),
    dy: Math.max(0, Math.min(65535, dy))
  };
}

function assertInteractiveDesktop() {
  if (!isInputDesktopAccessible()) {
    throw new Error('Cannot send input: the interactive Windows desktop is locked or on a secure (UAC) screen.');
  }
}

function sendEvents(events) {
  if (!events.length) return;
  assertInteractiveDesktop();
  const size = koffi.sizeof(INPUT);
  const sent = SendInput(events.length, events, size);
  if (sent !== events.length) {
    throw new Error(`SendInput sent ${sent}/${events.length} events. Input may be blocked by UIPI (target window running as administrator).`);
  }
}

function mouseEvent(dx, dy, dwFlags, mouseData = 0) {
  return {
    type: INPUT_MOUSE,
    u: { mi: { dx, dy, mouseData: mouseData >>> 0, dwFlags, time: 0, dwExtraInfo: 0 } }
  };
}

function keyVkEvent(vk, { up = false, extended = false } = {}) {
  const dwFlags = (extended ? KEYEVENTF_EXTENDEDKEY : 0) | (up ? KEYEVENTF_KEYUP : 0);
  return {
    type: INPUT_KEYBOARD,
    u: { ki: { wVk: vk, wScan: 0, dwFlags, time: 0, dwExtraInfo: 0 } }
  };
}

function keyUnicodeEvent(codeUnit, up = false) {
  return {
    type: INPUT_KEYBOARD,
    u: { ki: { wVk: 0, wScan: codeUnit, dwFlags: KEYEVENTF_UNICODE | (up ? KEYEVENTF_KEYUP : 0), time: 0, dwExtraInfo: 0 } }
  };
}

function buttonFlags(button) {
  if (button === 'left') return [MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP];
  if (button === 'right') return [MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP];
  if (button === 'middle') return [MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP];
  throw new Error(`Invalid mouse button: ${button}. Use left, right, or middle.`);
}

export function getCursorPosition() {
  ensureDpiAwareness();
  const pt = { x: 0, y: 0 };
  if (!GetCursorPos(pt)) throw new Error('GetCursorPos failed.');
  return { x: pt.x, y: pt.y };
}

export function moveMouse(x, y) {
  ensureDpiAwareness();
  assertInteractiveDesktop();
  const abs = toAbsoluteMouseCoords(x, y);
  sendEvents([mouseEvent(abs.dx, abs.dy, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK)]);
  SetCursorPos(Math.round(x), Math.round(y));
  return { x: Math.round(x), y: Math.round(y) };
}

export async function clickMouse(x, y, { button = 'left', double = false } = {}) {
  ensureDpiAwareness();
  const [down, up] = buttonFlags(button);
  moveMouse(x, y);
  const abs = toAbsoluteMouseCoords(x, y);
  const absMove = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;
  sendEvents([
    mouseEvent(abs.dx, abs.dy, absMove | down),
    mouseEvent(abs.dx, abs.dy, absMove | up)
  ]);
  if (double) {
    await delay(40);
    sendEvents([
      mouseEvent(abs.dx, abs.dy, absMove | down),
      mouseEvent(abs.dx, abs.dy, absMove | up)
    ]);
  }
  return { x: Math.round(x), y: Math.round(y), button, double };
}

export async function dragMouse(x1, y1, x2, y2, { button = 'left', steps = 12, durationMs = 200 } = {}) {
  ensureDpiAwareness();
  const [down, up] = buttonFlags(button);
  const start = toAbsoluteMouseCoords(x1, y1);
  const end = toAbsoluteMouseCoords(x2, y2);
  const absMove = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;
  moveMouse(x1, y1);
  sendEvents([mouseEvent(start.dx, start.dy, absMove | down)]);
  const count = Math.max(1, steps);
  const stepDelay = Math.max(5, Math.round(durationMs / count));
  for (let i = 1; i <= count; i++) {
    const t = i / count;
    const cx = Math.round(x1 + (x2 - x1) * t);
    const cy = Math.round(y1 + (y2 - y1) * t);
    const cur = toAbsoluteMouseCoords(cx, cy);
    sendEvents([mouseEvent(cur.dx, cur.dy, absMove)]);
    await delay(stepDelay);
  }
  sendEvents([mouseEvent(end.dx, end.dy, absMove | up)]);
  return { from: { x: Math.round(x1), y: Math.round(y1) }, to: { x: Math.round(x2), y: Math.round(y2) }, button };
}

export function scrollMouse(direction, amount = 3, point = null) {
  ensureDpiAwareness();
  const dir = String(direction).toLowerCase();
  if (!['up', 'down', 'left', 'right'].includes(dir)) {
    throw new Error(`Invalid scroll direction: ${direction}. Use up, down, left, or right.`);
  }
  const notches = Number(amount);
  if (!Number.isFinite(notches) || notches <= 0) throw new Error('Scroll amount must be a positive number.');
  if (point) moveMouse(point.x, point.y);
  const horizontal = dir === 'left' || dir === 'right';
  const sign = (dir === 'up' || dir === 'right') ? 1 : -1;
  const delta = Math.round(sign * notches * WHEEL_DELTA);
  sendEvents([mouseEvent(0, 0, horizontal ? MOUSEEVENTF_HWHEEL : MOUSEEVENTF_WHEEL, delta)]);
  return { direction: dir, amount: notches, at: point || getCursorPosition() };
}

export async function typeText(text, { delayMs = 25, enter = false } = {}) {
  const str = String(text).replace(/\r\n/g, '\n');
  // Pace KEYEVENTF_UNICODE (default 25ms) so Windows 11 TSF / RichEdit drains
  // each VK_PACKET character cleanly even across word-boundary UI spikes.
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '\n') {
      sendEvents([keyVkEvent(0x0D), keyVkEvent(0x0D, { up: true })]);
    } else if (ch === '\t') {
      sendEvents([keyVkEvent(0x09), keyVkEvent(0x09, { up: true })]);
    } else {
      const code = str.charCodeAt(i);
      const isHighSurrogate = code >= 0xD800 && code <= 0xDBFF && i + 1 < str.length;
      if (isHighSurrogate) {
        const low = str.charCodeAt(++i);
        sendEvents([
          keyUnicodeEvent(code, false), keyUnicodeEvent(code, true),
          keyUnicodeEvent(low, false), keyUnicodeEvent(low, true)
        ]);
      } else {
        sendEvents([keyUnicodeEvent(code, false), keyUnicodeEvent(code, true)]);
      }
    }
    if (delayMs > 0) await delay(delayMs);
  }
  if (enter) {
    if (str.length && delayMs === 0) await delay(10);
    sendEvents([keyVkEvent(0x0D), keyVkEvent(0x0D, { up: true })]);
  }
  return { length: str.length, enter };
}

export async function pressKeyCombos(combos, { repeat = 1, delayMs = 25 } = {}) {
  const parsed = combos.map(parseKeyCombo);
  for (let r = 0; r < repeat; r++) {
    for (let c = 0; c < parsed.length; c++) {
      const keys = parsed[c];
      if (keys.length === 1) {
        sendEvents([
          keyVkEvent(keys[0].vk, { up: false, extended: keys[0].extended }),
          keyVkEvent(keys[0].vk, { up: true, extended: keys[0].extended })
        ]);
      } else {
        const modifiers = keys.slice(0, -1);
        const mainKey = keys[keys.length - 1];
        sendEvents(modifiers.map(k => keyVkEvent(k.vk, { up: false, extended: k.extended })));
        await delay(10);
        sendEvents([
          keyVkEvent(mainKey.vk, { up: false, extended: mainKey.extended }),
          keyVkEvent(mainKey.vk, { up: true, extended: mainKey.extended })
        ]);
        await delay(10);
        sendEvents(modifiers.slice().reverse().map(k => keyVkEvent(k.vk, { up: true, extended: k.extended })));
      }
      if (delayMs > 0 && (c + 1 < parsed.length || r + 1 < repeat)) await delay(delayMs);
    }
  }
  return { keys: combos, repeat };
}
