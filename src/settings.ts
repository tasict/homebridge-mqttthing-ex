import { createRequire } from 'node:module';

import { ACCESSORY_ALIAS, LEGACY_ACCESSORY_ALIAS, PLATFORM_ALIAS } from './model/identity.js';

export const PLUGIN_NAME = 'homebridge-mqttthing-ex';

export const ACCESSORY_NAME = ACCESSORY_ALIAS;

// The name homebridge-mqttthing registers too. Whether this plugin answers to
// it as well is decided in legacy-name.ts.
export const LEGACY_ACCESSORY_NAME = LEGACY_ACCESSORY_ALIAS;

// Homebridge prefixes the platform's log messages with this name.
export const PLATFORM_NAME = PLATFORM_ALIAS;

const require = createRequire(import.meta.url);

export function getPluginVersion(): string {
  try {
    return require('../package.json').version as string;
  } catch {
    return '0.0.0';
  }
}
