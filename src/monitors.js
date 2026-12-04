import koffi from 'koffi';
import { user32, shcore, RECT, ensureDpiAwareness, rectToBox } from './win32.js';

const MONITORINFOEXW = koffi.struct('MONITORINFOEXW', {
  cbSize: 'uint32',
  rcMonitor: RECT,
  rcWork: RECT,
  dwFlags: 'uint32',
  szDevice: koffi.array('uint16', 32)
});

const MonitorEnumProc = koffi.proto('int32 __stdcall MonitorEnumProc(void*, void*, const RECT*, intptr_t)');
const EnumDisplayMonitors = user32.func('int32 __stdcall EnumDisplayMonitors(void*, const RECT*, MonitorEnumProc*, intptr_t)');
const GetMonitorInfoW = user32.func('int32 __stdcall GetMonitorInfoW(void*, _Inout_ MONITORINFOEXW*)');
const GetSystemMetrics = user32.func('int32 __stdcall GetSystemMetrics(int32)');
const GetDpiForMonitor = shcore.func('int32 __stdcall GetDpiForMonitor(void*, int32, _Out_ uint32*, _Out_ uint32*)');

const MONITORINFOF_PRIMARY = 0x00000001;
const MDT_EFFECTIVE_DPI = 0;
const SM_XVIRTUALSCREEN = 76;
const SM_YVIRTUALSCREEN = 77;
const SM_CXVIRTUALSCREEN = 78;
const SM_CYVIRTUALSCREEN = 79;

function decodeFixedUtf16(arr) {
  let len = 0;
  while (len < arr.length && arr[len] !== 0) len++;
  return Buffer.from(Uint16Array.from(arr.slice(0, len)).buffer).toString('utf16le');
}

export function getVirtualDesktopBounds() {
  ensureDpiAwareness();
  const x = GetSystemMetrics(SM_XVIRTUALSCREEN);
  const y = GetSystemMetrics(SM_YVIRTUALSCREEN);
  const width = GetSystemMetrics(SM_CXVIRTUALSCREEN);
  const height = GetSystemMetrics(SM_CYVIRTUALSCREEN);
  return { x, y, width, height, right: x + width, bottom: y + height };
}

export function listMonitors() {
  ensureDpiAwareness();
  const monitors = [];
  const cb = koffi.register((hMonitor) => {
    const info = {
      cbSize: koffi.sizeof(MONITORINFOEXW),
      rcMonitor: { left: 0, top: 0, right: 0, bottom: 0 },
      rcWork: { left: 0, top: 0, right: 0, bottom: 0 },
      dwFlags: 0,
      szDevice: new Array(32).fill(0)
    };
    if (GetMonitorInfoW(hMonitor, info)) {
      const dpiX = [96], dpiY = [96];
      try { GetDpiForMonitor(hMonitor, MDT_EFFECTIVE_DPI, dpiX, dpiY); } catch { /* default 96 */ }
      const bounds = rectToBox(info.rcMonitor);
      const workArea = rectToBox(info.rcWork);
      monitors.push({
        index: monitors.length + 1,
        device: decodeFixedUtf16(info.szDevice),
        primary: Boolean(info.dwFlags & MONITORINFOF_PRIMARY),
        dpi: { x: dpiX[0], y: dpiY[0], scale: Number((dpiX[0] / 96).toFixed(2)) },
        bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
        workArea: { x: workArea.x, y: workArea.y, width: workArea.width, height: workArea.height }
      });
    }
    return 1;
  }, koffi.pointer(MonitorEnumProc));
  try {
    EnumDisplayMonitors(null, null, cb, 0);
  } finally {
    koffi.unregister(cb);
  }
  return monitors;
}

export function getMonitor(selector) {
  const monitors = listMonitors();
  if (!monitors.length) throw new Error('No display monitors found.');
  if (selector === undefined || selector === null || selector === 'primary') {
    return monitors.find(m => m.primary) || monitors[0];
  }
  const index = Number(selector);
  if (Number.isInteger(index) && index >= 1 && index <= monitors.length) return monitors[index - 1];
  const byDevice = monitors.find(m => m.device.toLowerCase() === String(selector).toLowerCase());
  if (byDevice) return byDevice;
  throw new Error(`Monitor not found: ${selector}. Available monitors: 1..${monitors.length}.`);
}
