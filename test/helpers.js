import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const project = fileURLToPath(new URL('../', import.meta.url));
export const exec = promisify(execFile);
export const node = (args, options = {}) => exec(process.execPath, args, {
  cwd: project,
  windowsHide: true,
  timeout: 60000,
  maxBuffer: 8 * 1024 * 1024,
  ...options
});
export const cli = (home, args, options = {}) => node(['bin/winuse.js', '--home', home, ...args], options);

export function temporary() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "winuse test ' \u00e7 "));
}

export function removeTemporary(dir) {
  if (!path.resolve(dir).startsWith(path.resolve(os.tmpdir()) + path.sep) || !path.basename(dir).startsWith('winuse test ')) {
    throw new Error('Invalid test cleanup directory.');
  }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}
