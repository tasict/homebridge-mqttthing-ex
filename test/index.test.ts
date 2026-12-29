import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import registerPlugin from '../src/index.js';
import { decideLegacyName, isOriginalLoaded } from '../src/legacy-name.js';

let dir: string;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mqttthing-ex-'));
});

afterAll(() => {
  fs.rmSync(dir, { recursive: true });
});

/** Names registered as accessories with this content of config.json. */
function registeredWith(configJson: string | null): string[] {
  const configPath = path.join(dir, 'config.json');
  fs.rmSync(configPath, { force: true });
  if (configJson !== null) {
    fs.writeFileSync(configPath, configJson);
  }
  const registerAccessory = vi.fn();
  const registerPlatform = vi.fn();
  registerPlugin({ registerAccessory, registerPlatform, user: { configPath: () => configPath } } as never);
  expect(registerPlatform).toHaveBeenCalledExactlyOnceWith(
    'homebridge-mqttthing-ex',
    'mqttthing-ex',
    expect.any(Function),
  );
  return registerAccessory.mock.calls.map(([plugin, name]) => {
    expect(plugin).toBe('homebridge-mqttthing-ex');
    return name;
  });
}

const block = (accessory: string) => ({ accessory, name: 'A', type: 'switch' });

describe('plugin registration', () => {
  it('uses its own name, and not that of homebridge-mqttthing', () => {
    expect(registeredWith('{}')).toEqual(['mqttthing-ex']);
    expect(registeredWith(JSON.stringify({ accessories: [block('mqttthing-ex'), block('other')] }))).toEqual([
      'mqttthing-ex',
    ]);
  });

  it('answers to "mqttthing" too while config.json has such accessories', () => {
    expect(registeredWith(JSON.stringify({ accessories: [block('mqttthing')] }))).toEqual([
      'mqttthing-ex',
      'mqttthing',
    ]);
  });

  it('does not risk accessories going missing when config.json cannot be read', () => {
    expect(registeredWith(null)).toEqual(['mqttthing-ex', 'mqttthing']);
    expect(registeredWith('{ not json')).toEqual(['mqttthing-ex', 'mqttthing']);
  });

  it('always answers to "mqttthing" in a child bridge, which was started for this plugin', () => {
    const argv = process.argv;
    process.argv = [argv[0], '/usr/lib/node_modules/homebridge/dist/childBridgeFork.js'];
    try {
      expect(registeredWith('{}')).toEqual(['mqttthing-ex', 'mqttthing']);
    } finally {
      process.argv = argv;
    }
  });
});

describe('decideLegacyName', () => {
  const accessories = [block('mqttthing')];

  it('leaves the name to homebridge-mqttthing where that plugin is in use', () => {
    expect(decideLegacyName({ accessories }, true)).toBe('left-to-original');
    expect(decideLegacyName({ accessories, disabledPlugins: ['homebridge-other'] }, true)).toBe('left-to-original');
  });

  it('takes the name when homebridge-mqttthing is not loaded, or is disabled', () => {
    expect(decideLegacyName({ accessories }, false)).toBe('register');
    expect(decideLegacyName({ accessories, disabledPlugins: ['homebridge-mqttthing'] }, true)).toBe('register');
  });

  it('takes the name for blocks naming this plugin in the long form', () => {
    const long = [block('homebridge-mqttthing-ex.mqttthing')];
    expect(decideLegacyName({ accessories: long }, true)).toBe('register');
    expect(decideLegacyName({ accessories: [block('homebridge-mqttthing.mqttthing')] }, true)).toBe('unused');
  });

  it('copes with a malformed accessories list', () => {
    expect(decideLegacyName({ accessories: 'nope' }, false)).toBe('unused');
    expect(decideLegacyName({ accessories: [null, 'x', 3, block('mqttthing')] }, false)).toBe('register');
  });
});

describe('isOriginalLoaded', () => {
  const load = createRequire(import.meta.url);

  function installOriginal(folder: string, code: string): { own: string; original: string } {
    const original = path.join(dir, folder, 'homebridge-mqttthing');
    fs.mkdirSync(original, { recursive: true });
    fs.writeFileSync(path.join(original, 'package.json'), JSON.stringify({ main: './main.js' }));
    fs.writeFileSync(path.join(original, 'main.js'), code);
    return { own: path.join(dir, folder, 'homebridge-mqttthing-ex') + path.sep, original };
  }

  it('is true only once the plugin has been loaded, not just installed', () => {
    const { own, original } = installOriginal('works', 'module.exports = () => {};');
    expect(isOriginalLoaded(own)).toBe(false);
    load(original);
    expect(isOriginalLoaded(own)).toBe(true);
  });

  it('is false when the plugin failed to load', () => {
    const { own, original } = installOriginal('broken', 'throw new Error("broken");');
    expect(() => load(original)).toThrow('broken');
    expect(isOriginalLoaded(own)).toBe(false);
  });

  it('is false when it is not installed', () => {
    expect(isOriginalLoaded(path.join(dir, 'nowhere', 'homebridge-mqttthing-ex'))).toBe(false);
  });
});
