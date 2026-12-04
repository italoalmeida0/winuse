# Project conventions

Use English for all source code, identifiers, comments, documentation, tests, user-facing messages, commit messages, and release notes. Unicode test fixtures may use escaped characters to verify international path and data handling.

Keep the runtime under a standard Windows user token with no administrator/UAC elevation required. Keep runtime dependencies limited to `koffi` plus Node.js built-ins. Never send synthetic input unless explicitly commanded by the user or an interactive UI test (`WINUSE_UI_TEST=1`).

Run `npm run check` and `npm test` before publishing changes. Do not commit dependencies, runtime state, logs, screenshots, or generated distribution archives.
