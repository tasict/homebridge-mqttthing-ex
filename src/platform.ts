// Platform mode.
//
// A single "mqttthing-ex" platform block holds a devices[] array using the same
// per-device configuration as accessory blocks. Compared to accessory mode it
// shares one MQTT connection per broker, keeps accessories in Homebridge's
// cache (so they appear before the broker is reachable) and gives each device
// a stable identity through its `id`.
//
// A device keeps its HomeKit identity when it moves here from accessories[]:
// moving it writes the accessory's UUID into `id`. Without a UUID there, the
// identity is generated from "mqttthing:" + (id || uuid_base || name).
import fs from 'node:fs';

import type {
  API,
  Categories,
  Controller,
  DynamicPlatformPlugin,
  Logging,
  PlatformAccessory,
  PlatformConfig,
  Service,
} from 'homebridge';

import type { MqttThingPlatformConfig, ThingConfig } from './config.js';
import { applyAccessoryInformation, buildThingServices, publishStartPub } from './core/thing-builder.js';
import { brokerEnv } from './env.js';
import { isChildBridgeProcess } from './legacy-name.js';
import { makePrefixedLog, type Log } from './log.js';
import { initDeviceContext } from './mqtt/client.js';
import { openConnection, type MqttConnection } from './mqtt/connection.js';
import type { MqttContext } from './mqtt/context.js';
import {
  resolveEffectiveBroker,
  type BrokerSettings,
  type EffectiveBroker,
} from './model/broker-key.js';
import {
  accessoryBlockHashInput,
  identitySeed,
  isUuid,
  IDENTITY_PREFIX,
  OWN_ACCESSORY_ALIASES,
} from './model/identity.js';
import { validateThingConfig } from './model/validate.js';
import { ACCESSORY_NAME, getPluginVersion, PLATFORM_NAME, PLUGIN_NAME } from './settings.js';

/** Diagnostics stored on the accessory, so a cached entry can be traced back. */
export interface MqttThingAccessoryContext {
  seed: string;
  id?: string;
  name: string;
  pluginVersion: string;
}

interface ParsedDevice {
  /** Device config with the accessory alias injected, as the builders expect. */
  config: ThingConfig;
  /** Value the accessory UUID is generated from. */
  seed: string;
  uuid: string;
  effective: EffectiveBroker;
  /** Platform log prefixed with the device name. */
  log: Log;
}

interface ParsedDevices {
  devices: ParsedDevice[];
  /** Accessories of entries that are ignored for a mistake in them. */
  ignoredUuids: Set<string>;
  /** False when it is not known which accessories the ignored entries are. */
  allIdentified: boolean;
}

/** What HomeKit and Homebridge tell the services of one accessory apart by. */
function serviceKey(service: Service): string {
  return `${service.UUID}:${service.subtype ?? ''}`;
}

/**
 * Throws if addService() would refuse one of these services, added in this
 * order. That has to be known before the services they replace are removed.
 */
function assertAddable(services: Service[]): void {
  services.forEach((service, index) => {
    const clash = services
      .slice(0, index)
      .find((other) => other.UUID === service.UUID && (!service.subtype || other.subtype === service.subtype));
    if (clash) {
      throw new Error(
        `two services of the same type cannot be told apart ("${clash.displayName}" and ` +
          `"${service.displayName}") - give each its own "name" or "subtype"`,
      );
    }
  });
}

/**
 * Homebridge instantiates one platform per config block. Two "mqttthing-ex"
 * blocks would share the accessory cache and unregister each other's
 * accessories, so only the first block of a Homebridge instance is active.
 */
const activePlatforms = new WeakMap<API, MqttThingPlatform>();

export class MqttThingPlatform implements DynamicPlatformPlugin {
  private readonly log: Log;
  private readonly config: MqttThingPlatformConfig;
  private readonly cachedAccessories = new Map<string, PlatformAccessory>();
  private readonly connections = new Map<string, MqttConnection>();
  private readonly disabled: boolean;

