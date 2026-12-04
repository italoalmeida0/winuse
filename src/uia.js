import { setTimeout as delay } from 'node:timers/promises';
import koffi from 'koffi';
import { POINT, RECT, GUID, ensureDpiAwareness, parseGuid, formatHwnd, parseHwnd, rectToBox } from './win32.js';
import { resolveWindow, listWindows, stripHandle } from './windows.js';

const ole32 = koffi.load('ole32.dll');
const oleaut32 = koffi.load('oleaut32.dll');

const CoInitializeEx = ole32.func('int32 __stdcall CoInitializeEx(void*, uint32)');
const CoUninitialize = ole32.func('void __stdcall CoUninitialize()');
const CoCreateInstance = ole32.func('int32 __stdcall CoCreateInstance(const GUID*, void*, uint32, const GUID*, _Out_ void**)');

const SysAllocString = oleaut32.func('void* __stdcall SysAllocString(const char16_t*)');
const SysFreeString = oleaut32.func('void __stdcall SysFreeString(void*)');
const SafeArrayGetLBound = oleaut32.func('int32 __stdcall SafeArrayGetLBound(void*, uint32, _Out_ int32*)');
const SafeArrayGetUBound = oleaut32.func('int32 __stdcall SafeArrayGetUBound(void*, uint32, _Out_ int32*)');
const SafeArrayAccessData = oleaut32.func('int32 __stdcall SafeArrayAccessData(void*, _Out_ void**)');
const SafeArrayUnaccessData = oleaut32.func('int32 __stdcall SafeArrayUnaccessData(void*)');
const SafeArrayDestroy = oleaut32.func('int32 __stdcall SafeArrayDestroy(void*)');

// Shared COM method prototypes
const ProtoRelease = koffi.proto('uint32 __stdcall UiaRelease(void*)');
const ProtoNoArg = koffi.proto('int32 __stdcall UiaNoArg(void*)');
const ProtoOutPtr = koffi.proto('int32 __stdcall UiaOutPtr(void*, _Out_ void**)');
const ProtoOutInt = koffi.proto('int32 __stdcall UiaOutInt(void*, _Out_ int32*)');
const ProtoOutRect = koffi.proto('int32 __stdcall UiaOutRect(void*, _Out_ RECT*)');
const ProtoInPtrOutPtr = koffi.proto('int32 __stdcall UiaInPtrOutPtr(void*, void*, _Out_ void**)');
const ProtoFromPoint = koffi.proto('int32 __stdcall UiaFromPoint(void*, POINT, _Out_ void**)');
const ProtoGetPatternAs = koffi.proto('int32 __stdcall UiaGetPatternAs(void*, int32, const GUID*, _Out_ void**)');
const ProtoSetBstr = koffi.proto('int32 __stdcall UiaSetBstr(void*, void*)');
const ProtoGetClickablePoint = koffi.proto('int32 __stdcall UiaGetClickablePoint(void*, _Out_ POINT*, _Out_ int32*)');

const CLSID_CUIAutomation = parseGuid('{ff48dba4-60ef-4201-aa87-54103eef594e}');
const IID_IUIAutomation = parseGuid('{30cbe57d-d9d0-452a-ab13-7ac5ac4825ee}');
const IID_InvokePattern = parseGuid('{fb377fbe-8ea6-46d5-9c73-6499642d3059}');
const IID_ValuePattern = parseGuid('{a94cd8b1-0844-4cd6-9d2d-640537ab39e9}');
const IID_TogglePattern = parseGuid('{94cf8058-9b8d-4ab9-8bfd-4cd0a33c8c70}');
const IID_SelectionItemPattern = parseGuid('{a8efa66a-0fda-421a-9194-38021f3578ea}');
const IID_ExpandCollapsePattern = parseGuid('{619be086-1f4e-4ee4-bafa-210128738730}');
const IID_ScrollItemPattern = parseGuid('{b488300f-d015-4f19-9c29-bb595e3645ef}');

const PATTERN_INVOKE = 10000;
const PATTERN_VALUE = 10002;
const PATTERN_EXPAND_COLLAPSE = 10005;
const PATTERN_SELECTION_ITEM = 10010;
const PATTERN_TOGGLE = 10015;
const PATTERN_SCROLL_ITEM = 10017;

