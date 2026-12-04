# winuse

[![CI](https://github.com/italoalmeida0/winuse/actions/workflows/ci.yml/badge.svg)](https://github.com/italoalmeida0/winuse/actions/workflows/ci.yml)

Native **Windows computer-use CLI for AI agents**, built with **Node.js + Koffi** using Win32 and COM **UI Automation (`IUIAutomation`)** directly — zero PowerShell cold starts, zero extra native dependencies, and zero administrator/UAC prompts. By **Italo Almeida**, licensed under MIT.

## Install

Requires **Windows 10/11 x64 or ARM64** and **[Node.js 22 or newer](https://nodejs.org/)**, including npm.

Install per-user directly from a regular terminal (no UAC / admin required):

```powershell
npx ia0-winuse
```

Open a new terminal to use the `winuse` command. To update, run `npx ia0-winuse@latest`.

You can also clone the repository and install locally:

```powershell
git clone https://github.com/italoalmeida0/winuse.git
cd winuse
node scripts/install.js
```

Installer options (work with `npx ia0-winuse`, `npx ia0-winuse install`, or `node scripts/install.js`):

```powershell
npx ia0-winuse --no-path                      # Leave the user PATH unchanged
npx ia0-winuse --root "D:\Tools\winuse"       # Install in a custom directory
```

## Quick Start (Observe -> Act -> Verify)

```powershell
# 1. Check environment, monitors, DPI, and UI Automation
winuse doctor

# 2. List and focus windows (or launch an app)
winuse windows
winuse launch notepad.exe
winuse window focus "Notepad"

# 3. Inspect the UI Automation tree (saves @e1, @e2, ... refs)
winuse snapshot --interactive

# 4. Capture a DPI-aware PNG screenshot (with optional downscale + @eN bounding boxes)
winuse screenshot --window active --max-width 1280 --annotate --out shot.png

# 5. Act semantically via UIA or physically via Win32 SendInput
winuse type @e4 "Hello from winuse!" --enter
winuse click @e5
winuse invoke @e5
winuse key ctrl+s
winuse click 640 380 --from-screenshot   # Maps scaled screenshot pixels back to screen coords

# 6. Wait for windows or UI elements
winuse wait --name "Save As" --timeout 5000
```

Add `--json` to any command for structured JSON output tailored to AI tool calling.

## Commands

### Inspection & Vision
- `winuse doctor [--json]` — Check Node/Koffi, UI Automation readiness, monitors, elevation, and UIPI warnings.
- `winuse monitors [--json]` — List monitors, physical bounds, work areas, and DPI scale factors.
- `winuse windows [--all] [--json]` — List visible top-level windows (`hwnd`, `pid`, process name, title, bounds, state).
- `winuse window active|focus|minimize|maximize|restore|close <target> [--json]` — Inspect or control a window by `hwnd` (`0x...`), `pid:<n>`, title substring, or process name.
- `winuse window move <target> <x> <y>` / `winuse window resize <target> <width> <height>` — Reposition or resize a window using visible (DWM extended frame) bounds.
- `winuse launch <command> [args...] [--wait <ms>] [--json]` — Launch an app detached and wait for its window.
- `winuse snapshot [--window <t>|--desktop] [--interactive] [--all] [--offscreen] [--depth <n>] [--limit <n>] [--timeout <ms>] [--json]` — Walk the native COM `IUIAutomation` tree and save short `@e1`, `@e2`, ... element references (automatically retries once on Chromium windows if web content UIA activates lazily).
- `winuse refs [--json]` — Display the `@e1..@eN` elements saved by the last `snapshot`, `find`, or `screenshot --annotate`.
- `winuse find [--name <text>] [--type <ControlType>] [--id <automationId>] [--exact] [--window <t>|--desktop] [--limit <n>] [--json]` — Search UI elements and save matches as `@e1..@eN`.
- `winuse at <x> <y> [--from-screenshot] [--json]` — Inspect the UI element at a screen coordinate.
- `winuse focused [--json]` — Inspect the currently focused UI element.
- `winuse screenshot [--out <file>] [--window <t>|--monitor <n>|--region <x,y,w,h>] [--scale <f>|--max-width <px>] [--annotate] [--all] [--json]` — Capture a pure-Win32 DPI-aware PNG (encoded with Node's built-in `zlib`), optionally scaled and annotated with `@eN` overlays.

### Actions & Input
- `winuse click <@ref | x y> [--right|--middle] [--double] [--from-screenshot] [--uia] [--json]`
- `winuse move <@ref | x y> [--from-screenshot] [--json]`
- `winuse drag <@ref1 | x1 y1> <@ref2 | x2 y2> [--right|--middle] [--steps <n>] [--from-screenshot] [--json]`
- `winuse scroll <up|down|left|right> [amount] [--at <@ref | x,y>] [--from-screenshot] [--json]`
- `winuse type [<@ref>] <text> [--clear] [--enter] [--paste] [--delay <ms>] [--stdin] [--json]` — Full layout-independent Unicode typing via paced `KEYEVENTF_UNICODE` (supports accents, dead-key punctuation, and emojis), or instant `--paste` (preserves clipboard).
- `winuse key <combo...> [--repeat <n>] [--delay <ms>] [--json]` — Press key combinations like `ctrl+s`, `ctrl+shift+p`, `alt+tab`, `win+r`, `enter`.
- `winuse invoke|toggle|select|expand|collapse|focus|scroll-into-view <@ref> [--json]` — Execute native UI Automation patterns without moving the mouse.
- `winuse set-value <@ref> <text> [--stdin] [--json]` — Set text directly via `IUIAutomationValuePattern`.
- `winuse wait [--window <t>] [--name <text>] [--type <ControlType>] [--id <id>] [--gone] [--timeout <ms>] [--json]`

### Clipboard & Utilities
- `winuse cursor [--json]` — Current mouse cursor coordinates.
- `winuse clipboard get [--json]` / `winuse clipboard set [<text>] [--stdin] [--json]`
- `winuse sleep <ms>`
- `winuse skill` — Print the bundled [SKILL.md](SKILL.md) prompt guide for AI agents.

## AI Agent Integration

Run `winuse skill` or copy [SKILL.md](SKILL.md) into your agent's skills directory (Antigravity, Claude Code, Codex, Cursor, Gemini CLI, etc.).

## Security & Privilege Model

- Runs under a **standard Windows user token** — no admin elevation, no UAC prompt, no background service, no persistent system modification beyond `%USERPROFILE%\.winuse` and the per-user PATH entry.
- Because Windows enforces **UIPI (User Interface Privilege Isolation)**, a standard-user process cannot inject input into elevated (Administrator) windows or UAC secure desktops. `winuse` detects and reports both conditions clearly.
- Only prebuilt `koffi` binaries are installed (`--ignore-scripts`) and verified via `scripts/probe.js` before activating an installation.

## Uninstall

From any regular terminal (no UAC required):

```powershell
npx ia0-winuse uninstall
# Or:
winuse uninstall
# Or:
& "$env:USERPROFILE\.winuse\bin\uninstall-winuse.cmd"
```

## Development

```powershell
npm ci --ignore-scripts
npm run check
npm test
npm run package
```

All maintained source code, comments, documentation, tests, and user-facing messages are in English. See [AGENTS.md](AGENTS.md) for conventions.
