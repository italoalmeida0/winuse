// Setup deliberately imports only Node builtins: the uninstaller must not load
// the installed Koffi DLL that it is about to remove.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../', import.meta.url));
const ps = value => "'" + value.replace(/'/g, "''") + "'";
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
export const defaultRoot = () => path.join(os.homedir(), '.winuse');

function execute(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { windowsHide: true, stdio: 'inherit', ...options });
    let output = '', stderr = '';
    child.stdout?.on('data', data => { output += data; });
    child.stderr?.on('data', data => { stderr += data; });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve(output) : reject(new Error(`${path.basename(file)} exited with code ${code}${stderr.trim() ? `: ${stderr.trim()}` : ''}`)));
  });
}

export function parseSetupArgs(args) {
  const options = { root: defaultRoot(), path: true };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--root' && args[i + 1]) options.root = path.resolve(args[++i]);
    else if (args[i] === '--no-path') options.path = false;
    else if (args[i] === '--help' || args[i] === '-h') options.help = true;
    else throw new Error(`Unknown or incomplete setup option: ${args[i]}`);
  }
  return options;
}

export function parseSetupCommand(args) {
  if (args.length === 0) return { action: 'run', mode: 'install', args: [] };
  const [first, ...rest] = args;
  if (first === '--help' || first === '-h' || first === 'help') {
    if (first === 'help' && rest.length) throw new Error('help does not accept additional arguments.');
    return { action: 'help' };
  }
  if (first === '--version' || first === '-v') {
    if (rest.length) throw new Error(`${first} does not accept additional arguments.`);
    return { action: 'version' };
  }
  if (first === 'install' || first === 'uninstall') {
    const options = parseSetupArgs(rest);
    return options.help ? { action: 'help', mode: first } : { action: 'run', mode: first, args: rest };
  }
  if (first.startsWith('-')) {
    const options = parseSetupArgs(args);
    return options.help ? { action: 'help', mode: 'install' } : { action: 'run', mode: 'install', args };
  }
  throw new Error(`Unknown command: ${first}. Use npx ia0-winuse [install|uninstall] [options], or run winuse <command> after installing.`);
}

export function cleanNpmEnv(base = process.env) {
  const drop = new Set([
    'npm_command', 'npm_lifecycle_event', 'npm_lifecycle_script',
    'npm_config_local_prefix', 'npm_config_prefix', 'npm_config_global_prefix', 'npm_config_global',
    'npm_config_dry_run', 'npm_config_package_lock', 'npm_config_omit', 'npm_config_include',
    'npm_config_only', 'npm_config_also', 'npm_config_workspaces', 'npm_config_workspace',
    'npm_config_save', 'npm_config_audit', 'npm_config_fund', 'npm_config_ignore_scripts'
  ]);
  return Object.fromEntries(Object.entries(base).filter(([key]) => {
    const lower = key.toLowerCase();
    return !drop.has(lower) && !lower.startsWith('npm_package_');
  }));
}

export function validateRoot(root) {
  root = path.resolve(root);
  if (same(root, path.parse(root).root) || same(root, os.homedir()) || same(root, source)) {
    throw new Error('Refusing to use a system, home, or source directory as the installation root.');
  }
  if (fs.existsSync(root)) {
    if (fs.lstatSync(root).isSymbolicLink() || !same(fs.realpathSync(root), root)) {
      throw new Error('The installation root must be a real directory, not a link.');
    }
    const entries = fs.readdirSync(root);
    const marker = path.join(root, 'install.json');
    if (entries.length && !fs.existsSync(marker)) {
      throw new Error('The target is not an empty directory or a winuse installation.');
    }
    if (fs.existsSync(marker)) {
      const info = JSON.parse(fs.readFileSync(marker, 'utf8'));
      if (info.product !== 'winuse' || info.schema !== 1 || !same(info.root, root)) {
        throw new Error('Invalid winuse installation marker.');
      }
    }
    for (const entry of ['node', 'bin', 'state']) {
      const item = path.join(root, entry);
      if (fs.existsSync(item) && fs.lstatSync(item).isSymbolicLink()) {
        throw new Error(`Refusing linked installation folder: ${entry}`);
      }
    }
  }
  return root;
}

function removeInside(root, target) {
  const relative = path.relative(root, path.resolve(target));
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Refusing deletion outside the installation.');
  }
  fs.rmSync(target, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}

async function powershell(script, capture = false) {
  return execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from("$ProgressPreference='SilentlyContinue'; " + script, 'utf16le').toString('base64')],
    capture ? { stdio: ['ignore', 'pipe', 'inherit'] } : {});
}

