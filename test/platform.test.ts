import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import * as hapNodeJs from '@homebridge/hap-nodejs';
import { afterAll, describe, expect, it } from 'vitest';

import { MqttThingPlatform } from '../src/platform.js';
import { closePlatforms, makePlatform, makePlatformApi } from './hap-helpers.js';
import { makeTestLog, repoRoot } from './helpers.js';

const { Categories, Characteristic, Service } = hapNodeJs;

// Devices in these tests do not need a reachable broker; disabling reconnects
// keeps a failed connection from retrying in the background.
const quiet = { reconnectPeriod: 0 };

function uuidOf(seed: string): string {
  return hapNodeJs.uuid.generate('mqttthing:' + seed);
}

function harness(configPath?: string) {
  return makePlatformApi(os.tmpdir(), configPath);
}

afterAll(() => {
  closePlatforms();
});

describe('MqttThingPlatform lifecycle', () => {
  it('does no work before didFinishLaunching', () => {
    const h = harness();
    const { log } = makeTestLog();
    const platform = new MqttThingPlatform(
      log as never,
      { platform: 'mqttthing', mqttOptions: quiet, devices: [{ name: 'Sw1', type: 'switch' }] } as never,
      h.api,
    );
    expect(platform).toBeInstanceOf(MqttThingPlatform);
    expect(h.registered).toHaveLength(0);

    h.finishLaunching();
    expect(h.registered).toHaveLength(1);
    h.shutdown();
  });

  it('ignores a second mqttthing platform block', () => {
    const h = harness();
    const emitter = h.api as unknown as { listenerCount(event: string): number };
    makePlatform({ mqttOptions: quiet, devices: [{ name: 'Sw1', type: 'switch' }] }, h);
    const listenersAfterFirst = emitter.listenerCount('didFinishLaunching');

    const { log, messages } = makeTestLog();
    const second = new MqttThingPlatform(
      log as never,
      { platform: 'mqttthing', mqttOptions: quiet, devices: [{ name: 'Sw2', type: 'switch' }] } as never,
      h.api,
    );

    expect(messages.join('\n')).toContain('Only one "mqttthing-ex" platform block is supported');
    // it never launches, so it can neither publish nor unregister anything
    expect(emitter.listenerCount('didFinishLaunching')).toBe(listenersAfterFirst);
    second.configureAccessory(h.makeCachedAccessory('Sw2', uuidOf('Sw2')));
    expect(h.registered).toHaveLength(1);
  });

  it('tolerates a block without devices', () => {
    const h = harness();
    const { messages } = makePlatform({ mqttOptions: quiet }, h);
    expect(h.registered).toHaveLength(0);
    expect(messages.join('\n')).toContain('0 device(s) configured');
  });
});

