import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runCli } from '../../bin/apiease-cli.js';

const wrapper = fileURLToPath(new URL('../../bin/apiease-cli', import.meta.url));
const selected = {
  APIEASE_BASE_URL: 'https://selected.invalid/root',
  APIEASE_SHOP_DOMAIN: 'selected-fixture.myshopify.com',
  APIEASE_API_KEY: 'synthetic-selected-key',
};
const other = {
  APIEASE_BASE_URL: 'https://other.invalid/root',
  APIEASE_SHOP_DOMAIN: 'other-fixture.myshopify.com',
  APIEASE_API_KEY: 'synthetic-other-key',
};
const itemPath = '/root/api/v1/resources/requests/fixture';
const requestArguments = ['read', 'request', '--request-handle', 'fixture'];
const readArguments = [...requestArguments, '--environment', 'selected', '--json'];
const conflictCode = 'APIEASE_COMMAND_CONFIGURATION_CONFLICT';

function installFixture(appendFileSync, trace, selectedKey) {
  globalThis.fetch = async (url, options) => {
    const headers = new Headers(options.headers);
    appendFileSync(trace, JSON.stringify({
      method: options.method,
      url: String(url),
      shop: headers.get('x-shop-myshopify-domain'),
      selectedKey: headers.get('x-apiease-api-key') === selectedKey,
    }) + '\n');
    if (options.method !== 'GET') throw new Error('Synthetic fixture accepts only GET.');
    return Response.json({
      contractVersion: 1, ok: true, outcome: 'RESOURCE_READ',
      result: { resourceType: 'request', resource: { id: 'fixture-id', handle: 'fixture' } },
    });
  };
}