export function changePathValue(current, bin, add) {
  const parts = (current ? current.split(';') : []).filter(part => !part || !same(part.trim().replace(/^"(.*)"$/, '$1'), bin));
  if (add) parts.push(bin);
  return parts.join(';');
}

async function userPath(bin, add) {
  const stored = JSON.parse((await powershell(`[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);
    $key=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment'); $value=''; $kind='ExpandString';
    if ($key) { if ($key.GetValueNames() -contains 'Path') { $value=$key.GetValue('Path','',[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames); $kind=$key.GetValueKind('Path').ToString() }; $key.Dispose() };
    @{value=$value;kind=$kind} | ConvertTo-Json -Compress`, true)).trim());
  if (!['String', 'ExpandString'].includes(stored.kind)) {
    throw new Error('The user PATH has an unsupported registry value type.');
  }
  const current = stored.value || '';
  const updated = changePathValue(current, bin, add);
  const present = current.split(';').some(part => part && same(part.trim().replace(/^"(.*)"$/, '$1'), bin));
  if (updated === current) return present;
  await powershell(`$ErrorActionPreference='Stop'; $key=[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment');
    try { $kind=[Enum]::Parse([Microsoft.Win32.RegistryValueKind],${ps(stored.kind)}); $key.SetValue('Path',${ps(updated)},$kind) } finally { $key.Dispose() };
    Add-Type -Namespace WinUse -Name EnvironmentBroadcast -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll",CharSet=System.Runtime.InteropServices.CharSet.Unicode)] public static extern System.IntPtr SendMessageTimeout(System.IntPtr h,uint m,System.UIntPtr w,string l,uint f,uint t,out System.UIntPtr r);';
    $result=[UIntPtr]::Zero; [WinUse.EnvironmentBroadcast]::SendMessageTimeout([IntPtr]0xffff,0x1a,[UIntPtr]::Zero,'Environment',2,3000,[ref]$result) | Out-Null`);
  return present;
}

