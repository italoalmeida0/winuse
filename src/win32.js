import path from 'node:path';
import koffi from 'koffi';

export const user32 = koffi.load('user32.dll');
export const kernel32 = koffi.load('kernel32.dll');
export const gdi32 = koffi.load('gdi32.dll');
export const advapi32 = koffi.load('advapi32.dll');
export const dwmapi = koffi.load('dwmapi.dll');
export const shcore = koffi.load('shcore.dll');

export const POINT = koffi.struct('POINT', { x: 'int32', y: 'int32' });
export const RECT = koffi.struct('RECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
export const GUID = koffi.struct('GUID', {
  Data1: 'uint32',
  Data2: 'uint16',
  Data3: 'uint16',
  Data4: koffi.array('uint8', 8)
});

const SetProcessDpiAwarenessContext = user32.func('void* __stdcall SetProcessDpiAwarenessContext(intptr_t)');
const SetProcessDpiAwareness = shcore.func('int32 __stdcall SetProcessDpiAwareness(int32)');
const SetProcessDPIAware = user32.func('int32 __stdcall SetProcessDPIAware()');

const OpenProcessToken = advapi32.func('int32 __stdcall OpenProcessToken(void*, uint32, _Out_ void**)');
const GetTokenInformation = advapi32.func('int32 __stdcall GetTokenInformation(void*, uint32, void*, uint32, _Out_ uint32*)');
const GetCurrentProcess = kernel32.func('void* __stdcall GetCurrentProcess()');
const OpenProcess = kernel32.func('void* __stdcall OpenProcess(uint32, int32, uint32)');
const QueryFullProcessImageNameW = kernel32.func('int32 __stdcall QueryFullProcessImageNameW(void*, uint32, uint16*, _Inout_ uint32*)');
const CloseHandle = kernel32.func('int32 __stdcall CloseHandle(void*)');
const GetLastError = kernel32.func('uint32 __stdcall GetLastError()');
const OpenInputDesktop = user32.func('void* __stdcall OpenInputDesktop(uint32, int32, uint32)');
const CloseDesktop = user32.func('int32 __stdcall CloseDesktop(void*)');

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const TOKEN_QUERY = 0x0008;
const TOKEN_ELEVATION = 20;

let dpiInitialized = false;

export function ensureDpiAwareness() {
  if (dpiInitialized) return;
  dpiInitialized = true;
  try {
    // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = (DPI_AWARENESS_CONTEXT)-4
    if (SetProcessDpiAwarenessContext(-4)) return;
  } catch { /* fallback below */ }
  try {
    // PROCESS_PER_MONITOR_DPI_AWARE = 2
    const hr = SetProcessDpiAwareness(2);
    if (hr === 0 || hr === -2147024891) return; // S_OK or E_ACCESSDENIED (already set)
  } catch { /* fallback below */ }
  try { SetProcessDPIAware(); } catch { /* ignore */ }
}

export function getLastWin32Error() {
  return GetLastError();
}

export function parseGuid(text) {
  const hex = text.replace(/[{}-]/g, '');
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) throw new Error(`Invalid GUID: ${text}`);
  return {
    Data1: parseInt(hex.slice(0, 8), 16),
    Data2: parseInt(hex.slice(8, 12), 16),
    Data3: parseInt(hex.slice(12, 16), 16),
    Data4: Array.from({ length: 8 }, (_, i) => parseInt(hex.slice(16 + i * 2, 18 + i * 2), 16))
  };
}

export function formatHwnd(hwnd) {
  if (hwnd === null || hwnd === undefined) return null;
  const address = typeof hwnd === 'bigint' ? hwnd : typeof hwnd === 'number' ? BigInt(hwnd) : koffi.address(hwnd);
  if (!address) return null;
  return '0x' + address.toString(16).toUpperCase().padStart(8, '0');
}

export function parseHwnd(value) {
  if (typeof value === 'bigint') {
    if (value <= 0n) throw new Error('Invalid window handle.');
    return value;
  }
  const text = String(value).trim();
  if (/^0x[0-9a-f]+$/i.test(text)) {
    const parsed = BigInt(text);
    if (parsed <= 0n) throw new Error(`Invalid window handle: ${value}`);
    return parsed;
  }
  if (/^\d+$/.test(text)) {
    const parsed = BigInt(text);
    if (parsed <= 0n) throw new Error(`Invalid window handle: ${value}`);
    return parsed;
  }
  return null;
}

export function rectToBox(rect) {
  const left = Math.round(rect.left);
  const top = Math.round(rect.top);
  const right = Math.round(rect.right);
  const bottom = Math.round(rect.bottom);
  const width = Math.max(0, right - left);
  const height = Math.max(0, bottom - top);
  return {
    x: left,
    y: top,
    width,
    height,
    right,
    bottom,
    center: { x: Math.round(left + width / 2), y: Math.round(top + height / 2) }
  };
}

export function isProcessElevated(processHandle = null) {
  const handle = processHandle || GetCurrentProcess();
  const tokenOut = [null];
  if (!OpenProcessToken(handle, TOKEN_QUERY, tokenOut) || !tokenOut[0]) return null;
  try {
    const buffer = Buffer.alloc(4);
    const size = [0];
    if (!GetTokenInformation(tokenOut[0], TOKEN_ELEVATION, buffer, buffer.length, size)) return null;
    return buffer.readUInt32LE(0) !== 0;
  } finally {
    CloseHandle(tokenOut[0]);
  }
}

export function isWindowsElevated() {
  return Boolean(isProcessElevated(null));
}

export function isInputDesktopAccessible() {
  const desktop = OpenInputDesktop(0, 0, 0x0001);
  if (!desktop) return false;
  CloseDesktop(desktop);
  return true;
}

export function getProcessInfo(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return { name: null, path: null, elevated: null };
  const handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
  if (!handle) return { name: null, path: null, elevated: null };
  try {
    const buf = new Uint16Array(1024);
    const size = [buf.length];
    let fullPath = null;
    if (QueryFullProcessImageNameW(handle, 0, buf, size) && size[0] > 0) {
      fullPath = Buffer.from(buf.buffer, 0, size[0] * 2).toString('utf16le');
    }
    const elevated = isProcessElevated(handle);
    return { name: fullPath ? path.basename(fullPath) : null, path: fullPath, elevated };
  } finally {
    CloseHandle(handle);
  }
}
