import koffi from 'koffi';
import { user32, kernel32 } from './win32.js';

const OpenClipboard = user32.func('int32 __stdcall OpenClipboard(void*)');
const CloseClipboard = user32.func('int32 __stdcall CloseClipboard()');
const EmptyClipboard = user32.func('int32 __stdcall EmptyClipboard()');
const IsClipboardFormatAvailable = user32.func('int32 __stdcall IsClipboardFormatAvailable(uint32)');
const GetClipboardData = user32.func('void* __stdcall GetClipboardData(uint32)');
const SetClipboardData = user32.func('void* __stdcall SetClipboardData(uint32, void*)');

const GlobalAlloc = kernel32.func('void* __stdcall GlobalAlloc(uint32, uintptr_t)');
const GlobalLock = kernel32.func('void* __stdcall GlobalLock(void*)');
const GlobalUnlock = kernel32.func('int32 __stdcall GlobalUnlock(void*)');
const GlobalFree = kernel32.func('void* __stdcall GlobalFree(void*)');

const CF_UNICODETEXT = 13;
const GMEM_MOVEABLE = 0x0002;

function withClipboard(fn) {
  let opened = false;
  for (let attempt = 0; attempt < 10; attempt++) {
    if (OpenClipboard(null)) { opened = true; break; }
  }
  if (!opened) throw new Error('Could not open the Windows clipboard (locked by another application).');
  try { return fn(); }
  finally { CloseClipboard(); }
}

export function getClipboardText() {
  return withClipboard(() => {
    if (!IsClipboardFormatAvailable(CF_UNICODETEXT)) return '';
    const handle = GetClipboardData(CF_UNICODETEXT);
    if (!handle) return '';
    const ptr = GlobalLock(handle);
    if (!ptr) return '';
    try { return koffi.decode(ptr, 'char16_t', -1); }
    finally { GlobalUnlock(handle); }
  });
}

export function setClipboardText(text) {
  const str = String(text);
  const bytes = Buffer.from(str + '\0', 'utf16le');
  return withClipboard(() => {
    if (!EmptyClipboard()) throw new Error('Failed to clear the Windows clipboard.');
    const handle = GlobalAlloc(GMEM_MOVEABLE, bytes.length);
    if (!handle) throw new Error('Failed to allocate global memory for clipboard text.');
    const ptr = GlobalLock(handle);
    if (!ptr) {
      GlobalFree(handle);
      throw new Error('Failed to lock global memory for clipboard text.');
    }
    try {
      koffi.encode(ptr, 'uint8', bytes, bytes.length);
    } finally {
      GlobalUnlock(handle);
    }
    if (!SetClipboardData(CF_UNICODETEXT, handle)) {
      GlobalFree(handle);
      throw new Error('Failed to write text to the Windows clipboard.');
    }
    return str;
  });
}
