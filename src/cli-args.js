const VALUE_FLAGS = new Set([
  '--home', '--window', '--monitor', '--region', '--out', '-o', '--scale', '--max-width',
  '--depth', '--limit', '--timeout', '--name', '--type', '--id', '--wait',
  '--steps', '--delay', '--repeat', '--at'
]);

const BOOL_FLAGS = new Set([
  '--json', '--all', '--interactive', '--offscreen', '--desktop', '--exact',
  '--annotate', '--right', '--middle', '--double', '--from-screenshot', '--uia',
  '--clear', '--enter', '--paste', '--stdin', '--gone', '--help', '-h', '--version', '-v'
]);

const isNegativeNumber = token => /^-\d+(\.\d+)?$/.test(token);

export function parseCliArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (VALUE_FLAGS.has(arg)) {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}.`);
      const key = arg === '-o' ? '--out' : arg;
      flags[key] = argv[++i];
    } else if (BOOL_FLAGS.has(arg)) {
      flags[arg] = true;
    } else if (arg.startsWith('--') || (arg.startsWith('-') && arg.length > 1 && !isNegativeNumber(arg))) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional };
}
