import { parseArgs } from 'node:util';

const PROFILE_OPTIONS = ['--environment', '--api-key', '--base-url', '--shop-domain'];

function parseCrudCommandOptions(args, { valueOptions, booleanOptions }) {
  return parseCommandOptions(args, { valueOptions: [...PROFILE_OPTIONS, ...valueOptions], booleanOptions });
}

function parseCommandOptions(args, { valueOptions, booleanOptions = ['--json'], allowInlineValues = false }) {
  const options = Object.fromEntries([
    ...valueOptions.map(option => [option.slice(2), { type: 'string' }]),
    ...booleanOptions.map(option => [option.slice(2), { type: 'boolean' }]),
  ]);

  let parsed;
  try {
    parsed = parseArgs({ args, options, tokens: true });
  } catch {
    return { ok: false, message: 'Invalid command option or missing option value.' };
  }

  const { values, tokens } = parsed;
  if (!allowInlineValues && tokens.some(token => token.inlineValue)) {
    return { ok: false, message: 'Pass option values as separate arguments.' };
  }

  if (Object.hasOwn(values, 'environment')) {
    const profileOptionNames = tokens.map(token => `--${token.name}`).filter(name => PROFILE_OPTIONS.includes(name));
    if (new Set(profileOptionNames).size !== profileOptionNames.length) {
      return { ok: false, message: 'Specify each connection option only once when selecting a named profile.' };
    }
  }

  const optionMap = Object.fromEntries(Object.entries(values).map(([name, value]) => [`--${name}`, value]));
  return { ok: true, optionMap };
}

export { parseCommandOptions, parseCrudCommandOptions };