describe('MqttThingPlatform identity', () => {
  it('generates the accessory UUID from the name, matching accessory mode', () => {
    const h = harness();
    makePlatform({ mqttOptions: quiet, devices: [{ name: 'Sw1', type: 'switch' }] }, h);
    expect(h.registered[0].UUID).toBe(uuidOf('Sw1'));
  });

  it('prefers uuid_base over the name', () => {
    const h = harness();
    makePlatform({ mqttOptions: quiet, devices: [{ name: 'Renamed', type: 'switch', uuid_base: 'Original' }] }, h);
    expect(h.registered[0].UUID).toBe(uuidOf('Original'));
  });

  it('prefers id over uuid_base and the name', () => {
    const h = harness();
    makePlatform(
      { mqttOptions: quiet, devices: [{ name: 'Renamed', type: 'switch', uuid_base: 'Original', id: 'stable' }] },
      h,
    );
    expect(h.registered[0].UUID).toBe(uuidOf('stable'));
  });

  it('uses an id that is already a UUID as the accessory itself', () => {
    const h = harness();
    const uuid = uuidOf('Original Name');
    makePlatform({ mqttOptions: quiet, devices: [{ name: 'Renamed', type: 'switch', id: uuid }] }, h);
    // not hashed again: the accessory is exactly the one the id names
    expect(h.registered[0].UUID).toBe(uuid);
  });

  it('accepts an uppercase UUID id', () => {
    const h = harness();
    const uuid = uuidOf('Original Name');
    makePlatform(
      { mqttOptions: quiet, devices: [{ name: 'Renamed', type: 'switch', id: uuid.toUpperCase() }] },
      h,
    );
    expect(h.registered[0].UUID).toBe(uuid);
  });

  it('keeps a moved accessory the same HomeKit accessory', () => {
    // what the settings UI writes when moving an accessory: its id becomes
    // the UUID Homebridge had already given it, and the name is then free
    const h = harness();
    const uuid = uuidOf('Old Accessory Name');
    const cached = h.makeCachedAccessory('Old Accessory Name', uuid);

    makePlatform(
      { mqttOptions: quiet, devices: [{ name: 'A Better Name', type: 'switch', id: uuid }] },
      h,
      [cached],
    );

    expect(h.registered).toHaveLength(0); // recognised, not re-created
    expect(h.updated[0]).toBe(cached);
    expect(cached.UUID).toBe(uuid);
    expect(cached.displayName).toBe('A Better Name');
  });

  it('records the identity in the accessory context', () => {
    const h = harness();
    makePlatform({ mqttOptions: quiet, devices: [{ name: 'Sw1', type: 'switch', id: 'abc123' }] }, h);
    expect(h.registered[0].context.mqttthing).toMatchObject({ seed: 'abc123', id: 'abc123', name: 'Sw1' });
  });

  it('skips a device whose identity collides with an earlier one', () => {
    const h = harness();
    const { messages } = makePlatform(
      {
        mqttOptions: quiet,
        devices: [
          { name: 'Sw1', type: 'switch' },
          { name: 'Sw1', type: 'switch' },
        ],
      },
      h,
    );
    expect(h.registered).toHaveLength(1);
    expect(messages.join('\n')).toContain('same identity');
  });

  it('skips entries missing a name or type', () => {
    const h = harness();
    const { messages } = makePlatform(
      { mqttOptions: quiet, devices: [{ type: 'switch' }, { name: 'NoType' }, { name: 'Sw1', type: 'switch' }] },
      h,
    );
    expect(h.registered).toHaveLength(1);
    const text = messages.join('\n');
    expect(text).toContain('devices[0] ignored - missing "name"');
    expect(text).toContain('devices[1] ("NoType") ignored - missing "type"');
  });
});

describe('MqttThingPlatform services', () => {
  it('reuses the accessory information service Homebridge already created', () => {
    const h = harness();
    makePlatform(
      { mqttOptions: quiet, devices: [{ name: 'Sw1', type: 'switch', manufacturer: 'ACME', model: 'X1' }] },
      h,
    );
    const accessory = h.registered[0];
    const information = accessory.services.filter((s) => s.UUID === Service.AccessoryInformation.UUID);
    expect(information).toHaveLength(1);
    expect(information[0].getCharacteristic(Characteristic.Manufacturer).value).toBe('ACME');
    expect(information[0].getCharacteristic(Characteristic.Model).value).toBe('X1');
    expect(information[0].getCharacteristic(Characteristic.SerialNumber).value).toBe(os.hostname() + '-Sw1');
  });

  it('builds the configured service', () => {
    const h = harness();
    makePlatform(
      { mqttOptions: quiet, devices: [{ name: 'Sw1', type: 'switch', topics: { setOn: 'a/set', getOn: 'a/get' } }] },
      h,
    );
    const accessory = h.registered[0];
    expect(accessory.getService(Service.Switch)).toBeDefined();
    expect(accessory.services).toHaveLength(2); // information + switch
  });

  it('expands a custom multi-service device', () => {
    const h = harness();
    makePlatform(
      {
        mqttOptions: quiet,
        devices: [
          {
            name: 'Combo',
            type: 'custom',
            services: [
              { name: 'ComboSwitch', type: 'switch', topics: { setOn: 'c/set', getOn: 'c/get' } },
              { name: 'ComboLight', type: 'lightbulb', topics: { setOn: 'l/set', getOn: 'l/get' } },
            ],
          },
        ],
      },
      h,
    );
    const accessory = h.registered[0];
    expect(accessory.services).toHaveLength(3); // information + switch + lightbulb
  });

  it('sets the television category', () => {
    const h = harness();
    makePlatform(
      { mqttOptions: quiet, devices: [{ name: 'TV1', type: 'television', topics: { setActive: 't/set', getActive: 't/get' } }] },
      h,
    );
    expect(h.registered[0].category).toBe(Categories.TELEVISION);
  });

  it('leaves other devices at the default category', () => {
    const h = harness();
    makePlatform({ mqttOptions: quiet, devices: [{ name: 'Sw1', type: 'switch' }] }, h);
    expect(h.registered[0].category).toBe(Categories.OTHER);
  });

  it('does not add an accessory without services when the type is unknown', () => {
    const h = harness();
    const { messages } = makePlatform({ mqttOptions: quiet, devices: [{ name: 'Odd', type: 'notAType' }] }, h);
    expect(h.registered).toHaveLength(0);
    expect(messages.join('\n')).toContain('Unrecognized type');
  });
});