function npmCli() {
  const candidates = [process.env.npm_execpath, path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')];
  const found = candidates.find(file => file && fs.existsSync(file) && /npm-cli\.js$/i.test(file));
  if (!found) throw new Error('npm was not found next to Node.js. Install Node.js including npm.');
  return found;
}

export async function performSetup(mode, options) {
  if (process.platform !== 'win32' || !['x64', 'arm64'].includes(process.arch)) throw new Error('winuse requires Windows x64 or ARM64.');
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node.js 22 or newer is required.');
  const root = validateRoot(options.root);
  if (mode === 'uninstall' && !fs.existsSync(root)) { console.log('winuse is not installed.'); return; }
  fs.mkdirSync(path.join(root, 'state'), { recursive: true });
  if (!fs.existsSync(path.join(root, 'install.json')) && !fs.existsSync(path.join(root, 'bin', 'winuse.cmd'))) {
    if (mode !== 'install') throw new Error('This directory is not an installed copy of winuse.');
    fs.writeFileSync(path.join(root, 'install.json'), JSON.stringify({ schema: 1, product: 'winuse', root, path: false, status: 'incomplete' }));
  }
  const token = crypto.randomBytes(16).toString('hex');
  const bin = path.join(root, 'bin');
  const app = path.join(root, 'node');
  const stage = path.join(root, `.stage-${token}`);
  const backup = path.join(root, `.previous-${token}`);
  let swapped = false, pathAdded = false, pathRemoved = false;
  const originals = new Map(['package.json', 'install.json', 'uninstall.js', 'bin/winuse.cmd', 'bin/uninstall-winuse.cmd'].map(name => {
    const file = path.join(root, name);
    return [file, fs.existsSync(file) ? fs.readFileSync(file) : null];
  }));
  try {
    if (mode === 'install') {
      const pkg = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'));
      console.log(`Preparing winuse ${pkg.version} for ${root}...`);
      fs.mkdirSync(stage);
      for (const name of ['src', 'bin', 'scripts', 'AGENTS.md', 'CHANGELOG.md', 'SKILL.md', 'package.json', 'LICENSE', 'README.md']) {
        fs.cpSync(path.join(source, name), path.join(stage, name), { recursive: true, filter: () => true });
      }
      const lockfiles = ['package-lock.json', 'npm-shrinkwrap.json'];
      for (const name of lockfiles) {
        const file = path.join(source, name);
        if (fs.existsSync(file)) fs.cpSync(file, path.join(stage, name), { recursive: true, filter: () => true });
      }
      const hasLockfile = lockfiles.some(name => fs.existsSync(path.join(stage, name)));
      const npmArgs = hasLockfile
        ? ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund']
        : ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock', '--prefer-offline'];
      await execute(process.execPath, [npmCli(), ...npmArgs], { cwd: stage, env: cleanNpmEnv() });
      await execute(process.execPath, [path.join(stage, 'scripts', 'probe.js')], { cwd: stage });
      if (fs.existsSync(app)) fs.renameSync(app, backup);
      try { fs.renameSync(stage, app); swapped = true; }
      catch (error) { if (fs.existsSync(backup)) fs.renameSync(backup, app); throw error; }
      fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(path.join(bin, 'winuse.cmd'), `@echo off\r\n"${process.execPath}" "%~dp0..\\node\\bin\\winuse.js" --home "%~dp0.." %*\r\n`, 'utf8');
      fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}\n');
      fs.writeFileSync(path.join(root, 'uninstall.js'), `import {runSetup} from './node/src/setup.js'; await runSetup('uninstall',['--root',${JSON.stringify(root)},...process.argv.slice(2)]);\n`);
      fs.writeFileSync(path.join(bin, 'uninstall-winuse.cmd'), `@echo off\r\n(goto) 2>nul & "${process.execPath}" "%~dp0..\\uninstall.js" %*\r\n`, 'utf8');
      if (options.path) pathAdded = !(await userPath(bin, true));
      else {
        const previous = originals.get(path.join(root, 'install.json'));
        if (previous && JSON.parse(previous).path) { await userPath(bin, false); pathRemoved = true; }
      }
      fs.writeFileSync(path.join(root, 'install.json'), JSON.stringify({ schema: 1, product: 'winuse', version: pkg.version, root, path: options.path, node: process.execPath }, null, 2));
      if (fs.existsSync(backup)) {
        try { removeInside(root, backup); }
        catch (error) { console.warn(`The previous version could not be removed: ${error.message}`); }
      }
      console.log(`winuse ${pkg.version} installed in ${root} (standard user, no UAC).`);
      if (pathAdded) console.log('Added winuse to your user PATH. Open a new terminal to use the winuse command.');
    } else if (mode === 'uninstall') {
      const markerFile = path.join(root, 'install.json');
      const marker = fs.existsSync(markerFile) ? JSON.parse(fs.readFileSync(markerFile, 'utf8')) : { path: true };
      if (options.path && marker.path) { await userPath(bin, false); pathRemoved = true; }
      validateRoot(root);
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 100 });
      console.log('winuse uninstalled.');
    } else throw new Error('Unknown setup operation.');
  } catch (error) {
    if (swapped) {
      removeInside(root, app);
      if (fs.existsSync(backup)) fs.renameSync(backup, app);
      for (const [file, previous] of originals) {
        if (previous === null) fs.rmSync(file, { force: true });
        else if (!fs.existsSync(file) || !fs.readFileSync(file).equals(previous)) fs.writeFileSync(file, previous);
      }
    }
    if (pathAdded) await userPath(bin, false);
    if (pathRemoved && fs.existsSync(root)) await userPath(bin, true);
    throw error;
  } finally {
    if (fs.existsSync(stage)) removeInside(root, stage);
  }
}

export async function runSetup(mode, args) {
  const options = parseSetupArgs(args);
  if (options.help) {
    console.log(`node scripts/${mode}.js [--root <directory>] [--no-path]\nDefault: ${defaultRoot()}, per-user installation without UAC.`);
    return;
  }
  const root = validateRoot(options.root);
  const key = crypto.createHash('sha256').update(root.toLowerCase()).digest('hex');
  const entry = fileURLToPath(new URL('./setup-entry.js', import.meta.url));
  const command = [entry, mode, '--root', root, ...(options.path ? [] : ['--no-path'])].map(ps).join(' ');
  await powershell(`$ErrorActionPreference='Stop'; $locked=$false; $exitCode=1; $mutex=[Threading.Mutex]::new($false,${ps(`Global\\winuse-setup-${key}`)});
    try { try { $locked=$mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked=$true }; if (!$locked) { throw 'Another winuse setup is already running' }; & ${ps(process.execPath)} ${command}; $exitCode=$LASTEXITCODE }
    catch { [Console]::Error.WriteLine($_.Exception.Message) } finally { if ($locked) { $mutex.ReleaseMutex() }; $mutex.Dispose() }; exit $exitCode`);
}