function invoke(args, {
  inherited = {}, profile = selected, profilePrefix = '', requestSource, requestSourcePath = 'request.json',
} = {}) {
  const home = mkdtempSync(join(tmpdir(), 'apiease-profile-'));
  try {
    const profileDirectory = join(home, '.apiease');
    const trace = join(home, 'trace');
    const source = join(home, requestSourcePath);
    mkdirSync(profileDirectory);
    const profileContents = Object.entries(profile).map(([name, value]) => `${name}=${value}\n`).join('');
    writeFileSync(join(profileDirectory, '.env.selected'), profilePrefix + profileContents, { mode: 0o600 });
    writeFileSync(join(profileDirectory, 'environment'), 'selected\n');
    writeFileSync(trace, '');
    if (requestSource !== undefined) writeFileSync(source, requestSource);

    const preload = "import { appendFileSync } from 'node:fs';\n"
      + `(${installFixture})(appendFileSync, ${JSON.stringify(trace)}, ${JSON.stringify(selected.APIEASE_API_KEY)});`;
    const result = spawnSync(wrapper, args, {
      cwd: home,
      env: {
        PATH: process.env.PATH,
        HOME: home,
        NODE_OPTIONS: `--import=data:text/javascript;base64,${Buffer.from(preload).toString('base64')}`,
        ...inherited,
      },
      encoding: 'utf8',
      timeout: 10000,
    });
    assert.ifError(result.error);
    const output = result.stdout + result.stderr;
    for (const marker of [selected.APIEASE_API_KEY, other.APIEASE_API_KEY]) {
      assert.equal(output.includes(marker), false, 'CLI output must omit credential values');
    }
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      calls: readFileSync(trace, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse),
      source: requestSource === undefined ? undefined : readFileSync(source, 'utf8'),
    };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

function assertRejected(result, code = conflictCode) {
  assert.equal(result.calls.length, 0, 'profile rejection must precede transport');
  assert.equal(result.status, 1);
  assert.equal(result.stderr, '');
  assert.equal(JSON.parse(result.stdout).errorCode, code);
}

describe('explicit profile CLI commands', () => {
  const overrideNames = Object.keys(other);
  for (let mask = 1; mask < 2 ** overrideNames.length; mask += 1) {
    const names = overrideNames.filter((name, index) => mask & (1 << index));
    const inherited = Object.fromEntries(names.map(name => [name, other[name]]));
    it(`rejects conflicts inherited through ${names.join(', ')} before transport`, () => {
      assertRejected(invoke(readArguments, { inherited }));
    });
  }

  for (const [flag, name] of Object.entries({
    '--base-url': 'APIEASE_BASE_URL',
    '--shop-domain': 'APIEASE_SHOP_DOMAIN',
    '--api-key': 'APIEASE_API_KEY',
  })) {
    it(`rejects a conflicting ${flag} before transport`, () => {
      assertRejected(invoke([...readArguments, flag, other[name]]));
    });
  }

  it('rejects an inherited conflict even when the matching flag would mask it', () => {
    const result = invoke([...readArguments, '--api-key', selected.APIEASE_API_KEY], {
      inherited: { APIEASE_API_KEY: other.APIEASE_API_KEY },
    });
    assertRejected(result);
    assert.deepEqual(JSON.parse(result.stdout).fieldErrors, [{
      path: 'apiKey', code: 'CONFLICT', message: 'APIEASE_API_KEY must match the selected profile.',
    }]);
  });

  for (const missingName of overrideNames) {
    it(`rejects a profile missing ${missingName} even when inherited configuration is complete`, () => {
      const profile = { ...selected };
      delete profile[missingName];
      assertRejected(invoke(readArguments, { profile, inherited: selected }), 'APIEASE_COMMAND_CONFIGURATION_MISSING');
    });
  }

  it('accepts matching flags and inherited values for a complete named profile', () => {
    const result = invoke([
      ...readArguments, '--base-url', selected.APIEASE_BASE_URL, '--shop-domain', selected.APIEASE_SHOP_DOMAIN,
      '--api-key', selected.APIEASE_API_KEY,
    ], { inherited: selected });
    assert.equal(result.status, 0);
    assert.deepEqual(result.calls, [{
      method: 'GET', url: `https://selected.invalid${itemPath}`,
      shop: selected.APIEASE_SHOP_DOMAIN, selectedKey: true,
    }]);
  });

  it('keeps flag, inherited, and active file precedence without a named profile', () => {
    const result = invoke([...requestArguments, '--base-url', other.APIEASE_BASE_URL, '--json'], {
      inherited: { APIEASE_SHOP_DOMAIN: other.APIEASE_SHOP_DOMAIN },
    });
    assert.equal(result.status, 0);
    assert.deepEqual(result.calls, [{
      method: 'GET', url: `https://other.invalid${itemPath}`,
      shop: other.APIEASE_SHOP_DOMAIN, selectedKey: true,
    }]);
  });

  it('leaves the request source byte-for-byte intact when a write command has a conflicting profile', () => {
    const requestSource = '{"name":"Sample request","type":"http","method":"GET","address":"https://provider.invalid"}\n';
    const result = invoke([
      'create', 'request', '--file', 'request.json', '--auto-update-source-identifier', '--environment', 'selected', '--json',
    ], { inherited: other, requestSource });
    assert.equal(result.source, requestSource);
    assertRejected(result);
  });

  it('prints only sanitized local profile data without contacting any service', () => {
    const profile = {
      ...selected,
      APIEASE_BASE_URL: 'https://fixture-user:fixture-password@selected.invalid/private-path?fixture-token=opaque#fragment',
    };
    const result = invoke(['config', '--environment', 'selected', '--json'], { profile });
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
    assert.deepEqual(result.calls, []);
    assert.deepEqual(JSON.parse(result.stdout), {
      environment: 'selected', endpointOrigin: 'https://selected.invalid', shopDomain: selected.APIEASE_SHOP_DOMAIN,
    });
  });

  it('does not check for template updates after a named-profile project command fails', async () => {
    let checks = 0;
    const exitCode = await runCli({
      commandArguments: ['apply', '--environment', 'selected'],
      applyProjectCommand: { run: async () => 1 },
      projectTemplateUpdateService: { checkForUpdate: async () => { checks += 1; return { status: 'current' }; } },
    });
    assert.equal(exitCode, 1);
    assert.equal(checks, 0);
  });
});

describe('named profile input ambiguity at the CLI entrypoint', () => {
  const source = '{"name":"Sample request","type":"http","method":"GET","address":"https://provider.invalid"}\n';
  const createArguments = ['create', 'request', '--file', 'request.json', '--auto-update-source-identifier', '--json'];
  const selectedProfileArguments = ['--environment', 'selected'];

  function assertNoSideEffects(result) {
    assert.deepEqual(result.calls, [], 'ambiguous input must stop before transport');
    if (result.source !== undefined) assert.equal(result.source, source);
    assert.equal(result.status, 1);
  }

  it('rejects repeated selectors before a create command can use the second profile', () => {
    assertNoSideEffects(invoke([
      ...createArguments, '--environment', 'missing', ...selectedProfileArguments,
    ], { requestSource: source }));
  });

  it('rejects repeated selectors in local config, including an inline selector', () => {
    assertNoSideEffects(invoke(['config', '--environment=missing', ...selectedProfileArguments]));
  });

  it('rejects an unknown option before the selector without reading from the active profile', () => {
    const result = invoke([
      ...requestArguments, '--json', '--unknown-option', '--environment', 'missing',
    ]);
    assertNoSideEffects(result);
  });

  it('rejects a missing file value before the selector without rewriting a scratch source file', () => {
    const result = invoke([
      'create', 'request', '--auto-update-source-identifier', '--json', '--file', '--environment', 'missing',
    ], { requestSource: source, requestSourcePath: '--environment' });
    assert.deepEqual({ calls: result.calls.length, sourceUnchanged: result.source === source }, {
      calls: 0, sourceUnchanged: true,
    });
    assert.equal(result.status, 1);
  });

  it('rejects a valueless selector without falling back to the active profile', () => {
    assertNoSideEffects(invoke([...createArguments, '--environment'], { requestSource: source }));
  });

  for (const [flag, key] of Object.entries({
    '--api-key': 'APIEASE_API_KEY',
    '--base-url': 'APIEASE_BASE_URL',
    '--shop-domain': 'APIEASE_SHOP_DOMAIN',
  })) {
    it(`rejects repeated ${flag} before a create can use the last value`, () => {
      assertNoSideEffects(invoke([
        ...createArguments, ...selectedProfileArguments, flag, other[key], flag, selected[key],
      ], { requestSource: source }));
    });

    it(`rejects a trailing valueless ${flag} before create`, () => {
      assertNoSideEffects(invoke([
        ...createArguments, ...selectedProfileArguments, flag,
      ], { requestSource: source }));
    });

    it(`rejects duplicate ${key} assignments in the selected file before create`, () => {
      const result = invoke([...createArguments, ...selectedProfileArguments], {
        requestSource: source, profilePrefix: `export ${key} = ${other[key]}\n`,
      });
      assertNoSideEffects(result);
      assert.equal(JSON.parse(result.stdout).fieldErrors[0].path, key);
    });
  }

  it('rejects an option token in place of a connection flag value', () => {
    assertNoSideEffects(invoke([
      ...createArguments, '--api-key', ...selectedProfileArguments,
    ], { requestSource: source }));
  });

  it('rejects duplicate key assignments in local config without printing their values', () => {
    const result = invoke(['config', ...selectedProfileArguments], {
      profilePrefix: `APIEASE_API_KEY=${other.APIEASE_API_KEY}\n`,
    });
    assertNoSideEffects(result);
    const output = JSON.parse(result.stdout);
    assert.equal(output.ok, false);
    assert.equal(output.fieldErrors[0].path, 'APIEASE_API_KEY');
    assert.equal(Object.hasOwn(output, 'endpointOrigin'), false);
  });

  it('continues to use the last assignment and flag for legacy commands without a selector', () => {
    const result = invoke([
      ...requestArguments, '--api-key', other.APIEASE_API_KEY, '--api-key', selected.APIEASE_API_KEY, '--json',
    ], { profilePrefix: `APIEASE_BASE_URL=${other.APIEASE_BASE_URL}\n` });
    assert.equal(result.status, 0);
    assert.deepEqual(result.calls, [{
      method: 'GET', url: `https://selected.invalid${itemPath}`,
      shop: selected.APIEASE_SHOP_DOMAIN, selectedKey: true,
    }]);
  });
});
