import net from 'node:net';

import { Aedes } from 'aedes';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ThingConfig } from '../src/config.js';
import { init } from '../src/mqtt/client.js';
import { openConnection } from '../src/mqtt/connection.js';
import type { MqttContext } from '../src/mqtt/context.js';
import { makeTopicDispatch } from '../src/mqtt/dispatch.js';
import { publish, subscribe } from '../src/mqtt/wiring.js';
import { makeTestLog, upstreamTestDir } from './helpers.js';

let broker: Aedes;
let server: net.Server;
let port: number;
const contexts: MqttContext[] = [];

beforeAll(async () => {
  broker = await Aedes.createBroker();
  server = net.createServer(broker.handle);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  port = (server.address() as net.AddressInfo).port;
});

afterAll(async () => {
  for (const ctx of contexts) {
    ctx.mqttClient?.end(true);
  }
  await new Promise<void>((resolve) => broker.close(resolve));
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function makeLiveCtx(config: Partial<ThingConfig> = {}) {
  const { log, messages } = makeTestLog();
  const ctx: MqttContext = {
    log,
    config: {
      accessory: 'mqttthing',
      type: 'switch',
      name: 'Integration Test',
      url: 'localhost:' + port, // no scheme: tests the mqtt:// auto-prefix
      ...config,
    } as ThingConfig,
    homebridgePath: upstreamTestDir,
    mqttDispatch: makeTopicDispatch(),
    propDispatch: {},
    state: {},
  };
  init(ctx);
  contexts.push(ctx);
  return { ctx, messages };
}

function waitForConnect(ctx: MqttContext): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('MQTT connect timeout')), 5000);
    ctx.mqttClient!.once('connect', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

describe('mqtt client init (against a real broker)', () => {
  it('connects, subscribes, and receives messages end-to-end', async () => {
    const { ctx } = makeLiveCtx();
    await waitForConnect(ctx);

    const received: unknown[] = [];
    const subscribed = new Promise<void>((resolve) => {
      broker.once('subscribe', () => resolve());
    });
    subscribe(ctx, 'itest/get', 'on', (_t, m) => received.push(String(m)));
    await subscribed;

    await new Promise<void>((resolve, reject) =>
      broker.publish({ cmd: 'publish', topic: 'itest/get', payload: Buffer.from('hello'), qos: 0, retain: false, dup: false },
        (err) => (err ? reject(err) : resolve())),
    );
    await new Promise((r) => setTimeout(r, 200));
    expect(received).toEqual(['hello']);
  });

  it('survives a handler that throws and still delivers to the others', async () => {
    const { ctx, messages } = makeLiveCtx();
    await waitForConnect(ctx);

    const jsonValues: unknown[] = [];
    const rawValues: string[] = [];
    const subscribed = new Promise<void>((resolve) => {
      broker.once('subscribe', () => resolve());
    });
    // same topic twice: the JSONPath handler throws on a non-JSON payload
    subscribe(ctx, 'itest/json$.a', 'json', (_t, m) => jsonValues.push(m));
    subscribe(ctx, 'itest/json', 'raw', (_t, m) => rawValues.push(String(m)));
    await subscribed;

    for (const payload of ['not json', '{"a":1}']) {
      await new Promise<void>((resolve, reject) => {
        broker.publish(
          { topic: 'itest/json', payload: Buffer.from(payload), qos: 0, retain: false, cmd: 'publish', dup: false },
          (err) => (err ? reject(err) : resolve()),
        );
      });
    }
    await vi.waitFor(() => expect(rawValues).toEqual(['not json', '{"a":1}']));
    expect(jsonValues).toEqual([1]);
    expect(messages.some((m) => m.startsWith('ERROR: Failed to handle message received on topic [itest/json]'))).toBe(true);
  });

  it('publishes end-to-end with mqttPubOptions', async () => {
    const seen: Array<{ topic: string; payload: string }> = [];
    const listener = (packet: { topic: string; payload: Buffer | string }) => {
      if (!packet.topic.startsWith('$SYS')) {
        seen.push({ topic: packet.topic, payload: String(packet.payload) });
      }
    };
    broker.on('publish', listener);

    const { ctx } = makeLiveCtx({ mqttPubOptions: { retain: false } });
    await waitForConnect(ctx);
    publish(ctx, 'itest/set', 'on', 'on-value');
    await new Promise((r) => setTimeout(r, 200));
    broker.removeListener('publish', listener);
    expect(seen.some((p) => p.topic === 'itest/set' && p.payload === 'on-value')).toBe(true);
  });

  it('merges user mqttOptions fill-only over mqttthing defaults', async () => {
    const { ctx } = makeLiveCtx({ mqttOptions: { keepalive: 33 } });
    await waitForConnect(ctx);
    const options = (ctx.mqttClient as unknown as { options: Record<string, unknown> }).options;
    // user-set value wins
    expect(options.keepalive).toBe(33);
    // defaults fill the rest
    expect(options.protocolVersion).toBe(4);
    expect((options.will as { topic: string }).topic).toBe('WillMsg');
    expect(String(options.clientId)).toMatch(/^mqttthing_Integration Test_[0-9a-f]+$/);
  });
});

describe('broker settings in the log', () => {
  // every setting that can hold a secret holds this word
  const S = 'CANARY';
  const secretOptions = () => ({
    clientId: S + '1',
    will: { topic: S, payload: S, qos: 0, retain: false },
    ca: S,
    key: S,
    passphrase: S,
    properties: { userProperties: { token: S } },
    reconnectPeriod: 0,
  });

  /** Opens a connection the way each mode does, and returns what was logged. */
  async function logged(url: string, mqttOptions: Record<string, unknown> = {}): Promise<string[]> {
    const { log, messages } = makeTestLog();
    const settings = { url, username: S, password: S };
    const own = {
      log,
      config: { accessory: 'mqttthing', type: 'switch', name: 'x', logMqtt: true, ...settings, mqttOptions: { ...mqttOptions } },
      homebridgePath: upstreamTestDir,
      mqttDispatch: makeTopicDispatch(),
      propDispatch: {},
      state: {},
    } as unknown as MqttContext;
    const open = [
      () => init(own),
      () =>
        openConnection({ key: '', ...settings, mqttOptions: { ...mqttOptions } } as never, { name: 'x', log, logMqtt: true })
          .client,
    ];
    for (const connect of open) {
      try {
        const client = connect();
        await new Promise((resolve) => ['connect', 'error', 'close'].forEach((event) => client.once(event as never, resolve as never)));
        await new Promise((resolve) => client.end(true, resolve as never));
      } catch (ex) {
        messages.push('MQTT initialisation failed: ' + ex);
      }
    }
    return messages;
  }

  it('shows the host and port only', async () => {
    const messages = await logged(`mqtt://${S}:${S}@localhost:${port}/${S}?token=${S}`, secretOptions());
    expect(messages).toEqual([`MQTT broker: localhost:${port}`, `MQTT broker: localhost:${port}`]);
  });

  it.each([
    ['mqtt://127.0.0.1', { port: 1 }, '127.0.0.1:1'],
    ['mqtts://127.0.0.1:1', {}, '127.0.0.1:1'],
    ['ws://127.0.0.1:1/mqtt?token=' + S, {}, '127.0.0.1:1'],
    ['mqtt://ignored', { servers: [{ host: '127.0.0.1', port: 1 }] }, '127.0.0.1:1'],
    ['mqtt://[::1]:1', {}, '[::1]:1'],
  ])('shows where %s with %j really connects to', async (url, options, address) => {
    const messages = await logged(url, { reconnectPeriod: 0, ...options });
    expect(messages.filter((m) => m.startsWith('MQTT broker'))).toEqual([`MQTT broker: ${address}`, `MQTT broker: ${address}`]);
    expect(messages.join('\n')).not.toContain(S);
  });

  it.each([`mqtt://bob:${S}/x@localhost`, `mqtt://bob:${S} /${S}@localhost`, `ws://a b:${S}/${S}`, `ws://local host/?token=${S}`])(
    'does not quote a URL it cannot use: %s',
    async (url) => {
      expect((await logged(url, { reconnectPeriod: 0 })).join('\n')).not.toContain(S);
    },
  );
});