describe('MqttThingPlatform cache handling', () => {
  it('restores a cached accessory instead of registering it again', () => {
    const h = harness();
    const cached = h.makeCachedAccessory('Sw1', uuidOf('Sw1'));
    cached.addService(new Service.Switch('Stale', 'stale-subtype'));

    makePlatform(
      { mqttOptions: quiet, devices: [{ name: 'Sw1', type: 'switch', topics: { getOn: 'a/get' } }] },
      h,
      [cached],
    );

    expect(h.registered).toHaveLength(0);
    expect(h.updated).toHaveLength(1);
    expect(h.updated[0]).toBe(cached);
    // the stale service was wiped and rebuilt from the current config
    expect(cached.getServiceById(Service.Switch, 'stale-subtype')).toBeUndefined();
    expect(cached.services).toHaveLength(2);
  });

  it('keeps the UUID when a device is renamed', () => {
    const h = harness();
    const cached = h.makeCachedAccessory('Old Name', uuidOf('keepme'));

    const { messages } = makePlatform(
      { mqttOptions: quiet, devices: [{ name: 'New Name', type: 'switch', id: 'keepme' }] },
      h,
      [cached],
    );

    expect(h.registered).toHaveLength(0);
    expect(cached.displayName).toBe('New Name');
    expect(cached.UUID).toBe(uuidOf('keepme'));
    expect(messages.join('\n')).toContain('Renamed from "Old Name"');
  });

  it('unregisters accessories that are no longer configured', () => {
    const h = harness();
    const gone = h.makeCachedAccessory('Gone', uuidOf('Gone'));
    const kept = h.makeCachedAccessory('Sw1', uuidOf('Sw1'));

    const { messages } = makePlatform({ mqttOptions: quiet, devices: [{ name: 'Sw1', type: 'switch' }] }, h, [
      gone,
      kept,
    ]);

    expect(h.unregistered).toHaveLength(1);
    expect(h.unregistered[0]).toBe(gone);
    expect(messages.join('\n')).toContain('Removing accessory no longer configured: Gone');
  });

  it('unregisters everything when devices is emptied', () => {
    const h = harness();
    const cached = h.makeCachedAccessory('Sw1', uuidOf('Sw1'));
    makePlatform({ mqttOptions: quiet, devices: [] }, h, [cached]);
    expect(h.unregistered).toEqual([cached]);
  });
});

