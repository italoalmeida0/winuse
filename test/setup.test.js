import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import koffi from 'koffi';
import { validateRoot, parseSetupArgs, parseSetupCommand, cleanNpmEnv, changePathValue } from '../src/setup.js';
import { project, temporary, removeTemporary, node, exec } from './helpers.js';

const flags = root => ['--root', root, '--no-path'];
const install = root => node(['scripts/install.js', ...flags(root)]);
const uninstall = root => node(['scripts/uninstall.js', ...flags(root)]);

test('setup refuses unrelated directories and links, parses commands, and sanitizes npm env', () => {
  const dir = temporary();
  try {
    const foreign = path.join(dir, 'foreign');
    fs.mkdirSync(foreign);
    fs.writeFileSync(path.join(foreign, 'important.txt'), 'keep');
    for (const root of [foreign, os.homedir(), path.parse(dir).root]) assert.throws(() => validateRoot(root));
    const target = path.join(dir, 'empty'); fs.mkdirSync(target);
    const link = path.join(dir, 'linked'); fs.symlinkSync(target, link, 'junction');
    assert.throws(() => validateRoot(link));

    const bin = 'C:\\WinUse\\bin', current = '%USERPROFILE%\\bin;D:\\Tools;;C:\\Other';
    const added = changePathValue(current, bin, true);
    assert.equal(changePathValue(added, bin, false), current);
    assert.equal(changePathValue(added, bin, true), added);

    assert.equal(parseSetupArgs(['--no-path']).path, false);
    assert.throws(() => parseSetupArgs(['--root']));

    assert.deepEqual(parseSetupCommand([]), { action: 'run', mode: 'install', args: [] });
    assert.deepEqual(parseSetupCommand(['--no-path']), { action: 'run', mode: 'install', args: ['--no-path'] });
    assert.deepEqual(parseSetupCommand(['install', '--no-path']), { action: 'run', mode: 'install', args: ['--no-path'] });
    assert.deepEqual(parseSetupCommand(['uninstall']), { action: 'run', mode: 'uninstall', args: [] });
    assert.deepEqual(parseSetupCommand(['uninstall', '--root', 'D:\\WinUse']), { action: 'run', mode: 'uninstall', args: ['--root', 'D:\\WinUse'] });
    assert.equal(parseSetupCommand(['--help']).action, 'help');
    assert.equal(parseSetupCommand(['help']).action, 'help');
    assert.equal(parseSetupCommand(['--version']).action, 'version');
    assert.throws(() => parseSetupCommand(['uninstal']), /Unknown command/);
    assert.throws(() => parseSetupCommand(['snapshot']), /winuse/);

    const sanitized = cleanNpmEnv({
      PATH: 'C:\\Windows\\System32',
      npm_config_cache: 'C:\\cache',
      npm_config_registry: 'https://registry.npmjs.org/',
      npm_execpath: 'C:\\nodejs\\npm-cli.js',
      npm_command: 'exec',
      NPM_CONFIG_LOCAL_PREFIX: 'C:\\wrong',
      npm_config_global: 'true',
      npm_lifecycle_event: 'npx',
      npm_package_name: 'ia0-winuse'
    });
    assert.deepEqual(sanitized, {
      PATH: 'C:\\Windows\\System32',
      npm_config_cache: 'C:\\cache',
      npm_config_registry: 'https://registry.npmjs.org/',
      npm_execpath: 'C:\\nodejs\\npm-cli.js'
    });
    assert.equal(fs.readFileSync(path.join(foreign, 'important.txt'), 'utf8'), 'keep');
  } finally { removeTemporary(dir); }
});

test('install, locked-file rollback, update, and self-uninstall work without elevation', { timeout: 120000 }, async () => {
  const dir = temporary(), home = path.join(dir, 'app');
  try {
    await install(home);
    assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'install.json'), 'utf8')).product, 'winuse');

    const cmd = path.join(home, 'bin', 'winuse.cmd');
    const doctorOut = await exec(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `""${cmd}" doctor --json"`], { windowsHide: true, windowsVerbatimArguments: true, timeout: 30000 });
    assert.equal(JSON.parse(doctorOut.stdout).uia.available, true);

    const marker = path.join(home, 'install.json'), markerBefore = fs.readFileSync(marker, 'utf8');
    const sentinel = path.join(home, 'node', 'rollback-sentinel'); fs.writeFileSync(sentinel, 'old app');
    const kernel = koffi.load('kernel32.dll');
    const open = kernel.func('void* __stdcall CreateFileW(const char16_t*, uint32, uint32, void*, uint32, uint32, void*)');
    const close = kernel.func('int __stdcall CloseHandle(void*)');
    const handle = open(marker, 0x80000000, 1, null, 3, 0, null);
    assert.ok(handle && koffi.address(handle) !== BigInt.asUintN(64, -1n));
    try { await assert.rejects(install(home)); }
    finally { close(handle); }
    assert.equal(fs.readFileSync(sentinel, 'utf8'), 'old app');
    assert.equal(fs.readFileSync(marker, 'utf8'), markerBefore);

    await install(home);
    assert.equal(fs.existsSync(sentinel), false);

    const wrapper = path.join(home, 'bin', 'uninstall-winuse.cmd');
    await exec(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `""${wrapper}""`], { windowsHide: true, windowsVerbatimArguments: true, timeout: 30000 });
    assert.equal(fs.existsSync(home), false);
  } finally { removeTemporary(dir); }
});

test('packed npx package installs without a lockfile and uninstalls via the first argument', { timeout: 120000 }, async () => {
  const dir = temporary(), packDir = path.join(dir, 'pack'), workDir = path.join(dir, 'work'), home = path.join(dir, 'app');
  const npmCli = [process.env.npm_execpath, path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')]
    .find(file => file && fs.existsSync(file) && /npm-cli\.js$/i.test(file));
  assert.ok(npmCli);
  fs.mkdirSync(packDir); fs.mkdirSync(workDir);
  try {
    const packed = await exec(process.execPath, [npmCli, 'pack', '--pack-destination', packDir], { cwd: project, windowsHide: true, timeout: 60000 });
    const tgzName = packed.stdout.trim().split(/\r?\n/).pop().trim();
    const spec = `file:${path.join(packDir, tgzName)}`;
    const npxEnv = { ...process.env, npm_config_cache: path.join(dir, 'npm-cache') };

    await exec(process.execPath, [npmCli, 'exec', '--yes', '--', spec, ...flags(home)], { cwd: workDir, env: npxEnv, windowsHide: true, timeout: 90000 });
    assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'install.json'), 'utf8')).product, 'winuse');
    assert.equal(fs.existsSync(path.join(home, 'node', 'package-lock.json')), false);
    assert.equal(fs.existsSync(path.join(home, 'node', 'SKILL.md')), true);

    const cmd = path.join(home, 'bin', 'winuse.cmd');
    const ver = await exec(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `""${cmd}" --version"`], { windowsHide: true, windowsVerbatimArguments: true, timeout: 30000 });
    assert.equal(ver.stdout.trim(), JSON.parse(fs.readFileSync(path.join(project, 'package.json'), 'utf8')).version);

    await exec(process.execPath, [npmCli, 'exec', '--yes', '--', spec, 'uninstall', '--root', home, '--no-path'], { cwd: workDir, env: npxEnv, windowsHide: true, timeout: 60000 });
    assert.equal(fs.existsSync(home), false);
  } finally { removeTemporary(dir); }
});
