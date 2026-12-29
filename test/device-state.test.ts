// What HomeKit is shown after a command that could not be sent.
import os from 'node:os';

import * as hapNodeJs from '@homebridge/hap-nodejs';
import type { Characteristic as CharacteristicType, Service as ServiceType } from 'homebridge';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ThingConfig } from '../src/config.js';
import type { AccessoryTypeModel } from '../src/model/model-types.js';
import { ACCESSORY_TYPES } from '../src/model/types.js';
import { COMMAND_EXPIRY_MS } from '../src/mqtt/outbox.js';
import { makeAccessory, makeMockApi } from './hap-helpers.js';
import { FakeClient } from './helpers.js';

const { Characteristic, Service } = hapNodeJs;

const NO_RESPONSE = 'No Response';

let client: FakeClient;
vi.mock('mqtt', () => ({ default: { connect: () => (client = new FakeClient()) } }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

interface Internals {
  setHandler?: unknown;
  handleGetRequest(): Promise<unknown>;
  handleSetRequest(value: unknown): Promise<unknown>;
}
const internals = (charac: CharacteristicType) => charac as unknown as Internals;

/** What the Home app gets when it reads a characteristic. */
const read = (charac: CharacteristicType) => internals(charac).handleGetRequest().catch(() => NO_RESPONSE);
/** A change made in the Home app. */
const write = (charac: CharacteristicType, value: unknown) => internals(charac).handleSetRequest(value);

function makeThing(config: Partial<ThingConfig>) {
  const { accessory, messages } = makeAccessory(config, makeMockApi(os.tmpdir()));
  const services = accessory.getServices() as unknown as ServiceType[];
  const get = (type: unknown, service = services[0]) => service.getCharacteristic(type as never) as CharacteristicType;
  client.connect();
  return { services, get, messages };
}

/** The broker goes away for long enough that nothing given meanwhile is sent. */
async function duringOutage(action: () => Promise<unknown>): Promise<void> {
  client.disconnect();
  await action();
  await vi.advanceTimersByTimeAsync(COMMAND_EXPIRY_MS + 2000);
}

describe('a command that was never sent', () => {
  /** A value HomeKit could set, other than the present one. */
  function otherValue(charac: CharacteristicType): unknown {
    const { format, minValue = 0, maxValue = 100, validValues } = charac.props;
    if (format === 'bool') {
      return !charac.value;
    }
    if (format === 'string') {
      return charac.value + 'x';
    }
    const values = validValues ?? [minValue, maxValue, Math.round((minValue + maxValue) / 2)];
    return values.find((value) => value !== charac.value && value !== 0) ?? 0;
  }

  const readAll = (services: ServiceType[]) =>
    Promise.all(
      services.flatMap((service) =>
        service.characteristics
          .filter(({ props }) => (props.perms as string[]).includes('pr'))
          .map(async (charac) => [`${service.displayName} ${charac.displayName}`, await read(charac)]),
      ),
    );

  const light = (topics: Record<string, string>, extra = {}) => ({ type: 'lightbulb', topics, ...extra });
  // its water level has a set topic, but cannot be set in HomeKit
  const isSettable = ({ id, topics }: AccessoryTypeModel) => id !== 'leakSensor' && topics.some(({ key }) => key.startsWith('set'));
  const zone = (id: number, topics = {}) => ({ name: `Zone ${id}`, topics: { setActive: `${id}/set`, getInUse: `${id}/use`, ...topics } });
  const cases: Record<string, Partial<ThingConfig>> = {
    ...Object.fromEntries(
      ACCESSORY_TYPES.filter((type) => type.id !== 'lightbulb' && isSettable(type)).map(({ id, topics }) => [
        id,
        { type: id, topics: Object.fromEntries(topics.map(({ key }) => [key, key])) },
      ]),
    ),
    'light with separate topics': light({ setOn: 'on', setBrightness: 'bri', setHue: 'hue', setSaturation: 'sat', setColorTemperature: 'ct' }),
    'light with brightness only': light({ setBrightness: 'bri' }),
    'HSV light': light({ setHSV: 'hsv' }),
    'HSV light with setOn': light({ setHSV: 'hsv', setOn: 'on' }),
    'RGB light': light({ setRGB: 'rgb' }),
    'RGB light with setWhite': light({ setRGB: 'rgb', getWhite: 'getWhite', setWhite: 'white' }),
    'RGBW light': light({ setRGBW: 'rgbw' }),
    'RGBWW light': light({ setRGBWW: 'rgbww' }),
    'white light': light({ setWhite: 'white' }),
    'adaptive HSV light': light({ setHSV: 'hsv' }, { adaptiveLighting: true }),
    'adaptive light with separate topics': light(
      { setOn: 'on', setBrightness: 'bri', setHue: 'hue', setSaturation: 'sat' },
      { adaptiveLighting: true },
    ),
    'fan with speed only': { type: 'fan', topics: { setRotationSpeed: 'speed' } },
    'valve with a duration': { type: 'valve', durationTimer: true, topics: { setActive: 'set', setDuration: 'duration' } },
    irrigationSystem: { type: 'irrigationSystem', topics: { setActive: 'set' }, zones: [zone(1), zone(2)] as never },
    'irrigationSystem without topics': { type: 'irrigationSystem', zones: [zone(1), zone(2)] as never },
    'irrigationSystem with a zone that only reports': {
      type: 'irrigationSystem',
      topics: { setActive: 'set' },
      zones: [zone(1, { setActive: undefined, getActive: '1/get' })] as never,
    },
    custom: {
      type: 'custom',
      services: [
        { type: 'switch', topics: { setOn: 'switch' } },
        { type: 'lightbulb', topics: { setHSV: 'light' } },
      ] as never,
    },
    'light with a JSON codec': light(
      { setOn: 'json', setBrightness: 'json', setHue: 'json' },
      { codec: 'json', jsonCodec: { properties: { on: 'on', brightness: 'bri', hue: 'hue' } } },
    ),
    'light with a publish queue': light({ setOn: 'on', setBrightness: 'bri' }, { publishMinIntervalms: 100 }),
    'light with optimizePublishing': light({ setOn: 'on', setBrightness: 'bri' }, { optimizePublishing: true }),
    'light with confirmation': light(
      { setOn: 'on', getOn: 'getOn' },
      { confirmationPeriodms: 2000, confirmationIndicateOffline: false },
    ),
  };

  it.each(Object.keys(cases))('%s: every value is set back', async (name) => {
    const { services, messages } = makeThing(cases[name]);
    const writable = services
      .flatMap((service) => service.characteristics)
      .filter((charac) => (charac.props.perms as string[]).includes('pw') && internals(charac).setHandler);
    expect(writable).not.toEqual([]);
    let dropped = 0;

    for (const charac of writable) {
      // first from the initial state, then from one HomeKit has set
      for (let round = 1; round <= 2; round++) {
        const before = await readAll(services);
        client.published.length = 0;
        messages.length = 0;
        await duringOutage(() => write(charac, otherValue(charac)));
        const setting = `${charac.displayName}, round ${round}`;
        const isSent = messages.some((message) => message.includes('dropped command'));
        dropped += Number(isSent);
        client.connect();
        await vi.advanceTimersByTimeAsync(10_000);
        expect(client.published, setting).toEqual([]);
        if (isSent) {
          expect(await readAll(services), setting).toEqual(before);
        }

        await write(charac, otherValue(charac));
        await vi.advanceTimersByTimeAsync(10_000);
        if (isSent) {
          expect(client.published, `${setting}, again`).not.toEqual([]);
        }
      }
    }
    expect(dropped).toBeGreaterThan(0);
  });

  const lightbulb = light({ setOn: 'on', getOn: 'getOn', setBrightness: 'bri', getBrightness: 'getBri' });

  it('several commands go back to the state before the first', async () => {
    const { get } = makeThing(lightbulb);
    const brightness = get(Characteristic.Brightness);
    client.receive('getBri', '30');
    await duringOutage(async () => {
      await write(brightness, 50);
      await vi.advanceTimersByTimeAsync(1000);
      await write(brightness, 80);
    });
    expect(await read(brightness)).toBe(30);
  });

  it('a state reported since then is kept', async () => {
    const { get } = makeThing({ ...lightbulb, mqttPubOptions: { qos: 1 } });
    const brightness = get(Characteristic.Brightness);
    await write(brightness, 50); // never acknowledged
    client.receive('getBri', '70');
    await duringOutage(async () => {});
    expect(await read(brightness)).toBe(70);
  });

  it('an acknowledged command is what a later one goes back to', async () => {
    const { get } = makeThing({ ...lightbulb, mqttPubOptions: { qos: 1 } });
    const brightness = get(Characteristic.Brightness);
    await write(brightness, 50);
    await write(brightness, 80);
    client.acks.get(1)!();
    await duringOutage(async () => {});
    expect(await read(brightness)).toBe(50);
  });

  it('a command sent after a short interruption stands', async () => {
    const { get } = makeThing(lightbulb);
    client.disconnect();
    await write(get(Characteristic.On), true);
    client.connect();
    expect(client.published).toEqual(['on=true']);
    await duringOutage(async () => {});
    expect(await read(get(Characteristic.On))).toBe(true);
  });

  it('a timed switch-off stands, as it is still sent', async () => {
    const { get } = makeThing({ type: 'switch', topics: { setOn: 'on', getOn: 'getOn' }, turnOffAfterms: 1000 });
    client.receive('getOn', 'true');
    await duringOutage(() => write(get(Characteristic.On), true));
    expect(await read(get(Characteristic.On))).toBe(false);
    client.connect();
    expect(client.published).toEqual(['on=false']);
  });

  it('settings sent together by a codec go back together', async () => {
    const { get } = makeThing(cases['light with a JSON codec']);
    const all = [Characteristic.On, Characteristic.Brightness, Characteristic.Hue].map((type) => get(type));
    const before = await Promise.all(all.map(read));
    await duringOutage(() => Promise.all([write(all[0], true), write(all[1], 40), write(all[2], 120)]));
    expect(await Promise.all(all.map(read))).toEqual(before);
  });

  it('one that another replaced in the publish queue goes back with it', async () => {
    const { get } = makeThing({ ...lightbulb, publishMinIntervalms: 100 });
    const brightness = get(Characteristic.Brightness);
    client.receive('getBri', '30');
    await duringOutage(async () => {
      await write(get(Characteristic.On), true); // the next ones have to wait
      await write(brightness, 50);
      await write(brightness, 80);
    });
    expect(await read(brightness)).toBe(30);
  });

  it('a watering zone that reports being active is not switched off', async () => {
    const { services, get } = makeThing({
      type: 'irrigationSystem',
      mqttPubOptions: { qos: 1 },
      topics: { setActive: 'set' },
      zones: [zone(1, { getActive: '1/get' })] as never,
    });
    const zoneActive = get(Characteristic.Active, services.find((service) => service.UUID === Service.Valve.UUID));
    await write(zoneActive, 1);
    expect(client.published).toEqual(['1/set=true', 'set=true']);
    client.receive('1/get', 'true');
    await duringOutage(async () => {}); // neither was acknowledged
    expect(await read(get(Characteristic.Active))).toBe(0);
    expect(await read(zoneActive)).toBe(1);
    client.connect();
    expect(client.published).toEqual(['1/set=true', 'set=true']);
  });

  it('one that a full publish queue discards is set back, the others are sent', async () => {
    const { get } = makeThing({ ...lightbulb, publishMinIntervalms: 100, publishQueueLimit: 1 });
    await write(get(Characteristic.On), true); // sent at once
    await write(get(Characteristic.Brightness), 50); // discarded for the next one
    await write(get(Characteristic.On), false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(client.published).toEqual(['on=true', 'on=false']);
    expect(await read(get(Characteristic.Brightness))).toBe(0);
    expect(await read(get(Characteristic.On))).toBe(false);
  });

  it('one that cannot be encoded is set back while connected', async () => {
    const setOn = { topic: 'on', apply: 'throw new Error("no")' };
    const { get } = makeThing({ type: 'switch', topics: { setOn, getOn: 'getOn' } });
    await write(get(Characteristic.On), true);
    await vi.advanceTimersByTimeAsync(0);
    expect(await read(get(Characteristic.On))).toBe(false);
  });
});