describe('MqttThingPlatform with a mistake in the settings', () => {
  const single = { name: 'Lamp', type: 'lightbulb', topics: { setOn: 'l/set', getOn: 'l/get' } };
  const part = (name: string, type: string) => ({ name, type, topics: { setOn: name + '/set' } });
  const combo = { name: 'Combo', type: 'custom', services: [part('One', 'switch'), part('Two', 'outlet')] };
  const ids = (accessory: { services: Array<{ UUID: string; subtype?: string }> }) =>
    accessory.services.map((service) => `${service.UUID}:${service.subtype}`).sort();

  /** Starts with good settings, then restarts from that cache with bad ones. */
  function restart(good: object, bad: unknown) {
    const first = harness();
    makePlatform({ mqttOptions: quiet, devices: [good] }, first);
    const accessory = first.registered[0];
    const before = { ids: ids(accessory), services: [...accessory.services], name: accessory.displayName };
    const second = harness();
    const { messages } = makePlatform({ mqttOptions: quiet, devices: bad as never }, second, [accessory]);
    return { accessory, before, second, text: messages.join('\n') };
  }

  it.each([
    ['an unknown type', single, [{ ...single, type: 'lightblub' }]],
    ['a codec that cannot be loaded', single, [{ ...single, codec: path.join(repoRoot, 'README.md') }]],
    ['topics of the wrong kind', single, [{ ...single, topics: { getOn: 5 } }]],
    ['no services in a custom device', combo, [{ ...combo, services: [] }]],
    ['a misspelled "services"', combo, [{ name: 'Combo', type: 'custom', service: combo.services }]],
    ['two sub-services that cannot be told apart', combo, [{ ...combo, services: [combo.services[0], combo.services[0]] }]],
    ['a missing type', single, [{ name: 'Lamp', topics: single.topics }]],
    ['a missing name', { ...single, id: 'lamp' }, [{ id: 'lamp', type: 'lightbulb' }]],
    ['a missing name and nothing else to go by', single, [{ type: 'lightbulb' }]],
    ['an entry that is not an object', single, ['Lamp']],
    ['devices that are not a list', single, { 0: single }],
    ['a misspelled "devices"', single, undefined],
  ])('leaves the accessory as it was after %s', (_what, good, bad) => {
    const { accessory, before, second, text } = restart(good, bad);
    expect(accessory.services).toEqual(before.services); // the very same services
    expect(accessory.displayName).toBe(before.name);
    expect(second.unregistered).toHaveLength(0);
    expect(second.registered).toHaveLength(0);
    expect(text).toMatch(/ERROR: |WARN: "devices" is missing/);

    // corrected again: rebuilt from the settings, and the same to HomeKit
    const third = harness();
    makePlatform({ mqttOptions: quiet, devices: [good] }, third, [accessory]);
    expect(third.updated).toEqual([accessory]);
    expect(ids(accessory)).toEqual(before.ids);
    expect(accessory.services[1]).not.toBe(before.services[1]);
  });

  it('rebuilds the rest of a custom device when one of its services cannot be', () => {
    const { accessory, before, second } = restart(combo, [
      { ...combo, services: [combo.services[0], { ...combo.services[1], type: 'outlte' }] },
    ]);
    expect(second.updated).toEqual([accessory]);
    expect(ids(accessory)).toEqual(before.ids);
    expect(accessory.getServiceById(Service.Switch, 'One')).not.toBe(before.services[1]); // new
    expect(accessory.getServiceById(Service.Outlet, 'Two')).toBe(before.services[2]); // kept
  });

  it('still removes a service that is no longer configured', () => {
    const { accessory } = restart(combo, [{ ...combo, services: [combo.services[0]] }]);
    expect(accessory.getServiceById(Service.Outlet, 'Two')).toBeUndefined();
    expect(accessory.services).toHaveLength(2);
  });

  it('still removes other accessories when the ignored entry is known', () => {
    const h = harness();
    const gone = h.makeCachedAccessory('Gone', uuidOf('Gone'));
    const typeless = h.makeCachedAccessory('Lamp', uuidOf('Lamp'));
    makePlatform({ mqttOptions: quiet, devices: [{ name: 'Lamp' }] }, h, [gone, typeless]);
    expect(h.unregistered).toEqual([gone]);
  });

  it('says which accessories it did not remove', () => {
    const h = harness();
    const gone = h.makeCachedAccessory('Gone', uuidOf('Gone'));
    const { messages } = makePlatform({ mqttOptions: quiet, devices: [{ type: 'switch' }] }, h, [gone]);
    expect(h.unregistered).toHaveLength(0);
    expect(messages.join('\n')).toMatch(/no accessory is removed from HomeKit for now .*No longer configured: Gone/);
  });
});

