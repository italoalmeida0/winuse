---
name: winuse
description: Operate the Windows desktop via CLI using native UI Automation element refs (@e1, @e2), DPI-aware screenshots, and Win32 mouse/keyboard/window control. Use when automating native Windows apps or desktop workflows without a browser.
---

# Using `winuse` as an AI Agent

`winuse` gives you fast, native Windows computer-use control with both **UI Automation (`@eN` refs)** and **vision screenshots**. Always follow the **Observe -> Act -> Verify** loop.

## Core Workflow

1. **Discover windows** and focus the target:
   ```powershell
   winuse windows --json
   winuse window focus "Notepad"
   ```
2. **Observe via UI tree first** (fastest, lowest token cost, DPI-independent):
   ```powershell
   winuse snapshot --interactive
   # Or include readable labels/text:
   winuse snapshot
   ```
   Each snapshot saves short element refs (`@e1`, `@e2`, ...) for the next action commands.
3. **Or observe visually with annotated overlays** when layout/canvas matters:
   ```powershell
   winuse screenshot --window active --max-width 1280 --annotate --json
   winuse refs
   ```
   Inspect the returned PNG path. Bounding boxes are labeled `@e1`, `@e2`, ... matching the saved snapshot refs (`winuse refs` prints their compact summary table).
4. **Act using refs or mapped coordinates**:
   - Prefer semantic UIA actions when supported (do not even move the mouse):
     ```powershell
     winuse invoke @e5
     winuse set-value @e8 "Hello Windows"
     winuse toggle @e3
     winuse select @e7
     winuse expand @e4
     ```
   - Use pointer/keyboard input for any control or custom canvas:
     ```powershell
     winuse click @e5
     winuse click @e5 --double
     winuse click @e5 --right
     winuse type @e8 "Hello Windows" --clear --enter
     winuse key ctrl+s
     winuse scroll down 5 --at @e2
     ```
   - Clicking pixels spotted in a scaled screenshot:
     ```powershell
     winuse click 640 380 --from-screenshot
     ```
5. **Wait and verify**:
   ```powershell
   winuse wait --name "Save As" --timeout 5000
   winuse snapshot --interactive
   ```

## Best Practices

- Prefer `snapshot --interactive` + `@eN` over raw coordinates whenever the app exposes UI Automation (standard Win32, WinUI, WPF, UWP, Electron/Chromium).
- Use `screenshot --max-width 1280 --annotate` for visual grounding and `--from-screenshot` if clicking a point inside a scaled screenshot.
- Pass `--json` when you need exact coordinates, window handles (`hwnd`), or structured fields.
- Use `winuse find --name "..." --type Button` to narrow large UI trees; `find` also saves `@e1..@eN` refs for its matches.
- Use `winuse type --paste` for fast multi-line text entry (preserves the clipboard) and `winuse type --stdin` or `winuse clipboard set --stdin` for multiline text or special shell characters.
- Standard-user safety (UIPI): `winuse` runs without administrator elevation, so Windows blocks synthetic input into elevated windows. Run `winuse doctor --json` to detect elevated targets or a locked desktop.
