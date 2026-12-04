import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import koffi from 'koffi';
import { user32, dwmapi, RECT, ensureDpiAwareness, formatHwnd, parseHwnd, rectToBox, getProcessInfo } from './win32.js';

const EnumWindowsProc = koffi.proto('int32 __stdcall EnumWindowsProc(void*, intptr_t)');
const EnumWindows = user32.func('int32 __stdcall EnumWindows(EnumWindowsProc*, intptr_t)');
const IsWindow = user32.func('int32 __stdcall IsWindow(void*)');
const IsWindowVisible = user32.func('int32 __stdcall IsWindowVisible(void*)');
const IsIconic = user32.func('int32 __stdcall IsIconic(void*)');
const IsZoomed = user32.func('int32 __stdcall IsZoomed(void*)');
const GetWindowTextLengthW = user32.func('int32 __stdcall GetWindowTextLengthW(void*)');
const GetWindowTextW = user32.func('int32 __stdcall GetWindowTextW(void*, uint16*, int32)');
const GetClassNameW = user32.func('int32 __stdcall GetClassNameW(void*, uint16*, int32)');
const GetWindowThreadProcessId = user32.func('uint32 __stdcall GetWindowThreadProcessId(void*, _Out_ uint32*)');
const GetWindowRect = user32.func('int32 __stdcall GetWindowRect(void*, _Out_ RECT*)');
const GetForegroundWindow = user32.func('void* __stdcall GetForegroundWindow()');
const SetForegroundWindow = user32.func('int32 __stdcall SetForegroundWindow(void*)');
const BringWindowToTop = user32.func('int32 __stdcall BringWindowToTop(void*)');
const ShowWindow = user32.func('int32 __stdcall ShowWindow(void*, int32)');
const SetWindowPos = user32.func('int32 __stdcall SetWindowPos(void*, void*, int32, int32, int32, int32, uint32)');
const PostMessageW = user32.func('int32 __stdcall PostMessageW(void*, uint32, uintptr_t, intptr_t)');
const GetWindowLongW = user32.func('int32 __stdcall GetWindowLongW(void*, int32)');
const GetWindow = user32.func('void* __stdcall GetWindow(void*, uint32)');
const DwmGetWindowAttribute = dwmapi.func('int32 __stdcall DwmGetWindowAttribute(void*, uint32, void*, uint32)');

const DWMWA_EXTENDED_FRAME_BOUNDS = 9;
const DWMWA_CLOAKED = 14;
const GWL_EXSTYLE = -20;
const WS_EX_TOOLWINDOW = 0x00000080;
const GW_OWNER = 4;
const SW_RESTORE = 9;
const SW_MINIMIZE = 6;
const SW_MAXIMIZE = 3;
const SW_SHOW = 5;
const SWP_NOZORDER = 0x0004;
const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const SWP_NOACTIVATE = 0x0010;
const WM_CLOSE = 0x0010;

export function getWindowTitle(hwnd) {
  const len = GetWindowTextLengthW(hwnd);
  if (len <= 0) return '';
  const buf = new Uint16Array(len + 1);
  const copied = GetWindowTextW(hwnd, buf, buf.length);
  return Buffer.from(buf.buffer, 0, copied * 2).toString('utf16le');
}

export function getWindowClassName(hwnd) {
  const buf = new Uint16Array(256);
  const copied = GetClassNameW(hwnd, buf, buf.length);
  return copied > 0 ? Buffer.from(buf.buffer, 0, copied * 2).toString('utf16le') : '';
}

export function isWindowCloaked(hwnd) {
  const buf = Buffer.alloc(4);
  if (DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, buf, 4) !== 0) return false;
  return buf.readUInt32LE(0) !== 0;
}

