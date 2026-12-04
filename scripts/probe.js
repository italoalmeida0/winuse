import koffi from 'koffi';
import { isWindowsElevated } from '../src/win32.js';
import { probeUia } from '../src/uia.js';

const uia = probeUia();
console.log(`Native runtime ready (${process.arch}, koffi ${koffi.version}, UIA: ${uia.available ? 'ok' : 'unavailable'}, elevated: ${isWindowsElevated()})`);
