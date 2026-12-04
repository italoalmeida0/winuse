#!/usr/bin/env node
import fs from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { resolveHome } from '../src/paths.js';
import { parseCliArgs } from '../src/cli-args.js';
import { isRef, saveSnapshotState, loadSnapshotState, getSavedRef, mapScreenshotPoint, parseCoordinateNumber, parseRegion } from '../src/refs.js';

const help = `winuse — Native Windows computer-use CLI for AI agents (Win32 + UI Automation)

Inspection & Vision:
  winuse doctor [--json]
  winuse monitors [--json]
  winuse windows [--all] [--json]
  winuse window active [--json]
  winuse window focus|minimize|maximize|restore|close <target> [--json]
  winuse window move <target> <x> <y> [--json]
  winuse window resize <target> <width> <height> [--json]
  winuse launch <command> [args...] [--wait <ms>] [--json]
  winuse snapshot [--window <t>|--desktop] [--interactive] [--all] [--offscreen] [--depth <n>] [--limit <n>] [--timeout <ms>] [--json]
  winuse refs [--json]
  winuse find [--name <text>] [--type <ControlType>] [--id <automationId>] [--exact] [--window <t>|--desktop] [--limit <n>] [--json]
  winuse at <x> <y> [--from-screenshot] [--json]
  winuse focused [--json]
  winuse screenshot [--out <file>] [--window <t>|--monitor <n>|--region <x,y,w,h>] [--scale <f>|--max-width <px>] [--annotate] [--all] [--json]

Actions:
  winuse click <@ref | x y> [--right|--middle] [--double] [--from-screenshot] [--uia] [--json]
  winuse move <@ref | x y> [--from-screenshot] [--json]
  winuse drag <@ref1 | x1 y1> <@ref2 | x2 y2> [--right|--middle] [--steps <n>] [--from-screenshot] [--json]
  winuse scroll <up|down|left|right> [amount] [--at <@ref | x,y>] [--from-screenshot] [--json]
  winuse type [<@ref>] <text> [--clear] [--enter] [--paste] [--delay <ms>] [--stdin] [--json]
  winuse key <combo...> [--repeat <n>] [--delay <ms>] [--json]
  winuse invoke <@ref> [--json]
  winuse set-value <@ref> <text> [--stdin] [--json]
  winuse toggle <@ref> [--json]
  winuse select <@ref> [--json]
  winuse expand <@ref> [--json]
  winuse collapse <@ref> [--json]
  winuse focus <@ref> [--json]
  winuse scroll-into-view <@ref> [--json]
  winuse wait [--window <t>] [--name <text>] [--type <ControlType>] [--id <id>] [--gone] [--timeout <ms>] [--json]

Clipboard & Utilities:
  winuse cursor [--json]
  winuse clipboard get [--json]
  winuse clipboard set [<text>] [--stdin] [--json]
  winuse sleep <ms>
  winuse skill
  winuse uninstall

Global options:
  --home <directory>   Override state/installation directory
  --json               Output structured JSON
  --version, -v        Show the version
  --help, -h           Show this help message

Runs under a standard Windows user token without administrator/UAC elevation.
Run "winuse <command> --help" for command-specific options and defaults.`;