describe('MqttThingPlatform diagnostics', () => {
  it('warns about configuration problems but still builds the device', () => {
    const h = harness();
    const { messages } = makePlatform(
      { mqttOptions: quiet, devices: [{ name: 'Sw1', type: 'switch', topics: { setOn: 'a/set' }, optimizePublishng: true }] },
      h,
    );
    expect(h.registered).toHaveLength(1);
    expect(messages.join('\n')).toContain('optimizePublishing');
  });

  it('warns that _bridge has no effect on a single device', () => {
    const h = harness();
    const { messages } = makePlatform(
      {
        mqttOptions: quiet,
        devices: [{ name: 'Sw1', type: 'switch', _bridge: { username: '0E:11:22:33:44:55' } }],
      },
      h,
    );
    expect(h.registered).toHaveLength(1);
    expect(messages.join('\n')).toContain('has no effect on a single platform device');
  });

  it('does not warn about the id field', () => {
    const h = harness();
    const { messages } = makePlatform(
      { mqttOptions: quiet, devices: [{ name: 'Sw1', type: 'switch', id: 'abc', topics: { getOn: 'a/get' } }] },
      h,
    );
    expect(messages.join('\n')).not.toContain('id');
  });

  it('warns when a device is also configured as a legacy accessory', () => {
    const configPath = path.join(os.tmpdir(), `mqttthing-platform-test-${process.pid}.json`);
    fs.writeFileSync(
      configPath,
      JSON.stringify({ accessories: [{ accessory: 'mqttthing', name: 'Sw1', type: 'switch' }] }),
    );
    try {
      const h = harness(configPath);
      const { messages } = makePlatform({ mqttOptions: quiet, devices: [{ name: 'Sw1', type: 'switch' }] }, h);
      expect(messages.join('\n')).toContain('also configured as an accessory in accessories[]');
    } finally {
      fs.unlinkSync(configPath);
    }
  });

  it('says whether HomeKit gets one or both when a device is configured twice', () => {
    const configPath = path.join(os.tmpdir(), `mqttthing-platform-bridge-test-${process.pid}.json`);
    const _bridge = { username: '0E:11:22:33:44:55' };
    const [, script] = process.argv;
    const warning = (own: object, homebridgeScript = script) => {
      process.argv[1] = homebridgeScript;
      fs.writeFileSync(
        configPath,
        JSON.stringify({ accessories: [{ accessory: 'mqttthing', name: 'Sw1', type: 'switch', ...own }] }),
      );
      const config = { mqttOptions: quiet, devices: [{ name: 'Sw1', type: 'switch' }] };
      return makePlatform(config, harness(configPath)).messages.join('\n');
    };
    try {
      expect(warning({})).toContain('skips the platform device');
      for (const text of [warning({ _bridge }), warning({}, '/homebridge/dist/childBridgeFork.js')]) {
        expect(text).toContain('it is in HomeKit twice');
        expect(text).not.toContain('skips the platform device');
      }
    } finally {
      process.argv[1] = script;
      fs.unlinkSync(configPath);
    }
  });

  it('compares accessory blocks by the identity their alias gives them', () => {
    const configPath = path.join(os.tmpdir(), `mqttthing-platform-alias-test-${process.pid}.json`);
    fs.writeFileSync(
      configPath,
      JSON.stringify({ accessories: [{ accessory: 'mqttthing-ex', name: 'Sw1', type: 'switch' }] }),
    );
    try {
      // the same name under the other alias is a different HomeKit accessory
      const other = makePlatform(
        { mqttOptions: quiet, devices: [{ name: 'Sw1', type: 'switch' }] },
        harness(configPath),
      );
      expect(other.messages.join('\n')).not.toContain('accessories[]');

      const id = hapNodeJs.uuid.generate('mqttthing-ex:Sw1');
      const same = makePlatform(
        { mqttOptions: quiet, devices: [{ name: 'Moved', type: 'switch', id }] },
        harness(configPath),
      );
      expect(same.messages.join('\n')).toContain('Device "Moved" is also configured as an accessory');
    } finally {
      fs.unlinkSync(configPath);
    }
  });

  it('stays quiet when config.json cannot be read', () => {
    const h = harness(path.join(os.tmpdir(), 'definitely-not-here.json'));
    const { messages } = makePlatform({ mqttOptions: quiet, devices: [{ name: 'Sw1', type: 'switch' }] }, h);
    expect(messages.join('\n')).not.toContain('accessories[]');
  });
});
