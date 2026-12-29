// What HomeKit is shown while the state of a device is not certain: before it
// was reported, and after a command that could not be sent.
import os from 'node:os';

import * as hapNodeJs from '@homebridge/hap-nodejs';
import type { Characteristic as CharacteristicType, Service as ServiceType } from 'homebridge';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ThingConfig } from '../src/config.js';
import type { AccessoryTypeModel } from '../src/model/model-types.js';
import { ACCESSORY_TYPES } from '../src/model/types.js';
import type { MqttContext } from '../src/mqtt/context.js';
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
  const { ctx } = accessory as unknown as { ctx: MqttContext };
  const services = accessory.getServices() as unknown as ServiceType[];
  const get = (type: unknown, service = services[0]) => service.getCharacteristic(type as never) as CharacteristicType;
  client.connect();
  return { services, get, messages, ctx };
}

/** Every value HomeKit is told about by itself, in order. */
function watch(charac: CharacteristicType): unknown[] {
  const told: unknown[] = [];
  charac.on('change', ({ oldValue, newValue, reason }) => {
    if (reason === 'event' || oldValue !== newValue) {
      told.push(newValue);
    }
  });
  return told;
}

/** The broker goes away for long enough that nothing given meanwhile is sent. */
async function duringOutage(action: () => Promise<unknown>): Promise<void> {
  client.disconnect();
  await action();
  await vi.advanceTimersByTimeAsync(COMMAND_EXPIRY_MS + 2000);
}

