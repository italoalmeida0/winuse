# Changelog

## 0.1.0

Initial release of `ia0-winuse` (`winuse`), a native Windows computer-use CLI for AI agents built on Node.js and Koffi.

- Native Windows UI Automation (UIA) accessibility snapshots with short `@eN` element references, semantic actions (`invoke`, `set-value`, `toggle`, `select`, `expand`, `collapse`, `focus`, `scroll-into-view`), element search, and `wait`.
- Pure-Node/Win32 GDI DPI-aware PNG screenshots of the virtual desktop, individual monitors, windows, or regions, with optional scaling, coordinate-space mapping, and `@eN` bounding-box annotations.
- Native Win32 `SendInput` mouse and Unicode keyboard control (`click`, `double-click`, `right-click`, `move`, `drag`, `scroll`, `type`, `key`), window management (`windows`, `window`, `launch`), and clipboard (`clipboard get|set`).
- Per-user, non-elevated `npx ia0-winuse` installer and `npx ia0-winuse uninstall` uninstaller, plus an AI-ready `SKILL.md` guide.