export const CONTROL_TYPES = {
  50000: 'Button',
  50001: 'Calendar',
  50002: 'CheckBox',
  50003: 'ComboBox',
  50004: 'Edit',
  50005: 'Hyperlink',
  50006: 'Image',
  50007: 'ListItem',
  50008: 'List',
  50009: 'Menu',
  50010: 'MenuBar',
  50011: 'MenuItem',
  50012: 'ProgressBar',
  50013: 'RadioButton',
  50014: 'ScrollBar',
  50015: 'Slider',
  50016: 'Spinner',
  50017: 'StatusBar',
  50018: 'Tab',
  50019: 'TabItem',
  50020: 'Text',
  50021: 'ToolBar',
  50022: 'ToolTip',
  50023: 'Tree',
  50024: 'TreeItem',
  50025: 'Custom',
  50026: 'Group',
  50027: 'Thumb',
  50028: 'DataGrid',
  50029: 'DataItem',
  50030: 'Document',
  50031: 'SplitButton',
  50032: 'Window',
  50033: 'Pane',
  50034: 'Header',
  50035: 'HeaderItem',
  50036: 'Table',
  50037: 'TitleBar',
  50038: 'Separator',
  50039: 'SemanticZoom',
  50040: 'AppBar'
};

export const INTERACTIVE_TYPES = new Set([
  'Button', 'Calendar', 'CheckBox', 'ComboBox', 'Edit', 'Hyperlink',
  'ListItem', 'MenuItem', 'RadioButton', 'Slider', 'Spinner',
  'TabItem', 'TreeItem', 'DataItem', 'Document', 'SplitButton'
]);

const VALUE_TYPES = new Set(['Edit', 'Document', 'ComboBox', 'Slider', 'Spinner']);
const TOGGLE_TYPES = new Set(['CheckBox', 'Button', 'MenuItem', 'SplitButton']);
const SELECT_TYPES = new Set(['RadioButton', 'TabItem', 'ListItem', 'TreeItem']);
const EXPAND_TYPES = new Set(['ComboBox', 'TreeItem', 'MenuItem', 'SplitButton']);
const TOGGLE_STATES = ['off', 'on', 'indeterminate'];
const EXPAND_STATES = ['collapsed', 'expanded', 'partial', 'leaf'];

const COINIT_MULTITHREADED = 0x0;
const CLSCTX_INPROC_SERVER = 0x1;
const RPC_E_CHANGED_MODE = -2147417850; // 0x80010106

let comState = null;

function vtable(obj, count) {
  return koffi.decode(koffi.decode(obj, 'void*'), 'void*', count);
}

function releaseCom(obj) {
  if (!obj) return;
  try {
    const fns = vtable(obj, 3);
    koffi.decode(fns[2], ProtoRelease)(obj);
  } catch { /* ignore release errors on dead COM proxies */ }
}

function readBstr(ptr) {
  if (!ptr) return '';
  try { return koffi.decode(ptr, 'char16_t', -1); }
  finally { SysFreeString(ptr); }
}

function readSafeArrayInt32(sa) {
  if (!sa) return [];
  try {
    const lb = [0], ub = [0], data = [null];
    if (SafeArrayGetLBound(sa, 1, lb) < 0 || SafeArrayGetUBound(sa, 1, ub) < 0) return [];
    const count = ub[0] - lb[0] + 1;
    if (count <= 0) return [];
    if (SafeArrayAccessData(sa, data) < 0 || !data[0]) return [];
    try { return Array.from(koffi.decode(data[0], 'int32', count)); }
    finally { SafeArrayUnaccessData(sa); }
  } finally {
    SafeArrayDestroy(sa);
  }
}

function initUia() {
  if (comState) return comState;
  ensureDpiAwareness();
  const hrInit = CoInitializeEx(null, COINIT_MULTITHREADED);
  const initializedHere = hrInit === 0 || hrInit === 1;
  if (!initializedHere && hrInit !== RPC_E_CHANGED_MODE) {
    throw new Error(`CoInitializeEx failed (HRESULT 0x${(hrInit >>> 0).toString(16)}).`);
  }
  const uiaOut = [null];
  const hrCreate = CoCreateInstance(CLSID_CUIAutomation, null, CLSCTX_INPROC_SERVER, IID_IUIAutomation, uiaOut);
  if (hrCreate < 0 || !uiaOut[0]) {
    if (initializedHere) CoUninitialize();
    throw new Error(`Could not create IUIAutomation (HRESULT 0x${(hrCreate >>> 0).toString(16)}).`);
  }
  const uia = uiaOut[0];
  const uiaFns = vtable(uia, 20);
  const walkerOut = [null];
  const hrWalker = koffi.decode(uiaFns[14], ProtoOutPtr)(uia, walkerOut);
  if (hrWalker < 0 || !walkerOut[0]) {
    releaseCom(uia);
    if (initializedHere) CoUninitialize();
    throw new Error(`Could not get UIA ControlViewWalker (HRESULT 0x${(hrWalker >>> 0).toString(16)}).`);
  }
  const walker = walkerOut[0];
  const walkerFns = vtable(walker, 16);
  comState = {
    initializedHere,
    uia,
    walker,
    getRoot: koffi.decode(uiaFns[5], ProtoOutPtr),
    fromHandle: koffi.decode(uiaFns[6], ProtoInPtrOutPtr),
    fromPoint: koffi.decode(uiaFns[7], ProtoFromPoint),
    getFocused: koffi.decode(uiaFns[8], ProtoOutPtr),
    firstChild: koffi.decode(walkerFns[4], ProtoInPtrOutPtr),
    nextSibling: koffi.decode(walkerFns[6], ProtoInPtrOutPtr)
  };
  process.once('exit', closeUia);
  return comState;
}