export function getWindowBounds(hwnd) {
  ensureDpiAwareness();
  const rect = { left: 0, top: 0, right: 0, bottom: 0 };
  const rawRect = { left: 0, top: 0, right: 0, bottom: 0 };
  GetWindowRect(hwnd, rawRect);
  const dwmBuf = Buffer.alloc(16);
  if (DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, dwmBuf, 16) === 0) {
    rect.left = dwmBuf.readInt32LE(0);
    rect.top = dwmBuf.readInt32LE(4);
    rect.right = dwmBuf.readInt32LE(8);
    rect.bottom = dwmBuf.readInt32LE(12);
  } else {
    Object.assign(rect, rawRect);
  }
  const visible = rectToBox(rect);
  const frame = rectToBox(rawRect);
  return {
    x: visible.x,
    y: visible.y,
    width: visible.width,
    height: visible.height,
    frame: { x: frame.x, y: frame.y, width: frame.width, height: frame.height }
  };
}

export function inspectWindow(hwnd, foregroundAddress = null) {
  ensureDpiAwareness();
  if (!hwnd || !IsWindow(hwnd)) return null;
  const pidOut = [0];
  GetWindowThreadProcessId(hwnd, pidOut);
  const pid = pidOut[0];
  const proc = getProcessInfo(pid);
  const address = typeof hwnd === 'bigint' ? hwnd : koffi.address(hwnd);
  const fgAddr = foregroundAddress ?? (() => { const fg = GetForegroundWindow(); return fg ? koffi.address(fg) : 0n; })();
  const bounds = getWindowBounds(hwnd);
  return {
    hwnd: formatHwnd(address),
    handle: address,
    title: getWindowTitle(hwnd),
    className: getWindowClassName(hwnd),
    pid,
    process: proc.name,
    elevated: proc.elevated,
    active: address === fgAddr,
    visible: Boolean(IsWindowVisible(hwnd)),
    cloaked: isWindowCloaked(hwnd),
    minimized: Boolean(IsIconic(hwnd)),
    maximized: Boolean(IsZoomed(hwnd)),
    bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
    frame: bounds.frame
  };
}

export function listWindows({ all = false } = {}) {
  ensureDpiAwareness();
  const fg = GetForegroundWindow();
  const fgAddr = fg ? koffi.address(fg) : 0n;
  const handles = [];
  const cb = koffi.register((hwnd) => {
    const addr = koffi.address(hwnd);
    if (addr) handles.push(addr);
    return 1;
  }, koffi.pointer(EnumWindowsProc));
  try {
    EnumWindows(cb, 0);
  } finally {
    koffi.unregister(cb);
  }
  const results = [];
  for (const addr of handles) {
    const isActive = addr === fgAddr;
    if (!all) {
      if (!IsWindowVisible(addr)) continue;
      if (isWindowCloaked(addr)) continue;
      if (!isActive) {
        const exStyle = GetWindowLongW(addr, GWL_EXSTYLE);
        if (exStyle & WS_EX_TOOLWINDOW) continue;
        if (GetWindow(addr, GW_OWNER)) continue;
      }
    }
    const info = inspectWindow(addr, fgAddr);
    if (!info) continue;
    if (!all && (info.bounds.width <= 0 || info.bounds.height <= 0)) continue;
    if (!all && !info.title && !isActive) continue;
    results.push(info);
  }
  // Windows 11 shell flyouts (Quick Settings, Notification Center, Start) live in
  // higher Z-order bands that EnumWindows omits; include the foreground window if valid.
  if (fgAddr && !results.some(w => w.handle === fgAddr)) {
    const active = inspectWindow(fgAddr, fgAddr);
    if (active && (all || (active.visible && !active.cloaked && active.bounds.width > 0 && active.bounds.height > 0))) {
      results.unshift(active);
    }
  }
  return results;
}

export function getActiveWindow() {
  ensureDpiAwareness();
  const fg = GetForegroundWindow();
  if (!fg) return null;
  const addr = koffi.address(fg);
  return inspectWindow(addr, addr);
}

