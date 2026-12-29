// Whether this plugin also answers to "mqttthing", the accessory name of
// homebridge-mqttthing.
//
// This plugin's own accessory name is "mqttthing-ex". Blocks that say
// "accessory": "mqttthing" cannot simply be renamed to it: Homebridge hashes
// the name, as config.json spells it, into the accessory's UUID, so HomeKit
// would drop every one of those accessories and its room, scenes and
// automations. They have to keep working under the name they have.
//
// With two enabled plugins registering one name, Homebridge refuses every
// block using it. So the name is left to homebridge-mqttthing where that
// plugin is in use, and is only taken where config.json needs it.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { API } from 'homebridge';

import { LEGACY_ACCESSORY_NAME, PLUGIN_NAME } from './settings.js';

const ORIGINAL_PLUGIN = 'homebridge-mqttthing';

const require = createRequire(import.meta.url);

/** The parts of config.json this decision depends on. */
interface HomebridgeConfig {
  accessories?: unknown;
  disabledPlugins?: unknown;
}

export type LegacyNameDecision =
  /** config.json has blocks for this plugin under that name */
  | 'register'
  /** nothing uses the name */
  | 'unused'
  /** homebridge-mqttthing serves the blocks using the name */
  | 'left-to-original';

export function decideLegacyName(config: HomebridgeConfig, originalLoaded: boolean): LegacyNameDecision {
  const accessories = Array.isArray(config.accessories) ? config.accessories : [];
  const uses = (alias: string) =>
    accessories.some((block: { accessory?: unknown } | null) => block?.accessory === alias);

  // The long form names this plugin outright, and only resolves while the
  // name is registered.
  if (uses(`${PLUGIN_NAME}.${LEGACY_ACCESSORY_NAME}`)) {
    return 'register';
  }
  if (!uses(LEGACY_ACCESSORY_NAME)) {
    return 'unused';
  }

  // Homebridge loads a disabled plugin, but gives it nothing to serve.
  const disabled = Array.isArray(config.disabledPlugins) && config.disabledPlugins.includes(ORIGINAL_PLUGIN);
  return originalLoaded && !disabled ? 'left-to-original' : 'register';
}

/**
 * Whether Homebridge has loaded homebridge-mqttthing from the folder this
 * plugin is in. Being installed is not enough: if it fails to load, or is not
 * on the "plugins" list of config.json, its blocks are this plugin's to serve.
 * Homebridge loads the plugins of a folder one by one in alphabetical order,
 * so by now the other one has had its turn.
 */
export function isOriginalLoaded(pluginRoot: string): boolean {
  try {
    return require.resolve(path.join(path.dirname(pluginRoot), ORIGINAL_PLUGIN)) in require.cache;
  } catch {
    return false; // not installed
  }
}

/**
 * Whether this process serves a child bridge. The configuration does not tell:
 * Homebridge removes "_bridge" before it hands a block to the plugin.
 */
export function isChildBridgeProcess(): boolean {
  return path.basename(process.argv[1] ?? '').startsWith('childBridgeFork');
}

export function legacyNameDecision(api: API): LegacyNameDecision {
  // A child bridge process loads a single plugin, the one the main process
  // has already picked for its accessories. Nothing can clash there, and
  // config.json may have changed since that choice was made.
  if (isChildBridgeProcess()) {
    return 'register';
  }

  let config: HomebridgeConfig;
  try {
    config = JSON.parse(fs.readFileSync(api.user.configPath(), 'utf8')) as HomebridgeConfig;
  } catch {
    return 'register'; // rather a name too many than accessories missing from HomeKit
  }
  return decideLegacyName(config ?? {}, isOriginalLoaded(fileURLToPath(new URL('..', import.meta.url))));
}