export function closeUia() {
  if (!comState) return;
  const state = comState;
  comState = null;
  releaseCom(state.walker);
  releaseCom(state.uia);
  if (state.initializedHere) {
    try { CoUninitialize(); } catch { /* ignore */ }
  }
}

export function probeUia() {
  const { uia, getRoot } = initUia();
  const rootOut = [null];
  const hr = getRoot(uia, rootOut);
  if (hr < 0 || !rootOut[0]) throw new Error(`UI Automation GetRootElement failed (0x${(hr >>> 0).toString(16)}).`);
  try {
    const info = readElement(rootOut[0], 0, { patterns: false });
    return { available: true, rootName: info.name, rootControlType: info.controlType };
  } finally {
    releaseCom(rootOut[0]);
  }
}

function getPattern(el, eFns, patternId, iid) {
  const out = [null];
  const hr = koffi.decode(eFns[14], ProtoGetPatternAs)(el, patternId, iid, out);
  return hr >= 0 && out[0] ? out[0] : null;
}

function readElement(el, depth = 0, { patterns = true, maxValueLength = 200 } = {}) {
  const eFns = vtable(el, 86);
  const outInt = [0];
  const outPtr = [null];
  const rect = { left: 0, top: 0, right: 0, bottom: 0 };

  const getInt = idx => { outInt[0] = 0; return koffi.decode(eFns[idx], ProtoOutInt)(el, outInt) >= 0 ? outInt[0] : 0; };
  const getStr = idx => { outPtr[0] = null; return koffi.decode(eFns[idx], ProtoOutPtr)(el, outPtr) >= 0 ? readBstr(outPtr[0]) : ''; };

  const pid = getInt(20);
  const controlTypeId = getInt(21);
  const controlType = CONTROL_TYPES[controlTypeId] || `Control(${controlTypeId})`;
  const name = getStr(23);
  const focused = Boolean(getInt(26));
  const focusable = Boolean(getInt(27));
  const enabled = Boolean(getInt(28));
  const automationId = getStr(29);
  const className = getStr(30);
  const offscreen = Boolean(getInt(38));

  outPtr[0] = null;
  const nativeHwnd = koffi.decode(eFns[36], ProtoOutPtr)(el, outPtr) >= 0 && outPtr[0] ? formatHwnd(outPtr[0]) : null;

  const hasRect = koffi.decode(eFns[43], ProtoOutRect)(el, rect) >= 0;
  const box = hasRect ? rectToBox(rect) : { x: 0, y: 0, width: 0, height: 0, center: { x: 0, y: 0 } };

  const clickPt = { x: 0, y: 0 };
  const gotClick = [0];
  let center = box.center;
  if (koffi.decode(eFns[85], ProtoGetClickablePoint)(el, clickPt, gotClick) >= 0 && gotClick[0]) {
    center = { x: clickPt.x, y: clickPt.y };
  }

  outPtr[0] = null;
  const runtimeId = koffi.decode(eFns[4], ProtoOutPtr)(el, outPtr) >= 0 ? readSafeArrayInt32(outPtr[0]) : [];

  const info = {
    controlType,
    name,
    automationId,
    className,
    pid,
    hwnd: nativeHwnd,
    enabled,
    focused,
    focusable,
    offscreen,
    rect: { x: box.x, y: box.y, width: box.width, height: box.height },
    center,
    runtimeId,
    depth
  };

  if (patterns) {
    if (VALUE_TYPES.has(controlType)) {
      const vp = getPattern(el, eFns, PATTERN_VALUE, IID_ValuePattern);
      if (vp) {
        try {
          const vFns = vtable(vp, 6);
          const vPtr = [null], ro = [0];
          if (koffi.decode(vFns[4], ProtoOutPtr)(vp, vPtr) >= 0) {
            const raw = readBstr(vPtr[0]);
            info.value = raw.length > maxValueLength ? raw.slice(0, maxValueLength) + '...' : raw;
          }
          if (koffi.decode(vFns[5], ProtoOutInt)(vp, ro) >= 0) info.readOnly = Boolean(ro[0]);
        } finally { releaseCom(vp); }
      }
    }
    if (TOGGLE_TYPES.has(controlType)) {
      const tp = getPattern(el, eFns, PATTERN_TOGGLE, IID_TogglePattern);
      if (tp) {
        try {
          const tFns = vtable(tp, 5);
          const st = [0];
          if (koffi.decode(tFns[4], ProtoOutInt)(tp, st) >= 0 && TOGGLE_STATES[st[0]]) {
            info.toggleState = TOGGLE_STATES[st[0]];
          }
        } finally { releaseCom(tp); }
      }
    }
    if (SELECT_TYPES.has(controlType)) {
      const sp = getPattern(el, eFns, PATTERN_SELECTION_ITEM, IID_SelectionItemPattern);
      if (sp) {
        try {
          const sFns = vtable(sp, 7);
          const sel = [0];
          if (koffi.decode(sFns[6], ProtoOutInt)(sp, sel) >= 0) info.selected = Boolean(sel[0]);
        } finally { releaseCom(sp); }
      }
    }
    if (EXPAND_TYPES.has(controlType)) {
      const ep = getPattern(el, eFns, PATTERN_EXPAND_COLLAPSE, IID_ExpandCollapsePattern);
      if (ep) {
        try {
          const epFns = vtable(ep, 6);
          const ex = [0];
          if (koffi.decode(epFns[5], ProtoOutInt)(ep, ex) >= 0 && EXPAND_STATES[ex[0]]) {
            info.expandState = EXPAND_STATES[ex[0]];
          }
        } finally { releaseCom(ep); }
      }
    }
  }

  return info;
}