const COMMAND_HELP = {
  snapshot: `winuse snapshot — Walk the Windows UI Automation tree and save @eN element refs

Usage:
  winuse snapshot [options]

Options:
  --window <target>   Inspect a specific window (hwnd, pid:<n>, title, or process; default: active)
  --desktop           Walk from the desktop root element
  --interactive       Keep only interactive/focusable controls (smallest token output)
  --all               Include all controls, including structural containers and zero-size nodes
  --offscreen         Include offscreen elements (excluded by default)
  --depth <n>         Maximum tree depth (default: 12, range: 1..40)
  --limit <n>         Maximum elements returned (default: 250, range: 1..5000)
  --timeout <ms>      Walk time budget in milliseconds (default: 5000)
  --json              Output structured JSON`,
  refs: `winuse refs — Show @eN element refs saved by the last snapshot, find, or annotated screenshot

Usage:
  winuse refs [--json]`,
  find: `winuse find — Search UI Automation elements and save matches as @e1..@eN

Usage:
  winuse find (--name <text> | --type <ControlType> | --id <automationId>) [options]

Options:
  --name <text>       Match element name (case-insensitive substring unless --exact)
  --type <type>       Match UIA ControlType (e.g. Button, Edit, Document, Hyperlink, MenuItem)
  --id <automationId> Match UIA AutomationId
  --exact             Require exact match on --name and --id
  --window <target>   Target window (default: active)
  --desktop           Search from desktop root
  --offscreen         Include offscreen elements
  --depth <n>         Maximum tree depth (default: 15)
  --limit <n>         Maximum matches returned (default: 50)
  --timeout <ms>      Search time budget in milliseconds (default: 5000)
  --json              Output structured JSON`,
  screenshot: `winuse screenshot — Capture a DPI-aware PNG screenshot with optional scaling and @eN overlays

Usage:
  winuse screenshot [options]

Options:
  --out, -o <file>    Output PNG path (default: <home>/state/screenshot-<timestamp>.png)
  --window <target>   Capture a specific window (default: virtual desktop)
  --monitor <n>       Capture a specific monitor (1..N or "primary")
  --region <x,y,w,h>  Capture a screen rectangle in physical pixels
  --max-width <px>    Downscale proportionally if wider than <px> (min: 64)
  --scale <factor>    Scale factor between 0.05 and 4
  --annotate          Overlay @e1..@eN bounding boxes and save refs (run "winuse refs" to list)
  --all               With --annotate, include non-interactive labels as well
  --json              Output structured JSON (includes origin/scale for --from-screenshot)`,
  windows: `winuse windows — List top-level windows (includes the active foreground window/flyout)

Usage:
  winuse windows [--all] [--json]

Options:
  --all               Include hidden, cloaked, owned, and tool windows
  --json              Output structured JSON`,
  click: `winuse click — Click a saved @ref or screen coordinates

Usage:
  winuse click <@ref | x y> [options]

Options:
  --right             Right-click
  --middle            Middle-click
  --double            Double-click
  --from-screenshot   Map (x, y) from the last screenshot's scaled coordinates
  --uia               Trigger UIA Invoke/Toggle/Select instead of moving the mouse (requires @ref)
  --json              Output structured JSON`,
  type: `winuse type — Type Unicode text into the focused control or a saved @ref

Usage:
  winuse type [<@ref>] <text> [options]

Options:
  --clear             Select all (Ctrl+A) and delete before typing
  --enter             Press Enter after typing
  --paste             Paste via clipboard (Ctrl+V) and restore previous clipboard contents
  --delay <ms>        Delay between characters in milliseconds (default: 25)
  --stdin             Read text from standard input
  --json              Output structured JSON`,
  key: `winuse key — Press one or more keyboard keys or hotkey combinations

Usage:
  winuse key <combo...> [--repeat <n>] [--delay <ms>] [--json]

Examples:
  winuse key ctrl+s
  winuse key ctrl+l
  winuse key alt+tab
  winuse key win+a`,
  wait: `winuse wait — Wait until a window or UI element appears (or disappears with --gone)

Usage:
  winuse wait (--window <t> | --name <text> | --type <ControlType> | --id <id>) [options]

Options:
  --gone              Wait until the target disappears
  --timeout <ms>      Maximum wait duration in milliseconds (default: 10000)
  --json              Output structured JSON`
};

function readNumberFlag(flags, key, fallback, { integer = false, min = null, max = null } = {}) {
  if (flags[key] === undefined) return fallback;
  const val = Number(flags[key]);
  if (!Number.isFinite(val) || (integer && !Number.isInteger(val))) {
    throw new Error(`Invalid value for ${key}: ${flags[key]}`);
  }
  if (min !== null && val < min) throw new Error(`${key} must be >= ${min}.`);
  if (max !== null && val > max) throw new Error(`${key} must be <= ${max}.`);
  return val;
}

async function readStdinText() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function printOutput(data, textFn, asJson) {
  if (asJson) console.log(JSON.stringify(data, null, 2));
  else console.log(textFn(data));
}

