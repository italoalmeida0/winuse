#!/usr/bin/env node
import fs from 'node:fs';
import { defaultRoot, parseSetupCommand, runSetup } from '../src/setup.js';

const help = `winuse installer — Windows x64 / ARM64, Node.js 22+

  npx ia0-winuse [options]            Install or update winuse (per-user, no UAC)
  npx ia0-winuse install [options]    Install or update winuse
  npx ia0-winuse uninstall [options]  Uninstall winuse and clean user PATH

Options:
  --root <directory>  Use a custom installation directory (default: ${defaultRoot()})
  --no-path           Leave the user PATH unchanged
  --version, -v       Show the version
  --help, -h          Show this help message

After installing, open a new terminal and run "winuse --help" or "winuse skill".`;

try {
  const command = parseSetupCommand(process.argv.slice(2));
  if (command.action === 'help') console.log(help);
  else if (command.action === 'version') console.log(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
  else await runSetup(command.mode, command.args);
} catch (error) {
  console.error(`ia0-winuse: ${error.message}`);
  process.exitCode = 1;
}