export function resolveWindow(target) {
  ensureDpiAwareness();
  if (!target || target === 'active') {
    const active = getActiveWindow();
    if (!active) throw new Error('No active foreground window found.');
    return active;
  }
  const raw = String(target).trim();
  const parsedHandle = parseHwnd(raw);
  if (parsedHandle !== null && /^0x/i.test(raw)) {
    const info = inspectWindow(parsedHandle);
    if (!info) throw new Error(`Window handle not found: ${raw}`);
    return info;
  }
  const windows = listWindows({ all: false });
  if (/^pid:(\d+)$/i.test(raw)) {
    const pid = Number(raw.slice(4));
    const match = windows.find(w => w.pid === pid);
    if (!match) throw new Error(`No visible window found for PID ${pid}.`);
    return match;
  }
  if (/^\d+$/.test(raw)) {
    const num = Number(raw);
    const byPid = windows.find(w => w.pid === num);
    if (byPid) return byPid;
    const byHandle = inspectWindow(BigInt(raw));
    if (byHandle) return byHandle;
  }
  const needle = raw.toLowerCase();
  const exactTitle = windows.find(w => w.title.toLowerCase() === needle);
  if (exactTitle) return exactTitle;
  const partialTitle = windows.find(w => w.title.toLowerCase().includes(needle));
  if (partialTitle) return partialTitle;
  const byProc = windows.find(w => w.process && w.process.toLowerCase().replace(/\.exe$/i, '') === needle.replace(/\.exe$/i, ''));
  if (byProc) return byProc;
  const partialProc = windows.find(w => w.process && w.process.toLowerCase().includes(needle));
  if (partialProc) return partialProc;
  throw new Error(`Window not found matching "${raw}". Run "winuse windows" to list open windows.`);
}

export function focusWindow(target) {
  const win = resolveWindow(target);
  if (IsIconic(win.handle)) ShowWindow(win.handle, SW_RESTORE);
  else ShowWindow(win.handle, SW_SHOW);
  BringWindowToTop(win.handle);
  SetForegroundWindow(win.handle);
  return inspectWindow(win.handle);
}

export function setWindowState(target, state) {
  const win = resolveWindow(target);
  if (state === 'minimize') ShowWindow(win.handle, SW_MINIMIZE);
  else if (state === 'maximize') ShowWindow(win.handle, SW_MAXIMIZE);
  else if (state === 'restore') ShowWindow(win.handle, SW_RESTORE);
  else if (state === 'close') {
    PostMessageW(win.handle, WM_CLOSE, 0, 0);
    return { ...win, closing: true };
  } else throw new Error(`Unsupported window action: ${state}`);
  return inspectWindow(win.handle);
}

export function moveWindow(target, x, y) {
  const win = resolveWindow(target);
  if (IsIconic(win.handle) || IsZoomed(win.handle)) ShowWindow(win.handle, SW_RESTORE);
  const dx = win.bounds.x - win.frame.x;
  const dy = win.bounds.y - win.frame.y;
  SetWindowPos(win.handle, null, Math.round(x - dx), Math.round(y - dy), 0, 0, SWP_NOZORDER | SWP_NOSIZE | SWP_NOACTIVATE);
  return inspectWindow(win.handle);
}

export function resizeWindow(target, width, height) {
  const win = resolveWindow(target);
  if (IsIconic(win.handle) || IsZoomed(win.handle)) ShowWindow(win.handle, SW_RESTORE);
  const dw = win.frame.width - win.bounds.width;
  const dh = win.frame.height - win.bounds.height;
  SetWindowPos(win.handle, null, 0, 0, Math.round(width + dw), Math.round(height + dh), SWP_NOZORDER | SWP_NOMOVE | SWP_NOACTIVATE);
  return inspectWindow(win.handle);
}

export async function launchApp(command, args = [], { waitMs = 3000 } = {}) {
  const before = new Set(listWindows().map(w => w.hwnd));
  const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: false });
  let spawnError = null;
  child.once('error', err => { spawnError = err; });
  child.unref();
  const deadline = Date.now() + Math.max(0, waitMs);
  let window = null;
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    const current = listWindows();
    window = current.find(w => w.pid === child.pid) || current.find(w => !before.has(w.hwnd));
    if (window) break;
    await delay(100);
  }
  if (spawnError) throw spawnError;
  return { pid: child.pid ?? null, command, args, window: window ? stripHandle(window) : null };
}

export function stripHandle(win) {
  if (!win) return null;
  const { handle: _handle, ...rest } = win;
  return rest;
}