async function resolvePointArgs(home, args, startIndex, { fromScreenshot = false } = {}) {
  if (startIndex >= args.length) throw new Error('Missing target (@ref or x y coordinates).');
  const first = args[startIndex];
  if (isRef(first)) {
    const saved = getSavedRef(home, first);
    const { resolveLiveElementPoint } = await import('../src/uia.js');
    const pt = resolveLiveElementPoint(saved);
    return { x: pt.x, y: pt.y, ref: saved.element.ref, live: pt.live, consumed: 1, saved };
  }
  if (startIndex + 1 >= args.length) {
    throw new Error(`Missing y coordinate after "${first}". Provide either @ref or x y.`);
  }
  const rawX = parseCoordinateNumber(first, 'x');
  const rawY = parseCoordinateNumber(args[startIndex + 1], 'y');
  if (fromScreenshot) {
    const mapped = mapScreenshotPoint(home, rawX, rawY);
    return { x: mapped.x, y: mapped.y, mappedFrom: mapped.source, consumed: 2 };
  }
  return { x: rawX, y: rawY, consumed: 2 };
}

async function main() {
  const { flags, positional } = parseCliArgs(process.argv.slice(2));
  const [command, ...rest] = positional;
  if (flags['--help'] || flags['-h'] || command === 'help') {
    const topic = command === 'help' ? rest[0] : command;
    console.log((topic && COMMAND_HELP[topic]) || help);
    return;
  }
  if (flags['--version'] || flags['-v']) {
    console.log(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
    return;
  }
  const home = resolveHome(flags['--home']);
  const asJson = Boolean(flags['--json']);

  if (!command) {
    console.log(help);
    return;
  }

  if (command === 'skill') {
    if (rest.length) throw new Error('skill does not accept additional arguments.');
    console.log(fs.readFileSync(new URL('../SKILL.md', import.meta.url), 'utf8').trimEnd());
    return;
  }

  if (command === 'uninstall') {
    if (rest.length) throw new Error('uninstall does not accept additional arguments.');
    const { runSetup } = await import('../src/setup.js');
    await runSetup('uninstall', ['--root', home]);
    return;
  }

  if (command === 'sleep') {
    if (rest.length !== 1) throw new Error('Use: winuse sleep <milliseconds>');
    const ms = Number(rest[0]);
    if (!Number.isFinite(ms) || ms < 0 || ms > 300000) throw new Error('Sleep duration must be between 0 and 300000 ms.');
    await delay(ms);
    if (asJson) console.log(JSON.stringify({ sleptMs: ms }));
    return;
  }

  if (command === 'doctor') {
    if (rest.length) throw new Error('doctor does not accept additional arguments.');
    const koffi = (await import('koffi')).default;
    const { isWindowsElevated, isInputDesktopAccessible } = await import('../src/win32.js');
    const { listMonitors, getVirtualDesktopBounds } = await import('../src/monitors.js');
    const { getActiveWindow, stripHandle } = await import('../src/windows.js');
    const { probeUia } = await import('../src/uia.js');
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    const elevated = isWindowsElevated();
    const desktopAccessible = isInputDesktopAccessible();
    const monitors = listMonitors();
    const virtualDesktop = getVirtualDesktopBounds();
    const activeWindow = stripHandle(getActiveWindow());
    let uia;
    try { uia = probeUia(); }
    catch (error) { uia = { available: false, error: error.message }; }
    const warnings = [];
    if (elevated) warnings.push('Running elevated (administrator). Standard-user execution is recommended.');
    if (!desktopAccessible) warnings.push('Input desktop is not accessible (session locked or on secure UAC screen).');
    if (!elevated && activeWindow?.elevated) {
      warnings.push(`Active window "${activeWindow.title}" runs elevated; Windows UIPI blocks synthetic input from a standard user.`);
    }
    const report = {
      version: pkg.version,
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      koffi: koffi.version,
      home,
      elevated,
      inputDesktopAccessible: desktopAccessible,
      uia,
      virtualDesktop,
      monitors,
      activeWindow,
      warnings
    };
    printOutput(report, r => [
      `winuse ${r.version} (${r.platform}/${r.arch}, Node ${r.node}, koffi ${r.koffi})`,
      `Privilege: ${r.elevated ? 'elevated (administrator)' : 'standard user'} · Input desktop: ${r.inputDesktopAccessible ? 'accessible' : 'unavailable'}`,
      `UI Automation: ${r.uia.available ? `ready (${r.uia.rootName || r.uia.rootControlType})` : `error: ${r.uia.error}`}`,
      `Virtual desktop: ${r.virtualDesktop.width}x${r.virtualDesktop.height} at (${r.virtualDesktop.x},${r.virtualDesktop.y}) · Monitors: ${r.monitors.length}`,
      `Active window: ${r.activeWindow ? `${r.activeWindow.title || '(untitled)'} (${r.activeWindow.hwnd}, pid=${r.activeWindow.pid}${r.activeWindow.elevated ? ', ELEVATED' : ''})` : 'none'}`,
      ...r.warnings.map(w => `Warning: ${w}`)
    ].join('\n'), asJson);
    return;
  }

  if (command === 'monitors') {
    if (rest.length) throw new Error('monitors does not accept additional arguments.');
    const { listMonitors, getVirtualDesktopBounds } = await import('../src/monitors.js');
    const data = { virtualDesktop: getVirtualDesktopBounds(), monitors: listMonitors() };
    printOutput(data, d => [
      `Virtual desktop: ${d.virtualDesktop.width}x${d.virtualDesktop.height} origin=(${d.virtualDesktop.x},${d.virtualDesktop.y})`,
      ...d.monitors.map(m => `  #${m.index}${m.primary ? ' [primary]' : ''} ${m.device} ${m.bounds.width}x${m.bounds.height} at (${m.bounds.x},${m.bounds.y}) scale=${m.dpi.scale}x`)
    ].join('\n'), asJson);
    return;
  }

  if (command === 'windows') {
    if (rest.length) throw new Error('windows does not accept additional arguments.');
    const { listWindows, stripHandle } = await import('../src/windows.js');
    const list = listWindows({ all: Boolean(flags['--all']) }).map(stripHandle);
    printOutput({ count: list.length, windows: list }, d => d.windows.length
      ? d.windows.map(w => `${w.active ? '*' : ' '} ${w.hwnd} [pid=${w.pid}${w.process ? ' ' + w.process : ''}] ${JSON.stringify(w.title)} (${w.bounds.x},${w.bounds.y} ${w.bounds.width}x${w.bounds.height})${w.minimized ? ' minimized' : ''}${w.maximized ? ' maximized' : ''}${w.elevated ? ' elevated' : ''}`).join('\n')
      : 'No matching windows found.', asJson);
    return;
  }

  if (command === 'window') {
    const [sub, ...subRest] = rest;
    const { getActiveWindow, focusWindow, setWindowState, moveWindow, resizeWindow, stripHandle } = await import('../src/windows.js');
    if (!sub || sub === 'active') {
      if (subRest.length) throw new Error('window active does not accept additional arguments.');
      const win = stripHandle(getActiveWindow());
      printOutput(win, w => w ? `${w.hwnd} [pid=${w.pid} ${w.process || ''}] ${JSON.stringify(w.title)} (${w.bounds.x},${w.bounds.y} ${w.bounds.width}x${w.bounds.height})` : 'No active window.', asJson);
      return;
    }
    if (['focus', 'minimize', 'maximize', 'restore', 'close'].includes(sub)) {
      if (subRest.length !== 1) throw new Error(`Use: winuse window ${sub} <target>`);
      const win = stripHandle(sub === 'focus' ? focusWindow(subRest[0]) : setWindowState(subRest[0], sub));
      printOutput({ action: sub, window: win }, d => `${d.action}: ${d.window.hwnd} ${JSON.stringify(d.window.title)}`, asJson);
      return;
    }
    if (sub === 'move') {
      if (subRest.length !== 3) throw new Error('Use: winuse window move <target> <x> <y>');
      const win = stripHandle(moveWindow(subRest[0], parseCoordinateNumber(subRest[1], 'x'), parseCoordinateNumber(subRest[2], 'y')));
      printOutput({ action: 'move', window: win }, d => `moved ${d.window.hwnd} to (${d.window.bounds.x},${d.window.bounds.y})`, asJson);
      return;
    }
    if (sub === 'resize') {
      if (subRest.length !== 3) throw new Error('Use: winuse window resize <target> <width> <height>');
      const win = stripHandle(resizeWindow(subRest[0], parseCoordinateNumber(subRest[1], 'width'), parseCoordinateNumber(subRest[2], 'height')));
      printOutput({ action: 'resize', window: win }, d => `resized ${d.window.hwnd} to ${d.window.bounds.width}x${d.window.bounds.height}`, asJson);
      return;
    }
    throw new Error(`Unknown window subcommand: ${sub}. Use active|focus|minimize|maximize|restore|move|resize|close.`);
  }

  if (command === 'launch') {
    if (!rest.length) throw new Error('Use: winuse launch <command> [args...] [--wait <ms>]');
    const { launchApp } = await import('../src/windows.js');
    const waitMs = readNumberFlag(flags, '--wait', 3000, { integer: true, min: 0, max: 60000 });
    const result = await launchApp(rest[0], rest.slice(1), { waitMs });
    printOutput(result, r => `Launched ${r.command} (pid=${r.pid ?? '?'})${r.window ? ` -> ${r.window.hwnd} ${JSON.stringify(r.window.title)}` : ''}`, asJson);
    return;
  }

  if (command === 'snapshot') {
    if (rest.length) throw new Error('snapshot does not accept positional arguments. Use --window <target> or --desktop.');
    const { takeSnapshotReady, formatSnapshotText } = await import('../src/uia.js');
    const snap = await takeSnapshotReady({
      window: flags['--window'] || null,
      desktop: Boolean(flags['--desktop']),
      interactive: Boolean(flags['--interactive']),
      all: Boolean(flags['--all']),
      offscreen: Boolean(flags['--offscreen']),
      maxDepth: readNumberFlag(flags, '--depth', 12, { integer: true, min: 1, max: 40 }),
      maxNodes: readNumberFlag(flags, '--limit', 250, { integer: true, min: 1, max: 5000 }),
      timeoutMs: readNumberFlag(flags, '--timeout', 5000, { integer: true, min: 100, max: 60000 })
    });
    saveSnapshotState(home, snap);
    printOutput(snap, formatSnapshotText, asJson);
    return;
  }

  if (command === 'refs') {
    if (rest.length) throw new Error('refs does not accept positional arguments.');
    const state = loadSnapshotState(home);
    if (!state || !Array.isArray(state.elements)) {
      throw new Error('No saved snapshot found. Run "winuse snapshot" or "winuse screenshot --annotate" first.');
    }
    const { formatSnapshotText } = await import('../src/uia.js');
    printOutput(state, formatSnapshotText, asJson);
    return;
  }

  if (command === 'find') {
    if (rest.length) throw new Error('find uses options: --name, --type, --id, --window.');
    if (!flags['--name'] && !flags['--type'] && !flags['--id']) {
      throw new Error('find requires at least one of --name, --type, or --id.');
    }
    const { findElements, formatSnapshotText } = await import('../src/uia.js');
    const findOpts = {
      window: flags['--window'] || null,
      desktop: Boolean(flags['--desktop']),
      name: flags['--name'] || null,
      type: flags['--type'] || null,
      automationId: flags['--id'] || null,
      exact: Boolean(flags['--exact']),
      offscreen: Boolean(flags['--offscreen']),
      maxDepth: readNumberFlag(flags, '--depth', 15, { integer: true, min: 1, max: 40 }),
      limit: readNumberFlag(flags, '--limit', 50, { integer: true, min: 1, max: 1000 }),
      timeoutMs: readNumberFlag(flags, '--timeout', 5000, { integer: true, min: 100, max: 60000 })
    };
    let res = findElements(findOpts);
    if (!findOpts.desktop && res.elements.length === 0 && res.window?.className === 'Chrome_WidgetWin_1') {
      await delay(200);
      res = findElements(findOpts);
    }
    saveSnapshotState(home, res);
    printOutput(res, formatSnapshotText, asJson);
    return;
  }

  if (command === 'at') {
    if (rest.length !== 2) throw new Error('Use: winuse at <x> <y> [--from-screenshot]');
    let x = parseCoordinateNumber(rest[0], 'x');
    let y = parseCoordinateNumber(rest[1], 'y');
    if (flags['--from-screenshot']) ({ x, y } = mapScreenshotPoint(home, x, y));
    const { elementAtPoint } = await import('../src/uia.js');
    const el = elementAtPoint(x, y);
    printOutput({ point: { x, y }, element: el }, d => `[${d.element.controlType}] ${JSON.stringify(d.element.name)} id=${JSON.stringify(d.element.automationId)} (${d.element.rect.x},${d.element.rect.y} ${d.element.rect.width}x${d.element.rect.height})`, asJson);
    return;
  }

  if (command === 'focused') {
    if (rest.length) throw new Error('focused does not accept positional arguments.');
    const { getFocusedElement } = await import('../src/uia.js');
    const el = getFocusedElement();
    printOutput(el, e => e ? `[${e.controlType}] ${JSON.stringify(e.name)} id=${JSON.stringify(e.automationId)} (${e.rect.x},${e.rect.y} ${e.rect.width}x${e.rect.height})` : 'No focused element.', asJson);
    return;
  }

  if (command === 'screenshot') {
    if (rest.length) throw new Error('screenshot uses options: --out, --window, --monitor, --region, --scale, --max-width, --annotate.');
    const { captureScreenshot } = await import('../src/screen.js');
    const result = await captureScreenshot({
      home,
      out: flags['--out'] || null,
      window: flags['--window'] || null,
      monitor: flags['--monitor'] ?? null,
      region: flags['--region'] ? parseRegion(flags['--region']) : null,
      scale: readNumberFlag(flags, '--scale', null, { min: 0.05, max: 4 }),
      maxWidth: readNumberFlag(flags, '--max-width', null, { integer: true, min: 64, max: 16384 }),
      annotate: Boolean(flags['--annotate']),
      interactive: !flags['--all']
    });
    printOutput(result, r => [
      `Saved screenshot: ${r.path}`,
      `Image: ${r.imageSize.width}x${r.imageSize.height} (captured ${r.captureSize.width}x${r.captureSize.height} at origin ${r.origin.x},${r.origin.y}, ${r.bytes} bytes)`,
      ...(r.annotated ? [`Annotated: ${r.annotatedCount} element${r.annotatedCount === 1 ? '' : 's'} saved as @e1..@e${r.elements?.length || r.annotatedCount}. Run "winuse refs" to list them.`] : [])
    ].join('\n'), asJson);
    return;
  }

  if (command === 'cursor') {
    if (rest.length) throw new Error('cursor does not accept positional arguments.');
    const { getCursorPosition } = await import('../src/input.js');
    const pos = getCursorPosition();
    printOutput(pos, p => `${p.x}, ${p.y}`, asJson);
    return;
  }

  if (command === 'click') {
    const button = flags['--right'] ? 'right' : flags['--middle'] ? 'middle' : 'left';
    const double = Boolean(flags['--double']);
    if (flags['--uia']) {
      if (rest.length !== 1 || !isRef(rest[0])) throw new Error('--uia requires a single @ref target.');
      const { invokeElement } = await import('../src/uia.js');
      const res = invokeElement(getSavedRef(home, rest[0]));
      printOutput({ action: 'invoke', ref: rest[0], ...res }, d => `Invoked ${d.ref} via ${d.pattern}.`, asJson);
      return;
    }
    const pt = await resolvePointArgs(home, rest, 0, { fromScreenshot: Boolean(flags['--from-screenshot']) });
    if (pt.consumed !== rest.length) throw new Error('Unexpected extra arguments for click.');
    const { clickMouse } = await import('../src/input.js');
    const res = await clickMouse(pt.x, pt.y, { button, double });
    printOutput({ ...res, ...(pt.ref ? { ref: pt.ref, live: pt.live } : {}) }, d => `Clicked (${d.x}, ${d.y}) [${d.double ? 'double ' : ''}${d.button}]${d.ref ? ` on ${d.ref}` : ''}.`, asJson);
    return;
  }

  if (command === 'move') {
    const pt = await resolvePointArgs(home, rest, 0, { fromScreenshot: Boolean(flags['--from-screenshot']) });
    if (pt.consumed !== rest.length) throw new Error('Unexpected extra arguments for move.');
    const { moveMouse } = await import('../src/input.js');
    const res = moveMouse(pt.x, pt.y);
    printOutput({ ...res, ...(pt.ref ? { ref: pt.ref } : {}) }, d => `Moved cursor to (${d.x}, ${d.y}).`, asJson);
    return;
  }

  if (command === 'drag') {
    const from = await resolvePointArgs(home, rest, 0, { fromScreenshot: Boolean(flags['--from-screenshot']) });
    const to = await resolvePointArgs(home, rest, from.consumed, { fromScreenshot: Boolean(flags['--from-screenshot']) });
    if (from.consumed + to.consumed !== rest.length) throw new Error('Use: winuse drag <@ref1 | x1 y1> <@ref2 | x2 y2>');
    const button = flags['--right'] ? 'right' : flags['--middle'] ? 'middle' : 'left';
    const steps = readNumberFlag(flags, '--steps', 12, { integer: true, min: 1, max: 200 });
    const { dragMouse } = await import('../src/input.js');
    const res = await dragMouse(from.x, from.y, to.x, to.y, { button, steps });
    printOutput(res, d => `Dragged from (${d.from.x}, ${d.from.y}) to (${d.to.x}, ${d.to.y}).`, asJson);
    return;
  }

  if (command === 'scroll') {
    if (rest.length < 1 || rest.length > 2) throw new Error('Use: winuse scroll <up|down|left|right> [amount] [--at <@ref | x,y>]');
    const direction = rest[0];
    const amount = rest[1] !== undefined ? Number(rest[1]) : 3;
    let point = null;
    if (flags['--at']) {
      const raw = flags['--at'];
      if (isRef(raw)) {
        const pt = await resolvePointArgs(home, [raw], 0);
        point = { x: pt.x, y: pt.y };
      } else {
        const parts = raw.split(',').map(s => s.trim());
        if (parts.length !== 2) throw new Error('Use --at @ref or --at x,y.');
        const pt = await resolvePointArgs(home, parts, 0, { fromScreenshot: Boolean(flags['--from-screenshot']) });
        point = { x: pt.x, y: pt.y };
      }
    }
    const { scrollMouse } = await import('../src/input.js');
    const res = scrollMouse(direction, amount, point);
    printOutput(res, d => `Scrolled ${d.direction} ${d.amount} at (${d.at.x}, ${d.at.y}).`, asJson);
    return;
  }

  if (command === 'type') {
    let refToken = null;
    let textParts = rest;
    if (rest.length >= 1 && isRef(rest[0])) {
      refToken = rest[0];
      textParts = rest.slice(1);
    }
    const text = flags['--stdin'] ? await readStdinText() : textParts.join(' ');
    if (!flags['--stdin'] && !textParts.length) throw new Error('Use: winuse type [<@ref>] <text> [--clear] [--enter] [--stdin]');
    if (refToken) {
      const saved = getSavedRef(home, refToken);
      const { focusElement, resolveLiveElementPoint } = await import('../src/uia.js');
      try { focusElement(saved); }
      catch {
        const pt = resolveLiveElementPoint(saved);
        const { clickMouse } = await import('../src/input.js');
        await clickMouse(pt.x, pt.y);
      }
      await delay(30);
    }
    const { typeText, pressKeyCombos } = await import('../src/input.js');
    if (flags['--clear']) {
      await pressKeyCombos(['ctrl+a', 'backspace'], { delayMs: 25 });
      await delay(40);
    }
    let res;
    if (flags['--paste']) {
      const { getClipboardText, setClipboardText } = await import('../src/clipboard.js');
      let previous = null;
      try { previous = getClipboardText(); } catch { /* ignore non-text clipboard */ }
      setClipboardText(text);
      try {
        await pressKeyCombos(['ctrl+v'], { delayMs: 30 });
        await delay(60);
        if (flags['--enter']) await pressKeyCombos(['enter'], { delayMs: 20 });
      } finally {
        if (previous !== null) {
          try { setClipboardText(previous); } catch { /* ignore */ }
        }
      }
      res = { length: text.length, enter: Boolean(flags['--enter']), pasted: true };
    } else {
      const delayMs = readNumberFlag(flags, '--delay', 25, { integer: true, min: 0, max: 1000 });
      res = await typeText(text, { delayMs, enter: Boolean(flags['--enter']) });
    }
    printOutput({ ...res, ...(refToken ? { ref: refToken } : {}) }, d => `${d.pasted ? 'Pasted' : 'Typed'} ${d.length} character(s)${d.ref ? ` into ${d.ref}` : ''}${d.enter ? ' + Enter' : ''}.`, asJson);
    return;
  }

  if (command === 'key') {
    if (!rest.length) throw new Error('Use: winuse key <combo...> (e.g. ctrl+s, alt+tab, enter)');
    const repeat = readNumberFlag(flags, '--repeat', 1, { integer: true, min: 1, max: 100 });
    const delayMs = readNumberFlag(flags, '--delay', 25, { integer: true, min: 0, max: 5000 });
    const { pressKeyCombos } = await import('../src/input.js');
    const res = await pressKeyCombos(rest, { repeat, delayMs });
    printOutput(res, d => `Pressed ${d.keys.join(' ')}${d.repeat > 1 ? ` x${d.repeat}` : ''}.`, asJson);
    return;
  }

  if (command === 'invoke' || command === 'toggle' || command === 'select' || command === 'expand' || command === 'collapse' || command === 'focus' || command === 'scroll-into-view') {
    if (rest.length !== 1 || !isRef(rest[0])) throw new Error(`Use: winuse ${command} <@ref>`);
    const saved = getSavedRef(home, rest[0]);
    const uia = await import('../src/uia.js');
    let res;
    if (command === 'invoke') res = uia.invokeElement(saved);
    else if (command === 'toggle') res = uia.toggleElement(saved);
    else if (command === 'select') res = uia.selectElement(saved);
    else if (command === 'expand' || command === 'collapse') res = uia.expandCollapseElement(saved, command);
    else if (command === 'focus') res = { element: uia.focusElement(saved) };
    else res = uia.scrollElementIntoView(saved);
    printOutput({ action: command, ref: saved.element.ref, ...res }, d => `${d.action} ${d.ref} [${d.element.controlType}] ${JSON.stringify(d.element.name)}`, asJson);
    return;
  }

  if (command === 'set-value') {
    if (rest.length < 1 || !isRef(rest[0])) throw new Error('Use: winuse set-value <@ref> <text> [--stdin]');
    const text = flags['--stdin'] ? await readStdinText() : rest.slice(1).join(' ');
    if (!flags['--stdin'] && rest.length < 2) throw new Error('Use: winuse set-value <@ref> <text> [--stdin]');
    const saved = getSavedRef(home, rest[0]);
    const { setElementValue } = await import('../src/uia.js');
    const res = setElementValue(saved, text);
    printOutput({ action: 'set-value', ref: saved.element.ref, ...res }, d => `Set value on ${d.ref} [${d.element.controlType}] ${JSON.stringify(d.element.name)}.`, asJson);
    return;
  }

  if (command === 'wait') {
    if (rest.length) throw new Error('wait uses options: --window, --name, --type, --id, --gone, --timeout.');
    const { waitForCondition } = await import('../src/uia.js');
    const res = await waitForCondition({
      window: flags['--window'] || null,
      name: flags['--name'] || null,
      type: flags['--type'] || null,
      automationId: flags['--id'] || null,
      gone: Boolean(flags['--gone']),
      timeoutMs: readNumberFlag(flags, '--timeout', 10000, { integer: true, min: 100, max: 300000 })
    });
    printOutput(res, d => d.gone ? 'Target disappeared.' : d.element ? `Found [${d.element.controlType}] ${JSON.stringify(d.element.name)}` : `Found window ${d.window.hwnd} ${JSON.stringify(d.window.title)}`, asJson);
    return;
  }

  if (command === 'clipboard') {
    const [sub, ...subRest] = rest;
    const { getClipboardText, setClipboardText } = await import('../src/clipboard.js');
    if (sub === 'get') {
      if (subRest.length) throw new Error('clipboard get does not accept additional arguments.');
      const text = getClipboardText();
      printOutput({ text }, d => d.text, asJson);
      return;
    }
    if (sub === 'set') {
      const text = flags['--stdin'] ? await readStdinText() : subRest.join(' ');
      if (!flags['--stdin'] && !subRest.length) throw new Error('Use: winuse clipboard set <text> [--stdin]');
      setClipboardText(text);
      printOutput({ length: text.length }, d => `Clipboard updated (${d.length} characters).`, asJson);
      return;
    }
    throw new Error('Use: winuse clipboard get | winuse clipboard set <text>');
  }

  throw new Error(`Unknown command: ${command}. Run "winuse --help".`);
}

try { await main(); }
catch (error) {
  console.error(`winuse: ${error.message}`);
  process.exitCode = 1;
}