  constructor(log: Logging, config: PlatformConfig, private readonly api: API) {
    this.log = log as unknown as Log;
    this.config = (config ?? {}) as unknown as MqttThingPlatformConfig;

    if (activePlatforms.has(api)) {
      this.log.error(
        `Only one "${PLATFORM_NAME}" platform block is supported - this one is ignored. ` +
          'Merge its devices into the first block.',
      );
      this.disabled = true;
      return;
    }
    activePlatforms.set(api, this);
    this.disabled = false;

    // Cached accessories are restored before this fires; all real work waits
    // for it so the diff sees the complete cache.
    api.on('didFinishLaunching', () => this.launch());
    api.on('shutdown', () => this.shutdown());
  }

  /** Called by Homebridge for every accessory restored from its cache. */
  configureAccessory(accessory: PlatformAccessory): void {
    if (this.disabled) {
      return;
    }
    this.cachedAccessories.set(accessory.UUID, accessory);
  }

  private launch(): void {
    const { devices, ignoredUuids, allIdentified } = this.parseDevices();
    this.warnLegacyCollisions(devices);

    // Anything cached but no longer configured. Devices that are ignored or
    // fail to build stay registered on purpose: a temporary config mistake
    // should not cost their room, scene and automation assignments in HomeKit.
    const configured = new Set([...devices.map((device) => device.uuid), ...ignoredUuids]);
    let orphans = [...this.cachedAccessories.values()].filter((accessory) => !configured.has(accessory.UUID));
    if (orphans.length > 0 && !allIdentified) {
      this.log.warn(
        '"devices" is missing or has a mistake in it, so no accessory is removed from HomeKit for now ' +
          '(to remove them all, set it to an empty list). No longer configured: ' +
          orphans.map((accessory) => accessory.displayName).join(', '),
      );
      orphans = [];
    }

    this.openConnections(devices);

    const created: PlatformAccessory[] = [];
    const updated: PlatformAccessory[] = [];

    for (const device of devices) {
      const validation = validateThingConfig(device.config);
      for (const message of validation.errors) {
        device.log.error(message);
      }
      for (const message of validation.warnings) {
        device.log.warn(message);
      }

      const connection = this.connections.get(device.effective.key);
      if (!connection) {
        continue; // connection failed to open; the cached accessory is left alone
      }

      try {
        const built = this.buildDevice(device, connection);
        (built.isNew ? created : updated).push(built.accessory);
      } catch (ex) {
        device.log.error('Exception while creating services: ' + ex);
        device.log((ex as Error).stack ?? '');
        if (this.cachedAccessories.has(device.uuid)) {
          device.log.warn('The accessory stays in HomeKit as it was, but does not work until this is corrected.');
        }
      }
    }

    if (created.length > 0) {
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, created);
    }
    if (updated.length > 0) {
      this.api.updatePlatformAccessories(updated);
    }
    if (orphans.length > 0) {
      for (const accessory of orphans) {
        this.log(`Removing accessory no longer configured: ${accessory.displayName}`);
      }
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, orphans);
      for (const accessory of orphans) {
        this.cachedAccessories.delete(accessory.UUID);
      }
    }

    this.log(
      `${devices.length} device(s) configured over ${this.connections.size} MQTT connection(s)` +
        ` (${created.length} added, ${updated.length} restored, ${orphans.length} removed)`,
    );
  }

  /** Validates devices[] and resolves each device's identity and broker. */
  private parseDevices(): ParsedDevices {
    const result: ParsedDevices = { devices: [], ignoredUuids: new Set(), allIdentified: true };
    const devices = this.config.devices;
    if (devices === undefined) {
      result.allIdentified = false; // the name of the setting may be misspelled
      return result;
    }
    if (!Array.isArray(devices)) {
      this.log.error('"devices" must be an array - no devices configured.');
      result.allIdentified = false;
      return result;
    }

    const defaults: BrokerSettings = {
      url: this.config.url,
      username: this.config.username,
      password: this.config.password,
      mqttOptions: this.config.mqttOptions,
    };

    // an ignored entry is still configured: its accessory must not be removed
    const ignore = (entry: ThingConfig | null) => {
      const seed = entry ? identitySeed(entry, 'platform') : '';
      if (seed === '') {
        result.allIdentified = false;
      } else {
        result.ignoredUuids.add(this.accessoryUuid(seed));
      }
    };

    const seenUuids = new Map<string, string>();

    devices.forEach((entry, index) => {
      if (!entry || typeof entry !== 'object') {
        this.log.error(`devices[${index}] ignored - not a configuration object.`);
        ignore(null);
        return;
      }
      if (typeof entry.name !== 'string' || entry.name === '') {
        this.log.error(`devices[${index}] ignored - missing "name".`);
        ignore(entry as ThingConfig);
        return;
      }
      if (typeof entry.type !== 'string' || entry.type === '') {
        this.log.error(`devices[${index}] ("${entry.name}") ignored - missing "type".`);
        ignore(entry as ThingConfig);
        return;
      }

      const config = { ...entry, accessory: ACCESSORY_NAME } as ThingConfig;
      if (config._bridge !== undefined) {
        // Homebridge only honours _bridge on whole accessory or platform
        // blocks; here it would look configured but do nothing.
        this.log.warn(
          `devices[${index}] ("${config.name}") has a "_bridge" setting, which has no effect on a single ` +
            'platform device. Only the whole platform can run in a child bridge.',
        );
      }
      const seed = identitySeed(config, 'platform');
      const uuid = this.accessoryUuid(seed);

      const clash = seenUuids.get(uuid);
      if (clash !== undefined) {
        this.log.error(
          `devices[${index}] ("${config.name}") ignored - it has the same identity as "${clash}". ` +
            'Give one of them a different "id".',
        );
        return;
      }
      seenUuids.set(uuid, config.name);

      result.devices.push({
        config,
        seed,
        uuid,
        effective: resolveEffectiveBroker(config, defaults, brokerEnv()),
        log: makePrefixedLog(this.log, `[${config.name}] `),
      });
    });

    return result;
  }

  /**
   * Warns when a device is also defined as a legacy accessory. On the same
   * bridge, Homebridge publishes the accessory and silently skips the
   * platform's copy; on different bridges, HomeKit gets both.
   */
  private warnLegacyCollisions(devices: ParsedDevice[]): void {
    if (devices.length === 0) {
      return;
    }

    let accessories: unknown;
    try {
      const raw = fs.readFileSync(this.api.user.configPath(), 'utf8');
      accessories = (JSON.parse(raw) as { accessories?: unknown }).accessories;
    } catch {
      return; // best-effort diagnostic only
    }
    if (!Array.isArray(accessories)) {
      return;
    }

    const byUuid = new Map(devices.map((device) => [device.uuid, device]));
    for (const entry of accessories as Array<Record<string, unknown>>) {
      if (!entry || !OWN_ACCESSORY_ALIASES.includes(entry.accessory as string)) {
        continue;
      }
      if (identitySeed(entry, 'accessory') === '') {
        continue;
      }
      const clash = byUuid.get(this.api.hap.uuid.generate(accessoryBlockHashInput(entry)));
      if (clash) {
        this.log.warn(
          `Device "${clash.config.name}" is also configured as an accessory in accessories[]. ` +
            (isChildBridgeProcess() || entry._bridge
              ? 'They run on different bridges, so it is in HomeKit twice'
              : 'Homebridge keeps the accessory and skips the platform device') +
            ' - remove one of the two definitions.',
        );
      }
    }
  }

  /**
   * Opens one connection per distinct set of effective broker settings, so
   * devices sharing a broker share a connection.
   */
  private openConnections(devices: ParsedDevice[]): void {
    const groups = new Map<string, ParsedDevice[]>();
    for (const device of devices) {
      const group = groups.get(device.effective.key);
      if (group) {
        group.push(device);
      } else {
        groups.set(device.effective.key, [device]);
      }
    }

    const name = this.config.name || PLATFORM_NAME;
    for (const [key, members] of groups) {
      try {
        this.connections.set(
          key,
          openConnection(members[0].effective, {
            name,
            log: this.log,
            // logging is a property of the connection, so any member asking
            // for it turns it on for the whole group
            logMqtt: members.some((member) => !!member.config.logMqtt),
          }),
        );
      } catch (ex) {
        for (const member of members) {
          member.log.error('MQTT initialisation failed: ' + ex);
        }
      }
    }
  }

  /**
   * Creates or updates one device's accessory. Whatever a mistake in the
   * settings can make fail comes first, and throws before the accessory is
   * touched: HomeKit forgets the automations of a service that is gone.
   */
  private buildDevice(
    device: ParsedDevice,
    connection: MqttConnection,
  ): { accessory: PlatformAccessory; isNew: boolean } {
    const { config, seed, uuid, log } = device;
    const hap = this.api.hap;

    // One context per device, sharing the group's client and topic dispatch by
    // reference: a topic several devices listen to is subscribed once and
    // dispatched to all of them, while codec/state stay per device.
    const ctx: MqttContext = {
      log,
      config,
      homebridgePath: this.api.user.storagePath(),
      mqttDispatch: connection.dispatch,
      propDispatch: {},
      state: {},
      mqttClient: connection.client,
      outbox: connection.outbox,
    };
    initDeviceContext(ctx);

    const controllers: Controller[] = [];
    const throttledCallTimers: Record<string, NodeJS.Timeout | null> = {};
    const built = buildThingServices({
      ctx,
      config,
      log,
      api: this.api,
      controllers,
      throttledCallTimers,
    });
    if (!built || built.services.length === 0) {
      throw new Error('these settings give no services');
    }

    // Services are rebuilt from the current config. If some of them could not
    // be, those already in HomeKit that are not replaced are left in place.
    const cached = this.cachedAccessories.get(uuid);
    const old = (cached?.services ?? []).filter((service) => service.UUID !== hap.Service.AccessoryInformation.UUID);
    const newKeys = new Set(built.services.map(serviceKey));
    const isReplaced = (service: Service) => built.complete || newKeys.has(serviceKey(service));
    assertAddable([...old.filter((service) => !isReplaced(service)), ...built.services]);

    const category = this.categoryFor(config.type);
    const accessory = cached ?? new this.api.platformAccessory(config.name, uuid, category);
    const isNew = cached === undefined;

    if (cached) {
      if (cached.displayName !== config.name) {
        log(`Renamed from "${cached.displayName}" - its HomeKit identity is unchanged`);
        cached.updateDisplayName(config.name);
      }
      if (category !== undefined && cached.category !== category) {
        log('Accessory category changed - it may have to be removed and re-added in the Home app to show correctly');
        cached.category = category;
      }
      for (const service of old.filter(isReplaced)) {
        cached.removeService(service);
      }
    }

    const context: MqttThingAccessoryContext = {
      seed,
      id: config.id,
      name: config.name,
      pluginVersion: getPluginVersion(),
    };
    accessory.context.mqttthing = context;

    const information = accessory.getService(hap.Service.AccessoryInformation);
    if (information) {
      applyAccessoryInformation(information, hap, config);
    }

    for (const service of built.services) {
      accessory.addService(service);
    }

    for (const controller of controllers) {
      accessory.configureController(controller);
    }

    publishStartPub(ctx, config);

    return { accessory, isNew };
  }

  /**
   * The accessory a seed names: a seed that is already a UUID is used as-is
   * (that is what moving a device from accessories[] writes), anything else
   * is hashed as Homebridge hashes the name of an "mqttthing" accessory block.
   */
  private accessoryUuid(seed: string): string {
    return isUuid(seed) ? seed.toLowerCase() : this.api.hap.uuid.generate(IDENTITY_PREFIX + seed);
  }

  /**
   * HomeKit category. Accessory mode gets this from Homebridge; here only
   * televisions need one, the rest are fine as the default.
   */
  private categoryFor(type: string): Categories | undefined {
    return type.split('-')[0] === 'television' ? this.api.hap.Categories.TELEVISION : undefined;
  }

  private shutdown(): void {
    for (const connection of this.connections.values()) {
      connection.client.end(true);
    }
    this.connections.clear();
  }
}