describe('a state that is not known yet', () => {
  const { CurrentDoorState, TargetDoorState, LockCurrentState, LockTargetState } = Characteristic;
  const { SecuritySystemCurrentState, SecuritySystemTargetState } = Characteristic;

  const types = [
    {
      type: 'garageDoorOpener',
      topics: { getCurrentDoorState: 'current', getTargetDoorState: 'target', setTargetDoorState: 'set' },
      current: CurrentDoorState,
      target: TargetDoorState,
      reports: { C: [CurrentDoorState.CLOSED, TargetDoorState.CLOSED], O: [CurrentDoorState.OPEN, TargetDoorState.OPEN] },
      noTarget: 'S',
    },
    {
      type: 'lockMechanism',
      topics: { getLockCurrentState: 'current', getLockTargetState: 'target', setLockTargetState: 'set' },
      current: LockCurrentState,
      target: LockTargetState,
      reports: {
        U: [LockCurrentState.UNSECURED, LockTargetState.UNSECURED],
        S: [LockCurrentState.SECURED, LockTargetState.SECURED],
      },
      noTarget: 'J',
    },
    {
      type: 'securitySystem',
      topics: { getCurrentState: 'current', getTargetState: 'target', setTargetState: 'set' },
      current: SecuritySystemCurrentState,
      target: SecuritySystemTargetState,
      reports: {
        D: [SecuritySystemCurrentState.DISARMED, SecuritySystemTargetState.DISARM],
        SA: [SecuritySystemCurrentState.STAY_ARM, SecuritySystemTargetState.STAY_ARM],
        AA: [SecuritySystemCurrentState.AWAY_ARM, SecuritySystemTargetState.AWAY_ARM],
      },
      noTarget: 'T',
    },
  ];
  const reports = types.flatMap((entry) =>
    Object.entries(entry.reports).map(([message, values]) => ({ ...entry, message, values })),
  );

  it.each(reports)('$type has no response until it reports $message', async ({ type, topics, message, values, ...types }) => {
    const { get } = makeThing({ type, topics });
    const current = get(types.current);
    const target = get(types.target);
    const told = [watch(current), watch(target)];
    await vi.advanceTimersByTimeAsync(60_000);
    expect([await read(current), await read(target)]).toEqual([NO_RESPONSE, NO_RESPONSE]);

    // The Home app is told, whichever state it is. A target that was not
    // reported follows, so that the door does not seem to be moving.
    client.receive('current', message);
    expect(told).toEqual([[values[0]], [values[1]]]);
    expect([await read(current), await read(target)]).toEqual(values);
  });

  it.each(types)('$type keeps a target state it has reported or was given', async ({ type, topics, reports, noTarget, ...types }) => {
    const [[first, [, firstTarget]], [second]] = Object.entries(reports);
    const reported = makeThing({ type, topics });
    client.receive('target', first);
    client.receive('current', second);
    expect(await read(reported.get(types.target))).toBe(firstTarget);

    const given = makeThing({ type, topics });
    await write(given.get(types.target), firstTarget);
    expect(client.published).toEqual([`set=${first}`]);
    expect(await read(given.get(types.current))).toBe(NO_RESPONSE);
    client.receive('current', second);
    client.receive('current', noTarget);
    expect(await read(given.get(types.target))).toBe(firstTarget);
  });

  it.each(types)('$type is not made known by a message it does not understand', async ({ type, topics, current }) => {
    const { get } = makeThing({ type, topics });
    client.receive('current', 'nonsense');
    expect(await read(get(current))).toBe(NO_RESPONSE);
  });

  it.each(types)('$type has no response again after a command that was not sent', async ({ type, topics, target, reports }) => {
    const { get } = makeThing({ type, topics });
    const [message, [, value]] = Object.entries(reports)[0];
    await duringOutage(() => write(get(target), value));
    expect(await read(get(target))).toBe(NO_RESPONSE);
    client.connect();
    client.receive('target', message);
    expect(await read(get(target))).toBe(value);
  });

  it.each(types)('$type without a topic for its state shows the default', async ({ type, topics, current, target }) => {
    const setTopic = Object.keys(topics).find((key) => key.startsWith('set'))!;
    const { get } = makeThing({ type, topics: { [setTopic]: 'set' } });
    expect(await read(get(current))).not.toBe(NO_RESPONSE);
    expect(await read(get(target))).not.toBe(NO_RESPONSE);
  });

  it('a door that only reports moving needs its target state', async () => {
    const topics = { getDoorMoving: 'moving', getTargetDoorState: 'target', setTargetDoorState: 'set' };
    const { get } = makeThing({ type: 'garageDoorOpener', topics });
    const current = get(CurrentDoorState);
    const told = watch(current);
    client.receive('moving', 'false');
    await vi.advanceTimersByTimeAsync(2000);
    expect(await read(current)).toBe(NO_RESPONSE);

    client.receive('target', 'O');
    await vi.advanceTimersByTimeAsync(2000);
    expect(told).toEqual([CurrentDoorState.OPEN]);
    client.receive('target', 'C');
    client.receive('moving', 'true');
    await vi.advanceTimersByTimeAsync(2000);
    expect(await read(current)).toBe(CurrentDoorState.CLOSING);
  });

  it('is kept for each service of a custom accessory', async () => {
    const door = { type: 'garageDoorOpener', topics: { getCurrentDoorState: 'door' } };
    const alarm = { type: 'securitySystem', topics: { getCurrentState: 'alarm' } };
    const { services, get } = makeThing({ type: 'custom', services: [door, alarm] as never });
    const find = (uuid: string) => services.find((service) => service.UUID === uuid);
    client.receive('door', 'O');
    expect(await read(get(CurrentDoorState, find(Service.GarageDoorOpener.UUID)))).toBe(CurrentDoorState.OPEN);
    expect(await read(get(SecuritySystemCurrentState, find(Service.SecuritySystem.UUID)))).toBe(NO_RESPONSE);
  });
});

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

  const shellyAlarm = (ShellyGen: number) => {
    const input = (id: number, active: unknown) => ({ name: 'shelly', id, ACTIVE: active });
    return {
      type: 'securitySystem',
      codec: 'shellyAMAX',
      ShellyGen,
      AMAX: {
        ArmingDelay: 0,
        setState: { Armed: input(0, 'on'), Disarmed: input(1, 'on') },
        getState: { Armed: input(0, true), Triggered: input(1, false), AltTriggered: input(2, true) },
      },
      restrictTargetState: [1, 3],
    };
  };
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
    'Shelly alarm': shellyAlarm(1),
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

  it('the Home app is told by itself', async () => {
    const { get } = makeThing({ type: 'garageDoorOpener', topics: { setTargetDoorState: 'set', getCurrentDoorState: 'get' } });
    client.receive('get', 'C');
    const target = get(Characteristic.TargetDoorState);
    const told = watch(target);
    await duringOutage(() => write(target, Characteristic.TargetDoorState.OPEN));
    expect(told).toEqual([Characteristic.TargetDoorState.OPEN, Characteristic.TargetDoorState.CLOSED]);
  });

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

  it('a Shelly alarm that cannot be armed does not seem to be', async () => {
    const { get, messages } = makeThing(shellyAlarm(2));
    const { AWAY_ARM, DISARM } = Characteristic.SecuritySystemTargetState;
    client.receive('shelly/status/input:0', '{"id":0,"state":false}');
    client.receive('shelly/status/input:1', '{"id":1,"state":true}');
    const target = get(Characteristic.SecuritySystemTargetState);
    const told = watch(target);
    await write(target, AWAY_ARM);
    await vi.advanceTimersByTimeAsync(0);
    expect(told).toEqual([AWAY_ARM, DISARM]);
    expect(await read(get(Characteristic.SecuritySystemCurrentState))).toBe(DISARM);
    expect(client.published).toEqual([]);
    expect(messages.at(-1)).toContain('set "ShellyGen": 1');
  });

  it('a Shelly alarm keeps nothing of the requests it has sent', async () => {
    const { get, ctx } = makeThing(shellyAlarm(1));
    const { AWAY_ARM, DISARM } = Characteristic.SecuritySystemTargetState;
    for (const value of [AWAY_ARM, DISARM, AWAY_ARM]) {
      await write(get(Characteristic.SecuritySystemTargetState), value);
    }
    expect(client.published).toHaveLength(3);
    expect(ctx.encoded).toBeUndefined();
  });

  it('one that cannot be encoded is set back while connected', async () => {
    const setOn = { topic: 'on', apply: 'throw new Error("no")' };
    const { get } = makeThing({ type: 'switch', topics: { setOn, getOn: 'getOn' } });
    await write(get(Characteristic.On), true);
    await vi.advanceTimersByTimeAsync(0);
    expect(await read(get(Characteristic.On))).toBe(false);
  });
});