function sameRuntimeId(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const CONTAINER_TYPES = new Set(['Window', 'Pane', 'Group', 'Custom', 'ToolBar', 'TitleBar', 'MenuBar', 'StatusBar']);

function shouldIncludeElement(info, { interactive, all, offscreen }) {
  if (!offscreen && info.offscreen) return false;
  if (all) return true;
  if (!offscreen && (info.rect.width <= 0 || info.rect.height <= 0)) return false;
  const isInteractive = INTERACTIVE_TYPES.has(info.controlType) || info.toggleState !== undefined || (info.focusable && !CONTAINER_TYPES.has(info.controlType));
  if (interactive) return isInteractive;
  if (isInteractive) return true;
  if (info.controlType === 'Text' && info.name.trim().length > 0) return true;
  if (info.value !== undefined && info.value.length > 0) return true;
  return false;
}

function getRootForTarget({ window, desktop }) {
  const ctx = initUia();
  if (desktop) {
    const out = [null];
    const hr = ctx.getRoot(ctx.uia, out);
    if (hr < 0 || !out[0]) throw new Error('Could not get UIA desktop root element.');
    return { element: out[0], windowInfo: null };
  }
  const win = resolveWindow(window || 'active');
  const out = [null];
  const hr = ctx.fromHandle(ctx.uia, win.handle, out);
  if (hr < 0 || !out[0]) {
    throw new Error(`Could not inspect window "${win.title}" (${win.hwnd}) via UI Automation.`);
  }
  return { element: out[0], windowInfo: stripHandle(win) };
}

export function takeSnapshot({
  window = null,
  desktop = false,
  interactive = false,
  all = false,
  offscreen = false,
  maxDepth = 12,
  maxNodes = 250,
  timeoutMs = 5000
} = {}) {
  const ctx = initUia();
  const { element: rootEl, windowInfo } = getRootForTarget({ window, desktop });
  const deadline = Date.now() + timeoutMs;
  const elements = [];
  const truncatedBy = new Set();
  let visited = 0;

  const stopped = () => {
    if (elements.length >= maxNodes) { truncatedBy.add('limit'); return true; }
    if (Date.now() > deadline) { truncatedBy.add('timeout'); return true; }
    return false;
  };

  const walk = (el, depth) => {
    if (stopped()) return;
    visited++;
    const info = readElement(el, depth, { patterns: true });
    if (depth > 0 && shouldIncludeElement(info, { interactive, all, offscreen })) {
      elements.push({ ref: `@e${elements.length + 1}`, ...info });
      if (elements.length >= maxNodes) { truncatedBy.add('limit'); return; }
    }
    if (!offscreen && depth > 0 && info.offscreen && info.rect.width === 0 && info.rect.height === 0) return;

    const childOut = [null];
    if (ctx.firstChild(ctx.walker, el, childOut) < 0 || !childOut[0]) return;
    if (depth >= maxDepth) {
      truncatedBy.add('depth');
      releaseCom(childOut[0]);
      return;
    }
    let current = childOut[0];
    while (current) {
      let next = null;
      try {
        if (!stopped()) walk(current, depth + 1);
        if (!stopped()) {
          const nextOut = [null];
          if (ctx.nextSibling(ctx.walker, current, nextOut) >= 0 && nextOut[0]) next = nextOut[0];
        }
      } finally {
        releaseCom(current);
      }
      current = next;
    }
  };

  try {
    walk(rootEl, 0);
  } finally {
    releaseCom(rootEl);
  }

  return {
    capturedAt: new Date().toISOString(),
    window: windowInfo,
    visited,
    truncated: truncatedBy.size > 0,
    truncatedBy: Array.from(truncatedBy),
    elements
  };
}

export async function takeSnapshotReady(options = {}) {
  let snap = takeSnapshot(options);
  // Chromium / Electron lazily activates web-content UIA on the first query;
  // retry once briefly when no Document node appeared yet.
  if (!options.desktop && snap.window?.className === 'Chrome_WidgetWin_1' && !snap.elements.some(e => e.controlType === 'Document')) {
    await delay(200);
    const retry = takeSnapshot(options);
    if (retry.elements.length > snap.elements.length || retry.elements.some(e => e.controlType === 'Document')) {
      snap = retry;
    }
  }
  return snap;
}

export function formatSnapshotText(snapshot) {
  const lines = [];
  if (snapshot.window) {
    const w = snapshot.window;
    lines.push(`Window: ${w.title || '(untitled)'} (hwnd=${w.hwnd}, pid=${w.pid}, rect=${w.bounds.x},${w.bounds.y},${w.bounds.width}x${w.bounds.height})`);
  } else {
    lines.push('Window: Desktop (root)');
  }
  const reason = snapshot.truncatedBy?.length ? ` by ${snapshot.truncatedBy.join('/')}` : '';
  lines.push(`Elements: ${snapshot.elements.length}${snapshot.truncated ? ` (truncated${reason}; pass --depth/--limit or use "winuse find")` : ''}`);
  if (snapshot.elements.length) lines.push('');
  for (const el of snapshot.elements) {
    const indent = '  '.repeat(Math.min(Math.max(0, el.depth - 1), 6));
    const parts = [`${indent}${el.ref} [${el.controlType}]`];
    if (el.name) parts.push(JSON.stringify(el.name));
    if (el.automationId) parts.push(`id=${JSON.stringify(el.automationId)}`);
    if (el.value !== undefined && el.value !== '') parts.push(`value=${JSON.stringify(el.value)}`);
    if (el.focused) parts.push('focused');
    if (!el.enabled) parts.push('disabled');
    if (el.toggleState) parts.push(`checked=${el.toggleState}`);
    if (el.selected) parts.push('selected');
    if (el.expandState && el.expandState !== 'leaf') parts.push(el.expandState);
    if (el.offscreen) parts.push('offscreen');
    parts.push(`(${el.rect.x},${el.rect.y} ${el.rect.width}x${el.rect.height})`);
    lines.push(parts.join(' '));
  }
  return lines.join('\n');
}

export function elementAtPoint(x, y) {
  const ctx = initUia();
  const out = [null];
  const hr = ctx.fromPoint(ctx.uia, { x: Math.round(x), y: Math.round(y) }, out);
  if (hr < 0 || !out[0]) {
    const detail = hr < 0 ? ` (HRESULT 0x${(hr >>> 0).toString(16)})` : '';
    throw new Error(`No UI element found at (${x}, ${y})${detail}.`);
  }
  try {
    return readElement(out[0], 0, { patterns: true });
  } finally {
    releaseCom(out[0]);
  }
}

export function getFocusedElement() {
  const ctx = initUia();
  const out = [null];
  const hr = ctx.getFocused(ctx.uia, out);
  if (hr < 0 || !out[0]) return null;
  try {
    return readElement(out[0], 0, { patterns: true });
  } finally {
    releaseCom(out[0]);
  }
}

function matchesQuery(el, { name, type, automationId, exact }) {
  if (type && el.controlType.toLowerCase() !== type.toLowerCase()) return false;
  if (automationId) {
    const a = (el.automationId || '').toLowerCase();
    const b = automationId.toLowerCase();
    if (exact ? a !== b : !a.includes(b)) return false;
  }
  if (name) {
    const a = (el.name || '').toLowerCase();
    const b = name.toLowerCase();
    if (exact ? a !== b : !a.includes(b)) return false;
  }
  return true;
}

export function findElements({
  window = null,
  desktop = false,
  name = null,
  type = null,
  automationId = null,
  exact = false,
  offscreen = false,
  maxDepth = 15,
  limit = 50,
  timeoutMs = 5000
} = {}) {
  const snapshot = takeSnapshot({
    window,
    desktop,
    all: true,
    offscreen,
    maxDepth,
    maxNodes: Math.max(limit * 20, 1000),
    timeoutMs
  });
  const matches = [];
  for (const el of snapshot.elements) {
    if (matchesQuery(el, { name, type, automationId, exact })) {
      matches.push({ ...el, ref: `@e${matches.length + 1}` });
      if (matches.length >= limit) break;
    }
  }
  return {
    capturedAt: snapshot.capturedAt,
    window: snapshot.window,
    elements: matches
  };
}

function findLiveElement(savedRef, { maxDepth = 18, timeoutMs = 4000 } = {}) {
  const ctx = initUia();
  const { element: saved, window: savedWin } = savedRef;
  let rootEl = null;
  if (savedWin?.hwnd) {
    const handle = parseHwnd(savedWin.hwnd);
    if (handle) {
      const out = [null];
      if (ctx.fromHandle(ctx.uia, handle, out) >= 0 && out[0]) rootEl = out[0];
    }
  }
  if (!rootEl) {
    const out = [null];
    if (ctx.getRoot(ctx.uia, out) >= 0 && out[0]) rootEl = out[0];
  }
  if (!rootEl) return null;

  const deadline = Date.now() + timeoutMs;
  const targetRid = saved.runtimeId;
  let fallbackEl = null;
  let fallbackDist = Infinity;

  const walk = (el, depth) => {
    if (Date.now() > deadline) return null;
    const eFns = vtable(el, 44);
    const outPtr = [null];
    const rid = koffi.decode(eFns[4], ProtoOutPtr)(el, outPtr) >= 0 ? readSafeArrayInt32(outPtr[0]) : [];
    if (sameRuntimeId(rid, targetRid)) return el;

    // Track best semantic fallback in case runtimeId rotated.
    const ctOut = [0];
    const ctId = koffi.decode(eFns[21], ProtoOutInt)(el, ctOut) >= 0 ? ctOut[0] : 0;
    const ctName = CONTROL_TYPES[ctId] || '';
    if (ctName === saved.controlType) {
      const namePtr = [null], idPtr = [null];
      const name = koffi.decode(eFns[23], ProtoOutPtr)(el, namePtr) >= 0 ? readBstr(namePtr[0]) : '';
      const aid = koffi.decode(eFns[29], ProtoOutPtr)(el, idPtr) >= 0 ? readBstr(idPtr[0]) : '';
      const idMatch = saved.automationId && aid === saved.automationId;
      const nameMatch = saved.name && name === saved.name;
      if (idMatch || nameMatch) {
        const rect = { left: 0, top: 0, right: 0, bottom: 0 };
        koffi.decode(eFns[43], ProtoOutRect)(el, rect);
        const box = rectToBox(rect);
        const dist = Math.hypot(box.center.x - saved.center.x, box.center.y - saved.center.y);
        const score = (idMatch ? 0 : 1000) + dist;
        if (score < fallbackDist) {
          if (fallbackEl) releaseCom(fallbackEl);
          // AddRef so it survives traversal release
          const addRef = koffi.decode(eFns[1], ProtoRelease);
          addRef(el);
          fallbackEl = el;
          fallbackDist = score;
        }
      }
    }

    if (depth >= maxDepth) return null;
    const childOut = [null];
    if (ctx.firstChild(ctx.walker, el, childOut) < 0 || !childOut[0]) return null;
    let current = childOut[0];
    while (current) {
      const found = walk(current, depth + 1);
      if (found) {
        if (found !== current) releaseCom(current);
        return found;
      }
      const nextOut = [null];
      const hasNext = ctx.nextSibling(ctx.walker, current, nextOut) >= 0 && nextOut[0];
      releaseCom(current);
      current = hasNext ? nextOut[0] : null;
    }
    return null;
  };

  try {
    const exact = walk(rootEl, 0);
    if (exact) {
      if (fallbackEl) releaseCom(fallbackEl);
      if (exact !== rootEl) releaseCom(rootEl);
      return exact;
    }
    releaseCom(rootEl);
    return fallbackEl;
  } catch (error) {
    if (fallbackEl) releaseCom(fallbackEl);
    releaseCom(rootEl);
    throw error;
  }
}

function withLiveElement(savedRef, fn) {
  const el = findLiveElement(savedRef);
  if (!el) {
    throw new Error(`Could not re-locate live UI element ${savedRef.element.ref} (${savedRef.element.controlType} ${JSON.stringify(savedRef.element.name)}). Take a fresh snapshot.`);
  }
  try { return fn(el, vtable(el, 86)); }
  finally { releaseCom(el); }
}

export function resolveLiveElementPoint(savedRef) {
  const el = findLiveElement(savedRef, { timeoutMs: 1500 });
  if (el) {
    try {
      const info = readElement(el, 0, { patterns: false });
      if (info.rect.width > 0 && info.rect.height > 0) {
        return { x: info.center.x, y: info.center.y, live: true, element: info };
      }
    } finally { releaseCom(el); }
  }
  return { x: savedRef.element.center.x, y: savedRef.element.center.y, live: false, element: savedRef.element };
}

export function focusElement(savedRef) {
  return withLiveElement(savedRef, (el, eFns) => {
    const hr = koffi.decode(eFns[3], ProtoNoArg)(el);
    if (hr < 0) throw new Error(`SetFocus failed (HRESULT 0x${(hr >>> 0).toString(16)}).`);
    return readElement(el, 0, { patterns: true });
  });
}

export function invokeElement(savedRef) {
  return withLiveElement(savedRef, (el, eFns) => {
    const inv = getPattern(el, eFns, PATTERN_INVOKE, IID_InvokePattern);
    if (inv) {
      try {
        const fns = vtable(inv, 4);
        const hr = koffi.decode(fns[3], ProtoNoArg)(inv);
        if (hr < 0) throw new Error(`Invoke failed (HRESULT 0x${(hr >>> 0).toString(16)}).`);
        return { pattern: 'Invoke', element: readElement(el, 0, { patterns: true }) };
      } finally { releaseCom(inv); }
    }
    const tog = getPattern(el, eFns, PATTERN_TOGGLE, IID_TogglePattern);
    if (tog) {
      try {
        const fns = vtable(tog, 5);
        const hr = koffi.decode(fns[3], ProtoNoArg)(tog);
        if (hr < 0) throw new Error(`Toggle failed (HRESULT 0x${(hr >>> 0).toString(16)}).`);
        return { pattern: 'Toggle', element: readElement(el, 0, { patterns: true }) };
      } finally { releaseCom(tog); }
    }
    const sel = getPattern(el, eFns, PATTERN_SELECTION_ITEM, IID_SelectionItemPattern);
    if (sel) {
      try {
        const fns = vtable(sel, 7);
        const hr = koffi.decode(fns[3], ProtoNoArg)(sel);
        if (hr < 0) throw new Error(`Select failed (HRESULT 0x${(hr >>> 0).toString(16)}).`);
        return { pattern: 'SelectionItem', element: readElement(el, 0, { patterns: true }) };
      } finally { releaseCom(sel); }
    }
    throw new Error(`Element ${savedRef.element.ref} (${savedRef.element.controlType}) does not support Invoke, Toggle, or SelectionItem. Use "winuse click ${savedRef.element.ref}" instead.`);
  });
}

export function setElementValue(savedRef, text) {
  return withLiveElement(savedRef, (el, eFns) => {
    const vp = getPattern(el, eFns, PATTERN_VALUE, IID_ValuePattern);
    if (!vp) {
      throw new Error(`Element ${savedRef.element.ref} (${savedRef.element.controlType}) does not support ValuePattern. Use "winuse type ${savedRef.element.ref} ..." instead.`);
    }
    const bstr = SysAllocString(String(text));
    if (!bstr) {
      releaseCom(vp);
      throw new Error('SysAllocString failed.');
    }
    try {
      const fns = vtable(vp, 6);
      const hr = koffi.decode(fns[3], ProtoSetBstr)(vp, bstr);
      if (hr < 0) throw new Error(`SetValue failed (HRESULT 0x${(hr >>> 0).toString(16)}).`);
      return { pattern: 'Value', element: readElement(el, 0, { patterns: true }) };
    } finally {
      SysFreeString(bstr);
      releaseCom(vp);
    }
  });
}

export function toggleElement(savedRef) {
  return withLiveElement(savedRef, (el, eFns) => {
    const tp = getPattern(el, eFns, PATTERN_TOGGLE, IID_TogglePattern);
    if (!tp) throw new Error(`Element ${savedRef.element.ref} does not support TogglePattern.`);
    try {
      const fns = vtable(tp, 5);
      const hr = koffi.decode(fns[3], ProtoNoArg)(tp);
      if (hr < 0) throw new Error(`Toggle failed (HRESULT 0x${(hr >>> 0).toString(16)}).`);
      return { pattern: 'Toggle', element: readElement(el, 0, { patterns: true }) };
    } finally { releaseCom(tp); }
  });
}

export function selectElement(savedRef) {
  return withLiveElement(savedRef, (el, eFns) => {
    const sp = getPattern(el, eFns, PATTERN_SELECTION_ITEM, IID_SelectionItemPattern);
    if (!sp) throw new Error(`Element ${savedRef.element.ref} does not support SelectionItemPattern.`);
    try {
      const fns = vtable(sp, 7);
      const hr = koffi.decode(fns[3], ProtoNoArg)(sp);
      if (hr < 0) throw new Error(`Select failed (HRESULT 0x${(hr >>> 0).toString(16)}).`);
      return { pattern: 'SelectionItem', element: readElement(el, 0, { patterns: true }) };
    } finally { releaseCom(sp); }
  });
}

export function expandCollapseElement(savedRef, action) {
  return withLiveElement(savedRef, (el, eFns) => {
    const ep = getPattern(el, eFns, PATTERN_EXPAND_COLLAPSE, IID_ExpandCollapsePattern);
    if (!ep) throw new Error(`Element ${savedRef.element.ref} does not support ExpandCollapsePattern.`);
    try {
      const fns = vtable(ep, 6);
      const idx = action === 'collapse' ? 4 : 3;
      const hr = koffi.decode(fns[idx], ProtoNoArg)(ep);
      if (hr < 0) throw new Error(`${action} failed (HRESULT 0x${(hr >>> 0).toString(16)}).`);
      return { pattern: 'ExpandCollapse', element: readElement(el, 0, { patterns: true }) };
    } finally { releaseCom(ep); }
  });
}

export function scrollElementIntoView(savedRef) {
  return withLiveElement(savedRef, (el, eFns) => {
    const sp = getPattern(el, eFns, PATTERN_SCROLL_ITEM, IID_ScrollItemPattern);
    if (!sp) throw new Error(`Element ${savedRef.element.ref} does not support ScrollItemPattern.`);
    try {
      const fns = vtable(sp, 4);
      const hr = koffi.decode(fns[3], ProtoNoArg)(sp);
      if (hr < 0) throw new Error(`ScrollIntoView failed (HRESULT 0x${(hr >>> 0).toString(16)}).`);
      return { pattern: 'ScrollItem', element: readElement(el, 0, { patterns: true }) };
    } finally { releaseCom(sp); }
  });
}

export async function waitForCondition({
  window = null,
  name = null,
  type = null,
  automationId = null,
  gone = false,
  timeoutMs = 10000,
  intervalMs = 200
} = {}) {
  const deadline = Date.now() + timeoutMs;
  const checkElement = Boolean(name || type || automationId);
  if (!window && !checkElement) {
    throw new Error('wait requires at least one of --window, --name, --type, or --id.');
  }
  while (true) {
    let matched = null;
    if (!checkElement) {
      const needle = String(window).toLowerCase();
      const wins = listWindows();
      const found = wins.find(w => w.title.toLowerCase().includes(needle) || (w.process && w.process.toLowerCase().includes(needle)));
      if (found) matched = { window: stripHandle(found) };
    } else {
      try {
        const res = findElements({ window, name, type, automationId, limit: 1, timeoutMs: Math.min(2000, timeoutMs) });
        if (res.elements.length > 0) matched = { window: res.window, element: res.elements[0] };
      } catch {
        matched = null;
      }
    }
    if (gone && !matched) return { ok: true, gone: true };
    if (!gone && matched) return { ok: true, ...matched };
    if (Date.now() >= deadline) {
      throw new Error(`Timed out after ${timeoutMs}ms waiting for ${gone ? 'disappearance of ' : ''}target.`);
    }
    await delay(intervalMs);
  }
}
